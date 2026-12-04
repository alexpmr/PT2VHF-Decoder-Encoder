/**
 * Decoder CW em TypeScript puro (roda no AudioWorklet e nos testes em Node).
 *
 * Cadeia:
 *  1. Detecção do tom: oscilador local (NCO) na frequência sintonizada, mistura
 *     para banda base (I/Q) e integração em blocos de 5 ms. Equivale a um
 *     Goertzel deslizante. Antes da integração, I e Q passam por um filtro de
 *     canal (passa-baixas Butterworth de 4ª ordem), que acompanha o NCO e
 *     rejeita estações vizinhas (QRM) a partir de ~150 Hz do tom.
 *  2. Envoltória: módulo de I/Q, suavizado por média móvel de k blocos, com k
 *     adaptado à velocidade (aprox. 1/3 do ponto).
 *  3. Limiar adaptativo com histerese: piso de ruído (percentil 20 dos últimos
 *     3 s) e nível de marca (ataque rápido, decaimento lento). Squelch quando a
 *     relação marca/ruído é baixa.
 *  4. Temporização: instantes de cruzamento interpolados entre blocos; transições
 *     só são confirmadas depois de durarem um tempo mínimo (remove glitches).
 *  5. WPM adaptativo: agrupamento em 2 classes (k-means em escala log) das
 *     últimas durações de marca (ponto/traço) e dos espaços longos
 *     (entre caracteres/entre palavras), o que também cobre Farnsworth.
 *  6. Tabela Morse.
 *
 * Noise blanker: estalos (QRN) são rajadas curtas de energia fora do canal.
 * Cada bloco é comparado com o piso dessa energia; rajadas de até 15 ms são
 * apagadas (o decoder mantém o último valor bom), mas a manipulação de uma
 * estação vizinha, que dura mais, não. Custa 20 ms de atraso.
 *
 * Compensação de peso: eco da sala, filtro do rádio e keyer com "weight"
 * alongam as marcas e encurtam os espaços na mesma medida. Num CW correto o
 * ponto e o espaço entre elementos têm a mesma duração; a diferença medida
 * entre eles (metade para cada lado) é descontada das marcas e somada aos espaços.
 *
 * AFC fino: discriminador de fase entre blocos consecutivos durante as marcas;
 * corrige o NCO e acompanha a deriva do tom.
 */
import { Biquad } from './biquad';
import { decodeSymbol } from './morse';

export interface CwDecoderOptions {
  sampleRate: number;
  /** frequência sintonizada (Hz), limitada à faixa útil */
  toneHz: number;
  /** liga o AFC (padrão: ligado) */
  afc?: boolean;
  /** quanto o AFC pode se afastar da sintonia do operador (Hz). Padrão 150 */
  afcMaxPullHz?: number;
  /** faixa útil de áudio. Padrão 300–1200 Hz */
  minHz?: number;
  maxHz?: number;
  /** velocidade inicial suposta antes de aprender o ritmo. Padrão 20 WPM */
  initialWpm?: number;
  /** relação mínima marca/ruído (amplitude) para decodificar. Padrão 6 (15,6 dB) */
  squelchRatio?: number;
  /** meia largura do filtro de canal em banda base (Hz). Padrão 100 (canal de 200 Hz) */
  channelHz?: number;
}

export const USEFUL_MIN_HZ = 300;
export const USEFUL_MAX_HZ = 1200;

const BLOCK_SEC = 0.005;
const MIN_DOT = 1.2 / 60; // 60 WPM
const MAX_DOT = 1.2 / 4; // 4 WPM
const HISTORY = 24;
const NOISE_WINDOW_SEC = 3;
const NOISE_PERCENTILE = 0.2;
const MAX_SMOOTH = 8;
/** Atraso do noise blanker, em blocos (precisa ver o fim da rajada). */
const NB_DELAY = 4;
/** Rajada mais longa tratada como estalo, em blocos (15 ms). */
const NB_MAX_BURST = 3;
/** Energia fora do canal acima do piso que conta como rajada (10 dB). */
const NB_RATIO = 10;
/** ...e também comparável à energia no canal: o vazamento das bordas do próprio sinal fica ~20 dB abaixo. */
const NB_VS_CHANNEL = 0.3;
/** Janela da taxa de rajadas, em blocos (1 s). */
const NB_RATE_BLOCKS = 200;
/**
 * Mais rajadas que isso por segundo não é QRN (estalos vêm a cada ~100 ms ou mais),
 * é zumbido periódico (60–120 pulsos/s): o blanker fica desligado.
 */
const NB_MAX_BURSTS = 20;
/** Piso de ruído medido antes de liberar a decodificação (s). */
const WARMUP_SEC = 0.5;
/**
 * Coerência mínima do caractere (0 a 1) para ele virar texto. Um tom dá perto de 1 mesmo com
 * sinal fraco, eco, QSB ou sintonia fora; ruído no canal dá perto de 0,15.
 */
const CHAR_COHERENCE = 0.7;
/** Pares de blocos a partir dos quais o caractere decide sozinho (menos que isso, exige tom já estabelecido). */
const CHAR_MIN_PAIRS = 10;
/** Janela da média móvel da qualidade do tom, em blocos fortes (~120 ms de marca). */
const TONE_WINDOW = 24;
/** Qualidade do tom a partir da qual ele conta como estabelecido. */
const TONE_MIN_QUALITY = 0.6;
/** Subida do nível de marca por bloco com o sinal já presente (antes 0,5: seguia os picos). */
const MARK_ATTACK = 0.2;
/** Acompanhamento do nível de marca por bloco de tecla abaixada (antes 0,02: lento para o QSB). */
const MARK_TRACK = 0.05;

const clamp = (x: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, x));

/** k-means com 2 classes em escala log. Devolve os centros (geométricos) ou null se não separar. */
function twoClusters(values: readonly number[], minRatio: number): { low: number; high: number } | null {
  if (values.length < 2) return null;
  const logs = values.map(Math.log).sort((a, b) => a - b);
  let best = -1;
  let bestCost = Infinity;
  const n = logs.length;
  const prefix = [0];
  const prefix2 = [0];
  for (const v of logs) {
    prefix.push((prefix[prefix.length - 1] as number) + v);
    prefix2.push((prefix2[prefix2.length - 1] as number) + v * v);
  }
  const cost = (i: number, j: number) => {
    const s = (prefix[j] as number) - (prefix[i] as number);
    const s2 = (prefix2[j] as number) - (prefix2[i] as number);
    return s2 - (s * s) / (j - i);
  };
  for (let split = 1; split < n; split++) {
    const c = cost(0, split) + cost(split, n);
    if (c < bestCost) {
      bestCost = c;
      best = split;
    }
  }
  const low = Math.exp(((prefix[best] as number) - 0) / best);
  const high = Math.exp(((prefix[n] as number) - (prefix[best] as number)) / (n - best));
  return high / low >= minRatio ? { low, high } : null;
}

function median(values: readonly number[]): number {
  const s = [...values].sort((a, b) => a - b);
  return s[Math.floor(s.length / 2)] as number;
}

export class CwDecoder {
  readonly sampleRate: number;
  private readonly blockLen: number;
  private readonly blockSec: number;
  private readonly minHz: number;
  private readonly maxHz: number;
  private readonly maxPull: number;
  private readonly squelchRatio: number;
  private readonly initialDot: number;
  afcEnabled: boolean;

  // Sintonia
  private userHz: number;
  private ncoHz: number;
  private phase = 0;
  // Filtro de canal em banda base: 2 seções biquad (Butterworth 4ª ordem) em I e em Q.
  private readonly chI: Biquad[];
  private readonly chQ: Biquad[];

  // Integração do bloco atual
  private accI = 0;
  private accQ = 0;
  private accN = 0;
  private accW = 0;
  // Noise blanker: fila de blocos (I, Q, energia fora do canal) e piso dessa energia.
  private readonly nbI = new Float64Array(8);
  private readonly nbQ = new Float64Array(8);
  private readonly nbW = new Float64Array(8);
  private readonly nbOut = new Float64Array(8);
  private readonly nbHigh: boolean[] = new Array<boolean>(8).fill(false);
  private nbCount = 0;
  private nbRingUntil = -1;
  /** blocos em que começaram as rajadas recentes (último segundo) */
  private readonly nbBursts: number[] = [];
  private readonly nbRing: Float64Array;
  private nbPos = 0;
  private nbFilled = 0;
  private nbFloor = 0;
  private holdI = 0;
  private holdQ = 0;
  private warmupBlocks: number;
  private prevI = 0;
  private prevQ = 0;
  private prevMark = false;
  // Coerência do tom (fasores unitários da diferença de fase entre blocos fortes consecutivos)
  private prevMag = 0;
  private prevStrong = false;
  private cohRe = 0; // do caractere em montagem
  private cohIm = 0;
  private cohN = 0;
  private toneRe = 0; // média móvel
  private toneIm = 0;
  private rejected = 0;

  // Envoltória e níveis
  private readonly smoothI = new Float64Array(MAX_SMOOTH);
  private readonly smoothQ = new Float64Array(MAX_SMOOTH);
  private smoothPos = 0;
  private smoothCount = 0;
  private readonly noiseRing: Float64Array;
  private noisePos = 0;
  private noiseFilled = 0;
  private noiseLevel = 0;
  private markLevel = 0;
  private blocksSinceNoiseUpdate = 0;
  private prevEnv = 0;

  // Estado de tecla
  private time = 0; // fim do bloco atual (s)
  private rawState = false;
  private keyState = false;
  private segStart = 0;
  private candidateTime: number | null = null;

  // Caractere em montagem e espaço em curso
  private marks: number[] = [];
  private spaceFlushedChar = false;
  private pendingWordCheck = false;

  // Estatística de ritmo
  private markHistory: number[] = [];
  private gapHistory: number[] = [];
  private dot: number;
  private charGap: number;
  private wordThreshold: number;
  private provisional: number | null = null;
  private lastMark = Infinity;
  // Compensação de peso (s): marca observada = verdadeira + weight; espaço = verdadeiro − weight.
  private weight = 0;
  private dotMarks: number[] = [];
  private elemGaps: number[] = [];

  private output = '';
  private _text = '';

  constructor(opts: CwDecoderOptions) {
    this.sampleRate = opts.sampleRate;
    this.blockLen = Math.max(8, Math.round(opts.sampleRate * BLOCK_SEC));
    this.blockSec = this.blockLen / opts.sampleRate;
    this.minHz = opts.minHz ?? USEFUL_MIN_HZ;
    this.maxHz = opts.maxHz ?? USEFUL_MAX_HZ;
    this.maxPull = opts.afcMaxPullHz ?? 150;
    this.squelchRatio = opts.squelchRatio ?? 6;
    this.afcEnabled = opts.afc ?? true;
    this.initialDot = 1.2 / (opts.initialWpm ?? 20);
    this.dot = this.initialDot;
    this.charGap = 3 * this.dot;
    this.wordThreshold = 5 * this.dot;
    this.userHz = clamp(opts.toneHz, this.minHz, this.maxHz);
    this.ncoHz = this.userHz;
    this.noiseRing = new Float64Array(Math.round(NOISE_WINDOW_SEC / this.blockSec));
    this.nbRing = new Float64Array(this.noiseRing.length);
    this.warmupBlocks = Math.round(WARMUP_SEC / this.blockSec);
    const channel = opts.channelHz ?? 100;
    const section = (q: number) => {
      const b = new Biquad();
      b.setLowpass(opts.sampleRate, channel, q);
      return b;
    };
    this.chI = [section(0.5412), section(1.3066)];
    this.chQ = [section(0.5412), section(1.3066)];
  }

  /** Frequência atual do tom (sintonia + correção do AFC). */
  get toneHz(): number {
    return this.ncoHz;
  }

  /** Frequência escolhida pelo operador (clique no waterfall). */
  get tunedHz(): number {
    return this.userHz;
  }

  /** Correção aplicada pelo AFC, em Hz. */
  get afcOffsetHz(): number {
    return this.ncoHz - this.userHz;
  }

  /** Velocidade dos caracteres (a partir do ponto). */
  get wpm(): number {
    return 1.2 / this.dot;
  }

  /**
   * Velocidade efetiva (PARIS): 31 unidades dentro dos caracteres e 19 de
   * espaço. Igual a `wpm` sem Farnsworth.
   */
  get effectiveWpm(): number {
    const unit = Math.max(this.dot, this.charGap / 3);
    return 60 / (31 * this.dot + 19 * unit);
  }

  /** Há sinal acima do squelch? */
  get signalPresent(): boolean {
    return this.noiseFilled >= this.warmupBlocks && this.markLevel > this.noiseLevel * this.squelchRatio;
  }

  /** Relação marca/ruído da envoltória, em dB. */
  get snrDb(): number {
    return 20 * Math.log10(Math.max(1e-9, this.markLevel) / Math.max(1e-9, this.noiseLevel));
  }

  /** Estado instantâneo da tecla detectada. */
  get keyDown(): boolean {
    return this.keyState;
  }

  /** Todo o texto decodificado desde o último reset. */
  get text(): string {
    return this._text;
  }

  /** Nova sintonia (operador ou sintonia automática). Zera a correção do AFC e descarta o caractere em montagem. */
  setTone(hz: number): void {
    this.userHz = clamp(hz, this.minHz, this.maxHz);
    this.ncoHz = this.userHz;
    this.marks = [];
    this.cohRe = 0;
    this.cohIm = 0;
    this.cohN = 0;
    this.prevStrong = false;
  }

  reset(): void {
    this.marks = [];
    this.markHistory = [];
    this.gapHistory = [];
    this.dot = this.initialDot;
    this.charGap = 3 * this.dot;
    this.wordThreshold = 5 * this.dot;
    this.provisional = null;
    this.lastMark = Infinity;
    this.weight = 0;
    this.dotMarks = [];
    this.elemGaps = [];
    this._text = '';
    this.keyState = false;
    this.rawState = false;
    this.candidateTime = null;
    this.segStart = this.time;
    this.spaceFlushedChar = false;
    this.pendingWordCheck = false;
    this.cohRe = 0;
    this.cohIm = 0;
    this.cohN = 0;
    this.toneRe = 0;
    this.toneIm = 0;
    this.prevStrong = false;
    this.rejected = 0;
  }

  /**
   * Qualidade do tom, de 0 a 1: perto de 1 para um tom contínuo (CW), perto de 0 para ruído.
   * Média móvel sobre os últimos blocos fortes.
   */
  get toneQuality(): number {
    return Math.hypot(this.toneRe, this.toneIm);
  }

  /** Quantos "caracteres" foram descartados por não serem um tom (ruído, estalos). */
  get rejectedCount(): number {
    return this.rejected;
  }

  /** Processa amostras e devolve o texto novo decodificado. */
  process(samples: Float32Array): string {
    const w = (2 * Math.PI) / this.sampleRate;
    for (let i = 0; i < samples.length; i++) {
      const x = samples[i] as number;
      this.accW += x * x;
      const bi = (this.chI[1] as Biquad).process((this.chI[0] as Biquad).process(x * Math.cos(this.phase)));
      const bq = (this.chQ[1] as Biquad).process((this.chQ[0] as Biquad).process(-x * Math.sin(this.phase)));
      this.accI += bi;
      this.accQ += bq;
      this.phase += w * this.ncoHz;
      if (this.phase > Math.PI) this.phase -= 2 * Math.PI;
      if (++this.accN === this.blockLen) this.onBlock();
    }
    return this.take();
  }

  /** Fim do fluxo: fecha o caractere pendente. */
  flush(): string {
    // Esvazia a fila do noise blanker.
    for (let j = Math.max(0, this.nbCount - NB_DELAY); j < this.nbCount; j++) this.emitBlock(j, this.nbCount + NB_DELAY);
    this.nbCount = 0;
    if (this.keyState) {
      this.onMarkEnd(this.time - this.segStart);
      this.keyState = false;
      this.segStart = this.time;
    }
    this.flushChar();
    this.pendingWordCheck = false;
    this.candidateTime = null;
    return this.take();
  }

  private take(): string {
    const out = this.output;
    this.output = '';
    return out;
  }

  private emit(s: string): void {
    this.output += s;
    this._text += s;
  }

  // ---------------------------------------------------------------------------
  private onBlock(): void {
    const scale = 2 / this.accN;
    const zi = this.accI * scale;
    const zq = this.accQ * scale;
    const power = this.accW / this.accN;
    this.accI = 0;
    this.accQ = 0;
    this.accW = 0;
    this.accN = 0;

    const n = this.nbCount++;
    const slot = n & 7;
    this.nbI[slot] = zi;
    this.nbQ[slot] = zq;
    this.nbW[slot] = power;
    // Energia fora do canal do bloco anterior (agora que já se conhece o seguinte).
    if (n >= 2) {
      const p = (n - 1) & 7;
      let inCh = 0;
      for (const j of [n - 2, n - 1, n]) inCh = Math.max(inCh, ((this.nbI[j & 7] as number) ** 2 + (this.nbQ[j & 7] as number) ** 2) / 2);
      const out = Math.max(0, (this.nbW[p] as number) - inCh);
      this.nbOut[p] = out;
      this.nbHigh[p] = this.nbFilled >= 40 && out > NB_RATIO * this.nbFloor && out > NB_VS_CHANNEL * inCh;
      this.nbRing[this.nbPos] = out;
      this.nbPos = (this.nbPos + 1) % this.nbRing.length;
      this.nbFilled = Math.min(this.nbRing.length, this.nbFilled + 1);
      if (this.nbFilled < 40 || this.nbPos % 20 === 0) {
        const vals = Array.from(this.nbRing.subarray(0, this.nbFilled)).sort((a, b) => a - b);
        this.nbFloor = vals[Math.floor(vals.length / 2)] as number;
      }
    }
    if (n >= NB_DELAY) this.emitBlock(n - NB_DELAY, n - 1);
  }

  /** Decide se o bloco `d` é estalo (conhecendo rajadas até `known`) e passa ao detector. */
  private emitBlock(d: number, known: number): void {
    const high = (j: number) => j >= 0 && j <= known && j > d - 8 && (this.nbHigh[j & 7] as boolean);
    // Rajadas frequentes demais não são estalos (zumbido/buzz da rede em pulsos a cada 8–17 ms):
    // apagá-las seguraria o último I/Q quase o tempo todo e "encheria" os espaços com a marca.
    while (this.nbBursts.length > 0 && (this.nbBursts[0] as number) < d - NB_RATE_BLOCKS) this.nbBursts.shift();
    const busy = this.nbBursts.length > NB_MAX_BURSTS;
    let blank = !busy && d <= this.nbRingUntil;
    if (high(d)) {
      let s = d;
      while (high(s - 1) && d - s < NB_MAX_BURST) s--;
      let e = d;
      while (high(e + 1) && e - s < NB_MAX_BURST) e++;
      // Curta e destacada dos blocos vizinhos (um sinal contínuo forte nunca é).
      let peak = 0;
      for (let j = s; j <= e; j++) peak = Math.max(peak, this.nbOut[j & 7] as number);
      const around = Math.max(this.nbFloor, s > 0 ? (this.nbOut[(s - 1) & 7] as number) : 0, this.nbOut[(e + 1) & 7] as number);
      if (e - s + 1 <= NB_MAX_BURST && e < known && peak > NB_RATIO * around) {
        if (d === s) this.nbBursts.push(d); // conta cada rajada uma vez
        if (!busy) {
          blank = true;
          this.nbRingUntil = Math.max(this.nbRingUntil, e + 4); // o filtro de canal ainda "toca" ~20 ms
        }
      }
    }
    let zi = this.nbI[d & 7] as number;
    let zq = this.nbQ[d & 7] as number;
    if (blank) {
      zi = this.holdI;
      zq = this.holdQ;
    } else {
      this.holdI = zi;
      this.holdQ = zq;
    }
    this.coreBlock(zi, zq, blank);
  }

  private coreBlock(zi: number, zq: number, blanked: boolean): void {
    this.time += this.blockSec;

    const mag = Math.hypot(zi, zq);

    // Suavização da envoltória adaptada ao ritmo (~1/3 do ponto). A média é
    // coerente (sobre I/Q): com o AFC travado, estreita a banda efetiva do
    // detector (ex.: 20 ms ≈ 50 Hz) e ganha ~6 dB sobre a média do módulo.
    this.smoothI[this.smoothPos] = zi;
    this.smoothQ[this.smoothPos] = zq;
    this.smoothPos = (this.smoothPos + 1) % MAX_SMOOTH;
    this.smoothCount = Math.min(MAX_SMOOTH, this.smoothCount + 1);
    const k = clamp(Math.round(this.fastDot() / 3 / this.blockSec), 1, Math.min(MAX_SMOOTH, this.smoothCount));
    let si = 0;
    let sq = 0;
    for (let j = 1; j <= k; j++) {
      const idx = (this.smoothPos - j + MAX_SMOOTH) % MAX_SMOOTH;
      si += this.smoothI[idx] as number;
      sq += this.smoothQ[idx] as number;
    }
    const env = Math.hypot(si, sq) / k;

    if (!blanked) this.updateLevels(env);

    // Coerência do tom: num sinal CW a fase avança igual de um bloco para o seguinte; em ruído
    // (estática, sala, ruído que sobe e desce) ela é aleatória. Soma os fasores unitários da
    // diferença de fase dos blocos fortes: do caractere em montagem e numa média móvel.
    const strong = !blanked && this.signalPresent && mag > this.thresholdOff();
    if (strong && this.prevStrong) {
      const norm = mag * this.prevMag;
      const uRe = (zi * this.prevI + zq * this.prevQ) / norm;
      const uIm = (zq * this.prevI - zi * this.prevQ) / norm;
      this.cohRe += uRe;
      this.cohIm += uIm;
      this.cohN++;
      this.toneRe += (uRe - this.toneRe) / TONE_WINDOW;
      this.toneIm += (uIm - this.toneIm) / TONE_WINDOW;
    }
    this.prevStrong = strong;
    this.prevMag = mag;

    // AFC fino: diferença de fase entre blocos consecutivos de marca. Só com tom de verdade:
    // em ruído a fase é aleatória e a sintonia ficaria passeando.
    const isMarkBlock = this.signalPresent && this.keyState && mag > this.thresholdOn() && this.toneQuality >= TONE_MIN_QUALITY;
    if (this.afcEnabled && !blanked && isMarkBlock && this.prevMark) {
      const re = zi * this.prevI + zq * this.prevQ;
      const im = zq * this.prevI - zi * this.prevQ;
      const dphi = Math.atan2(im, re);
      const df = dphi / (2 * Math.PI * this.blockSec);
      this.ncoHz = clamp(
        this.ncoHz + 0.05 * df,
        Math.max(this.minHz, this.userHz - this.maxPull),
        Math.min(this.maxHz, this.userHz + this.maxPull),
      );
    }
    this.prevI = zi;
    this.prevQ = zq;
    this.prevMark = isMarkBlock;

    this.updateKey(env);
    this.prevEnv = env;
  }

  private thresholdOn(): number {
    return this.noiseLevel + 0.55 * (this.markLevel - this.noiseLevel);
  }

  private thresholdOff(): number {
    return this.noiseLevel + 0.45 * (this.markLevel - this.noiseLevel);
  }

  private updateLevels(env: number): void {
    // Piso de ruído: percentil baixo da janela recente (robusto às marcas).
    this.noiseRing[this.noisePos] = env;
    this.noisePos = (this.noisePos + 1) % this.noiseRing.length;
    this.noiseFilled = Math.min(this.noiseRing.length, this.noiseFilled + 1);
    if (++this.blocksSinceNoiseUpdate >= 20 || this.noiseFilled < 20) {
      this.blocksSinceNoiseUpdate = 0;
      const vals = Array.from(this.noiseRing.subarray(0, this.noiseFilled)).sort((a, b) => a - b);
      this.noiseLevel = vals[Math.floor(vals.length * NOISE_PERCENTILE)] as number;
    }
    // Aquecimento: só mede o ruído (estalos e transitórios do início não contam como sinal).
    if (this.noiseFilled < this.warmupBlocks) {
      this.markLevel = this.noiseLevel;
      return;
    }
    // Nível de marca: ataque rápido na aquisição; com o sinal já presente sobe mais
    // devagar, para ficar na média e não nos picos do flutter (senão o limiar encosta
    // nos vales e parte os elementos). Durante as marcas acompanha a média em ~100 ms
    // de tecla abaixada (segue a queda do QSB) e decai devagar (~2 s) nos espaços.
    if (env > this.markLevel) this.markLevel += (this.signalPresent ? MARK_ATTACK : 0.5) * (env - this.markLevel);
    else if (this.keyState) this.markLevel += MARK_TRACK * (env - this.markLevel);
    else this.markLevel -= (this.markLevel - this.noiseLevel) * (this.blockSec / 2);
  }

  private updateKey(env: number): void {
    const prev = this.prevEnv;
    let raw = this.rawState;
    let thr = 0;
    if (!this.signalPresent) raw = false;
    else if (!raw && env > (thr = this.thresholdOn())) raw = true;
    else if (raw && env < (thr = this.thresholdOff())) raw = false;

    if (raw !== this.rawState) {
      // instante do cruzamento interpolado dentro do bloco
      let frac = 1;
      if (thr !== 0 && env !== prev) frac = clamp((thr - prev) / (env - prev), 0, 1);
      const crossing = this.time - this.blockSec + frac * this.blockSec;
      this.rawState = raw;
      this.candidateTime = raw !== this.keyState ? crossing : null;
    }

    // Confirma a transição só depois de um tempo mínimo (filtra glitches).
    const minDur = clamp(0.3 * this.fastDot(), 0.006, 0.04);
    if (this.candidateTime !== null && this.time - this.candidateTime >= minDur) {
      const t = this.candidateTime;
      const d = t - this.segStart;
      if (this.keyState) this.onMarkEnd(d);
      else this.onSpaceEnd(d);
      this.keyState = !this.keyState;
      this.segStart = t;
      this.candidateTime = null;
    }

    // Espaço em curso: fecha o caractere assim que passar do limiar.
    if (!this.keyState) {
      const elapsed = this.time - this.segStart;
      if (!this.spaceFlushedChar && this.marks.length > 0 && elapsed + this.weight > 2 * this.provisionalDot()) {
        this.flushChar();
        this.spaceFlushedChar = true;
      }
      // Pausa muito longa: imprime o espaço sem esperar o próximo caractere.
      if (this.pendingWordCheck && elapsed > Math.max(3 * this.wordThreshold, 3)) {
        this.emit(' ');
        this.pendingWordCheck = false;
      }
    }
  }

  /**
   * Menor entre o ponto estimado e a última marca: se a velocidade subir de
   * repente, a suavização e o filtro de glitches encolhem já no próximo elemento.
   */
  private fastDot(): number {
    return Math.max(MIN_DOT, Math.min(this.dot, this.lastMark));
  }

  private onMarkEnd(d: number): void {
    this.lastMark = d;
    // Marca bem mais longa que qualquer traço: a velocidade caiu. Recomeça.
    if (this.markHistory.length > 0 && d > 6.5 * this.dot) this.forgetRhythm();
    this.marks.push(d);
    this.spaceFlushedChar = false;
    this.provisional = null;
  }

  /**
   * Estimativa do ponto incluindo as marcas do caractere em montagem. Sem isso,
   * no início (ritmo ainda desconhecido) um espaço entre elementos a 5 WPM ou
   * entre caracteres a 50 WPM seria mal interpretado.
   */
  private provisionalDot(): number {
    if (this.provisional === null) {
      this.provisional = this.ownDot() ?? this.estimateDot([...this.markHistory, ...this.marks.map((m) => this.corr(m))].slice(-HISTORY));
    }
    return this.provisional;
  }

  /**
   * Se o caractere em montagem já tem pontos e traços num ritmo bem diferente
   * do histórico (mudança brusca de velocidade), devolve o ponto dele.
   */
  private ownDot(): number | null {
    const own = twoClusters(this.marks.map((m) => this.corr(m)), 2);
    if (!own) return null;
    const d = clamp(0.5 * own.low + 0.5 * (own.high / 3), MIN_DOT, MAX_DOT);
    return d / this.dot > 1.5 || this.dot / d > 1.5 ? d : null;
  }

  /** Duração da marca sem o peso. */
  private corr(m: number): number {
    return Math.max(MIN_DOT * 0.5, m - this.weight);
  }

  private updateWeight(): void {
    if (this.dotMarks.length < 6 || this.elemGaps.length < 6) return;
    const w = (median(this.dotMarks) - median(this.elemGaps)) / 2;
    this.weight = clamp(w, -0.3 * this.dot, 0.5 * this.dot);
  }

  private forgetRhythm(): void {
    this.weight = 0;
    this.dotMarks = [];
    this.elemGaps = [];
    this.markHistory = [];
    this.gapHistory = [];
    this.provisional = null;
  }

  private onSpaceEnd(raw: number): void {
    const d = raw + this.weight;
    const afterChar = this.marks.length > 0 || this.pendingWordCheck;
    if (this.marks.length > 0 && d <= 2 * this.provisionalDot()) {
      // espaço entre elementos: alimenta a compensação de peso
      this.elemGaps.push(raw);
      if (this.elemGaps.length > HISTORY) this.elemGaps.shift();
    }
    if (afterChar && d > 2 * this.provisionalDot()) {
      if (this.marks.length > 0) this.flushChar();
      // Espaço longo: entre caracteres ou entre palavras. Decide com o histórico
      // atualizado (inclui este espaço), o que acerta Farnsworth desde o início.
      // Pausas muito longas (> 3× o limiar de palavra) ficam fora da estatística,
      // depois que ela já tem alguns pontos.
      if (this.gapHistory.length < 3 || d <= 3 * this.wordThreshold) {
        this.gapHistory.push(d);
        if (this.gapHistory.length > HISTORY) this.gapHistory.shift();
        this.updateGapStats();
      }
      if (this.pendingWordCheck && d >= this.wordThreshold) this.emit(' ');
    }
    this.pendingWordCheck = false;
    this.spaceFlushedChar = false;
  }

  private flushChar(): void {
    if (this.marks.length === 0) return;
    // Só vira texto o que foi um TOM: coerência alta nos blocos do caractere e, se ele for
    // curto demais para decidir sozinho, tom já estabelecido antes. O que não passa é
    // descartado sem entrar na estatística de ritmo (ruído não muda a velocidade estimada).
    const coherence = this.cohN > 0 ? Math.hypot(this.cohRe, this.cohIm) / this.cohN : 0;
    const tonal = coherence >= CHAR_COHERENCE && (this.cohN >= CHAR_MIN_PAIRS || this.toneQuality >= TONE_MIN_QUALITY);
    this.cohRe = 0;
    this.cohIm = 0;
    this.cohN = 0;
    if (!tonal) {
      this.marks = [];
      this.provisional = null;
      this.rejected++;
      return;
    }
    if (this.ownDot() !== null) this.forgetRhythm();
    const marks = this.marks.map((m) => this.corr(m));
    for (const m of marks) {
      this.markHistory.push(m);
      if (this.markHistory.length > HISTORY) this.markHistory.shift();
    }
    this.updateDot();
    const thr = Math.sqrt(this.dot * 3 * this.dot) * 1.0;
    const code = marks.map((m) => (m < thr ? '.' : '-')).join('');
    this.marks.forEach((m, i) => {
      if (code[i] === '.') {
        this.dotMarks.push(m);
        if (this.dotMarks.length > HISTORY) this.dotMarks.shift();
      }
    });
    this.updateWeight();
    this.marks = [];
    this.emit(decodeSymbol(code));
    this.pendingWordCheck = true;
  }

  private updateDot(): void {
    this.dot = this.estimateDot(this.markHistory);
    this.provisional = null;
  }

  private estimateDot(history: readonly number[]): number {
    if (history.length === 0) return this.dot;
    const c = twoClusters(history, 2);
    let dot: number;
    if (c) {
      // ponto ≈ classe curta; traço/3 ≈ classe longa. Média ponderada.
      dot = 0.5 * c.low + 0.5 * (c.high / 3);
    } else {
      // Só um tipo de marca no histórico: decide pelo mais próximo (em log).
      const m = median(history);
      const isDot = Math.abs(Math.log(m / this.dot)) < Math.abs(Math.log(m / (3 * this.dot)));
      dot = isDot ? m : m / 3;
    }
    return clamp(dot, MIN_DOT, MAX_DOT);
  }

  private updateGapStats(): void {
    const c = twoClusters(this.gapHistory, 1.8);
    if (c) {
      this.charGap = c.low;
      this.wordThreshold = Math.sqrt(c.low * c.high);
    } else {
      this.charGap = median(this.gapHistory);
      this.wordThreshold = Math.max(5 * this.dot, (5 / 3) * this.charGap);
    }
    this.charGap = Math.max(this.charGap, 2 * this.dot);
  }
}
