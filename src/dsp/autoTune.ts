/**
 * Sintonia automática: acha o tom CW no espectro (os mesmos quadros do waterfall).
 *
 * Por bin, mantém um "peak hold" (segura o tom entre os elementos da manipulação)
 * e um "mínimo" que sobe devagar (o nível quando a tecla está levantada). Só conta
 * como sinal CW o que é MANIPULADO: forte no peak hold e fraco no mínimo. Assim um
 * tom constante (zumbido da rede captado pelo microfone, portadora) nunca vira
 * sintonia. Só muda a sintonia quando NÃO há sinal no tom atual, e espera um
 * tempo depois do último sinal visto (pausas longas, Farnsworth, troca de câmbio).
 */
import { findPeak } from './afc';

/** Até onde o pico conta como "na sintonia" (Hz). */
const NEAR_HZ = 20;
/** Busca local antes da busca na faixa toda (Hz); cobre o canal do decoder (±100 Hz). */
const LOCAL_HZ = 150;
/**
 * Um pico perto da sintonia muito mais fraco que outro na busca local é só a
 * "borda" (vazamento, bandas laterais da manipulação) do sinal forte (dB).
 */
const LEAKAGE_DB = 20;
/** Quanto o mínimo de cada bin sobe por segundo (dB). */
const LOW_RISE_DB_PER_SEC = 3;

export interface AutoTuneOptions {
  minHz: number;
  maxHz: number;
  /** destaque mínimo do pico sobre o piso de ruído e sobre o próprio nível com a tecla levantada (dB). Padrão 12 */
  minProminenceDb?: number;
  /** queda do peak hold por segundo (dB). Padrão 15 */
  decayDbPerSec?: number;
  /** tempo que o pico precisa ficar estável antes de sintonizar (s). Padrão 0,4 */
  confirmSec?: number;
  /** pausa depois de cada mudança de sintonia (s). Padrão 1,5 */
  holdOffSec?: number;
  /** quanto tempo fica no sinal depois que ele some, antes de procurar outro (s). Padrão 10 */
  stickySec?: number;
}

export class AutoTuner {
  enabled = true;
  private held: Float32Array | null = null;
  private low: Float32Array | null = null;
  private act: Float32Array | null = null;
  private candidateHz = 0;
  private candidateSec = 0;
  private holdOff = 0;
  /** segundos desde o último sinal CW na sintonia (Infinity = nunca travou) */
  private sinceActive = Infinity;
  /** segundos seguidos com sinal na sintonia */
  private presentSec = 0;
  private readonly minProm: number;
  private readonly decay: number;
  private readonly confirm: number;
  private readonly holdOffSec: number;
  private readonly stickySec: number;

  constructor(private readonly opts: AutoTuneOptions) {
    this.minProm = opts.minProminenceDb ?? 12;
    this.decay = opts.decayDbPerSec ?? 15;
    this.confirm = opts.confirmSec ?? 0.4;
    this.holdOffSec = opts.holdOffSec ?? 1.5;
    this.stickySec = opts.stickySec ?? 10;
  }

  /** O operador sintonizou à mão: dá um tempo antes de procurar outro sinal. */
  userTuned(): void {
    this.candidateSec = 0;
    this.holdOff = this.holdOffSec * 2;
    this.sinceActive = Infinity;
    this.presentSec = 0;
  }

  reset(): void {
    this.held = null;
    this.low = null;
    this.act = null;
    this.candidateSec = 0;
    this.holdOff = 0;
    this.sinceActive = Infinity;
    this.presentSec = 0;
  }

  /**
   * Processa um quadro de espectro (dB por bin) de duração `frameSec`.
   * Devolve a nova frequência quando deve sintonizar, ou null.
   */
  push(db: Float32Array, binHz: number, frameSec: number, toneHz: number): number | null {
    if (!this.held || this.held.length !== db.length) {
      this.held = Float32Array.from(db);
      this.low = Float32Array.from(db);
      this.act = new Float32Array(db.length);
    }
    const held = this.held;
    const low = this.low as Float32Array;
    const act = this.act as Float32Array;
    const drop = this.decay * frameSec;
    const rise = LOW_RISE_DB_PER_SEC * frameSec;
    for (let i = 0; i < db.length; i++) {
      const v = db[i] as number;
      held[i] = Math.max(v, (held[i] as number) - drop);
      low[i] = Math.min(v, (low[i] as number) + rise);
    }
    if (!this.enabled) return null;
    if (this.holdOff > 0) {
      this.holdOff -= frameSec;
      return null;
    }

    const lo = Math.max(1, Math.ceil(this.opts.minHz / binHz));
    const hi = Math.min(held.length - 2, Math.floor(this.opts.maxHz / binHz));
    if (hi <= lo) return null;
    const band = Array.from(held.subarray(lo, hi + 1)).sort((a, b) => a - b);
    const floor = band[Math.floor(band.length / 2)] as number;
    // Atividade CW: peak hold acima do piso E acima do próprio nível com a tecla levantada.
    for (let i = 0; i < act.length; i++) act[i] = (held[i] as number) - Math.max(floor, low[i] as number);

    const lo2 = Math.max(this.opts.minHz, toneHz - LOCAL_HZ);
    const hi2 = Math.min(this.opts.maxHz, toneHz + LOCAL_HZ);
    const local = hi2 > lo2 ? findPeak(act, binHz, (lo2 + hi2) / 2, (hi2 - lo2) / 2) : null;

    // Há um pico CW de verdade na sintonia atual (não a borda de um sinal forte vizinho)? Então fica.
    const near = findPeak(act, binHz, toneHz, NEAR_HZ);
    const atTone =
      near !== null &&
      near.db >= this.minProm - 3 &&
      Math.abs(near.frequencyHz - toneHz) < NEAR_HZ - binHz &&
      !(local && local.db - near.db >= LEAKAGE_DB);
    if (atTone) {
      // Só conta como "travado" depois de confirmado: um único quadro (o clique do
      // começo de um sinal vizinho espalha energia) não pode segurar a sintonia.
      this.presentSec += frameSec;
      if (this.presentSec >= this.confirm) this.sinceActive = 0;
      this.candidateSec = 0;
      return null;
    }
    this.presentSec = 0;
    // Pausa do próprio sinal (espaço longo, fim de câmbio): não sai dele por um tempo.
    this.sinceActive += frameSec;
    if (this.sinceActive < this.stickySec) {
      this.candidateSec = 0;
      return null;
    }

    // Senão: primeiro um sinal perto (correção grossa), depois qualquer sinal na faixa.
    let peak = local;
    if (!peak || peak.db < this.minProm) {
      peak = findPeak(act, binHz, (this.opts.minHz + this.opts.maxHz) / 2, (this.opts.maxHz - this.opts.minHz) / 2);
    }
    if (!peak || peak.db < this.minProm) {
      this.candidateSec = 0;
      return null;
    }
    if (this.candidateSec > 0 && Math.abs(peak.frequencyHz - this.candidateHz) <= 2 * binHz) this.candidateSec += frameSec;
    else this.candidateSec = frameSec;
    this.candidateHz = peak.frequencyHz;
    if (this.candidateSec < this.confirm) return null;

    this.candidateSec = 0;
    this.holdOff = this.holdOffSec;
    this.sinceActive = Infinity;
    this.presentSec = 0;
    return peak.frequencyHz;
  }
}
