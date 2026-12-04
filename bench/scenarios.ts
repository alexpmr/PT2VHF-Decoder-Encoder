/**
 * Cenários do relatório de acurácia (SIMULAÇÃO). Cada um gera o áudio que o app
 * receberia; o relatório passa tudo pela pipeline real (a mesma do AudioWorklet).
 *
 * Convenção de SNR igual à do gerador dos testes: potência do tom com a tecla
 * abaixada sobre o ruído branco numa banda de referência de 2500 Hz.
 */
import { Biquad } from '../src/dsp/biquad';
import { textToSegments, type KeySegment } from '../src/dsp/cwSynth';
import { gaussian, mulberry32 } from '../src/dsp/random';
import { addReverb, addRoomNoise } from '../tests/helpers/room';
import { QSO } from '../tests/helpers/sim';

export interface Scenario {
  group: string;
  name: string;
  /** texto transmitido (referência do CER) */
  ref: string;
  /** frequência em que o app está sintonizado (padrão 700 Hz) */
  appHz?: number;
  fs?: number;
  make(seed: number, fs: number): Float32Array;
}

const AMP = 0.5;

/** Ordem de Koch do LCWO (40 caracteres). */
const KOCH = 'KMURESNAPTLWI.JZ=FOY,VG5/Q92H38B?47C1D60X';
/** Lição tipo LCWO: grupos de 5 caracteres aleatórios do conjunto de Koch inteiro. */
export function kochGroups(seed: number, groups = 10): string {
  const r = mulberry32(seed * 977);
  const out: string[] = [];
  for (let g = 0; g < groups; g++) {
    let w = '';
    for (let i = 0; i < 5; i++) w += KOCH[Math.floor(r() * KOCH.length)];
    out.push(w);
  }
  return out.join(' ');
}

export interface RenderOptions {
  fs: number;
  freqHz: number;
  amp?: number;
  riseMs?: number;
  leadSec?: number;
  tailSec?: number;
  /** ganho de amplitude no instante t (QSB, flutter) */
  ampAt?: (t: number) => number;
  /** chirp: desvio de frequência no início de cada marca (Hz), que cai com constante `chirpMs` */
  chirpHz?: number;
  chirpMs?: number;
}

/** Segmentos de tecla → áudio (mesma rampa de cosseno do gerador dos testes). */
export function render(segs: readonly KeySegment[], o: RenderOptions): Float32Array {
  const fs = o.fs;
  const amp = o.amp ?? AMP;
  const rise = Math.max(1, Math.round(((o.riseMs ?? 5) / 1000) * fs));
  const lead = o.leadSec ?? 0.5;
  const tail = o.tailSec ?? 0.5;
  const total = segs.reduce((a, s) => a + s.duration, 0);
  const n = Math.round((lead + total + tail) * fs);
  const env = new Float32Array(n);
  const onset = new Float64Array(n).fill(-1);
  let t = lead;
  for (const s of segs) {
    if (s.on) {
      const i0 = Math.round(t * fs);
      const i1 = Math.round((t + s.duration) * fs);
      for (let i = i0; i < Math.min(n, i1 + rise); i++) {
        let g = 1;
        if (i < i0 + rise) g = 0.5 - 0.5 * Math.cos((Math.PI * (i - i0)) / rise);
        if (i >= i1) g = Math.min(g, 0.5 + 0.5 * Math.cos((Math.PI * (i - i1)) / rise));
        env[i] = Math.min(1, (env[i] as number) + g);
        onset[i] = i0 / fs;
      }
    }
    t += s.duration;
  }
  const out = new Float32Array(n);
  let phase = 0;
  const tau = (o.chirpMs ?? 30) / 1000;
  for (let i = 0; i < n; i++) {
    const ti = i / fs;
    const on = onset[i] as number;
    const f = o.freqHz + (o.chirpHz && on >= 0 ? o.chirpHz * Math.exp(-(ti - on) / tau) : 0);
    out[i] = amp * (o.ampAt ? o.ampAt(ti) : 1) * (env[i] as number) * Math.sin(phase);
    phase += (2 * Math.PI * f) / fs;
    if (phase > 2 * Math.PI) phase -= 2 * Math.PI;
  }
  return out;
}

/** Ruído branco com o SNR pedido (em relação à amplitude `amp` do tom). */
export function addNoise(x: Float32Array, fs: number, snrDb: number, seed: number, amp = AMP): Float32Array {
  const sigma = Math.sqrt(((amp * amp) / 2 / 10 ** (snrDb / 10)) * (fs / 2 / 2500));
  const n = gaussian(mulberry32((seed ^ 0x9e3779b9) >>> 0));
  for (let i = 0; i < x.length; i++) x[i] = (x[i] as number) + sigma * n();
  return x;
}

/** Punho humano: traço com proporção `dahRatio` e variação aleatória de cada elemento e espaço. */
export function handKey(text: string, wpm: number, dahRatio: number, jitter: number, seed: number, dits = jitter): KeySegment[] {
  const dot = 1.2 / wpm;
  const n = gaussian(mulberry32(seed * 7919));
  return textToSegments(text, { wpm }).map((s) => {
    const dah = s.on && s.duration > 2 * dot;
    const base = dah ? dahRatio * dot : s.duration;
    const j = s.on && !dah ? dits : jitter;
    return { on: s.on, duration: Math.max(0.3 * dot, base * (1 + j * n())) };
  });
}

function mix(a: Float32Array, b: Float32Array, gainB = 1): Float32Array {
  const out = new Float32Array(Math.max(a.length, b.length));
  for (let i = 0; i < out.length; i++) out[i] = (a[i] ?? 0) + gainB * (b[i] ?? 0);
  return out;
}

function concat(...parts: Float32Array[]): Float32Array {
  const out = new Float32Array(parts.reduce((a, p) => a + p.length, 0));
  let k = 0;
  for (const p of parts) {
    out.set(p, k);
    k += p.length;
  }
  return out;
}

/** Filtro estreito do rádio (4ª ordem, faixa `bwHz`): o "ringing" alonga as marcas. */
function narrowFilter(x: Float32Array, fs: number, centerHz: number, bwHz: number): Float32Array {
  const a = new Biquad();
  const b = new Biquad();
  a.setBandpass(fs, centerHz, bwHz);
  b.setBandpass(fs, centerHz, bwHz);
  return x.map((v) => b.process(a.process(v)));
}

/** AGC do rádio: ataque rápido, recuperação lenta; o ruído "sobe" nos espaços. */
function radioAgc(x: Float32Array, fs: number, releaseSec: number, maxGainDb = 30): Float32Array {
  const att = 1 - Math.exp(-1 / (0.002 * fs));
  const rel = 1 - Math.exp(-1 / (releaseSec * fs));
  const gMax = 10 ** (maxGainDb / 20);
  let level = 0;
  return x.map((v) => {
    const a = Math.abs(v);
    level += (a > level ? att : rel) * (a - level);
    return v * Math.min(gMax, 0.5 / Math.max(level, 1e-9));
  });
}

function hum(x: Float32Array, fs: number, amp: number): Float32Array {
  for (let i = 0; i < x.length; i++) {
    let h = 0;
    for (const f of [120, 180, 240, 300, 360, 420, 480, 540, 660, 720, 780]) h += Math.sin((2 * Math.PI * f * i) / fs + f);
    x[i] = (x[i] as number) + amp * h;
  }
  return x;
}

/** Estalos de QRN: rajadas de 0,5 a 3 ms a cada ~120–500 ms (como nos testes). */
function qrn(x: Float32Array, fs: number, seed: number, level = 0.8): Float32Array {
  const rand = mulberry32(seed * 31337);
  const n = gaussian(mulberry32(seed * 7));
  let i = Math.round(fs * 0.1);
  while (i < x.length) {
    const len = Math.round(fs * (0.0005 + 0.0025 * rand()));
    for (let j = 0; j < len && i + j < x.length; j++) x[i + j] = (x[i + j] as number) + level * n();
    i += Math.round(fs * (0.12 + 0.38 * rand()));
  }
  return x;
}

const keyer = (text: string, wpm: number, seed: number, farnsworthWpm?: number) =>
  textToSegments(text, { wpm, jitter: 0.05, seed, ...(farnsworthWpm ? { farnsworthWpm } : {}) });

/** Sinal de keyer (punho com 5% de variação) a 700 Hz com ruído. */
function basic(wpm: number, snrDb: number, opts: Partial<RenderOptions> = {}, text = QSO) {
  return (seed: number, fs: number) => addNoise(render(keyer(text, wpm, seed), { fs, freqHz: 700, ...opts }), fs, snrDb, seed);
}

export const SCENARIOS: Scenario[] = [
  // Referência
  { group: 'Referência', name: 'Keyer 20 WPM, 10 dB', ref: QSO, make: basic(20, 10) },

  // Curva de SNR
  ...[6, 3, 0, -3, -6].map((snr) => ({ group: 'SNR', name: `Keyer 20 WPM, ${snr} dB`, ref: QSO, make: basic(20, snr) })),

  // Velocidade
  ...[5, 12, 30, 35, 40, 50].map((wpm) => ({ group: 'Velocidade', name: `Keyer ${wpm} WPM, 10 dB`, ref: QSO, make: basic(wpm, 10) })),

  // Aulas (LCWO): grupos de 5 com os 40 caracteres de Koch
  ...([[20, 5], [20, 10], [25, 15]] as const).map(([wpm, farn]) => ({
    group: 'Aula (LCWO)',
    name: `Koch 40 caracteres, ${wpm}/${farn} WPM Farnsworth, 15 dB`,
    ref: '',
    make: (seed: number, fs: number) => addNoise(render(keyer(kochGroups(seed), wpm, seed, farn), { fs, freqHz: 700 }), fs, 15, seed),
  })),

  // Punho
  ...([[3, 0.1, 'chave manual, traço 3×, variação 10%'], [2.5, 0.15, 'chave manual, traço 2,5×, variação 15%'], [4, 0.15, 'chave manual, traço 4×, variação 15%'], [3, 0.25, 'chave manual muito irregular (25%)']] as const).map(
    ([ratio, jit, label]) => ({
      group: 'Punho',
      name: `18 WPM, ${label}, 15 dB`,
      ref: QSO,
      make: (seed: number, fs: number) => addNoise(render(handKey(QSO, 18, ratio, jit, seed), { fs, freqHz: 700 }), fs, 15, seed),
    }),
  ),
  {
    group: 'Punho',
    name: '22 WPM, bug (pontos regulares, traço 3,5× com 20%), 15 dB',
    ref: QSO,
    make: (seed, fs) => addNoise(render(handKey(QSO, 22, 3.5, 0.2, seed, 0.03), { fs, freqHz: 700 }), fs, 15, seed),
  },

  // Propagação
  // Com 15 dB no pico, o fundo de um QSB de 20 dB fica em -5 dB (abaixo do limite do decoder em
  // sinal constante): parte do texto se perde de qualquer jeito. Com 25 dB no pico o fundo fica em 5 dB.
  ...([[10, 3, 15], [20, 3, 15], [20, 8, 15], [20, 3, 25], [20, 8, 25]] as const).map(([depth, period, peak]) => ({
    group: 'Propagação',
    name: `QSB ${depth} dB a cada ${period} s, 20 WPM, ${peak} dB no pico`,
    ref: QSO,
    make: basic(20, peak, { ampAt: (t: number) => 10 ** (-(depth / 20) * (0.5 - 0.5 * Math.cos((2 * Math.PI * t) / period))) }),
  })),
  {
    group: 'Propagação',
    name: 'Flutter moderado (~7 dB a 12 e 17 Hz), 20 WPM, 15 dB',
    ref: QSO,
    make: basic(20, 15, { ampAt: (t) => 1 + 0.35 * Math.sin(2 * Math.PI * 12 * t) + 0.2 * Math.sin(2 * Math.PI * 17 * t + 1) }),
  },
  {
    group: 'Propagação',
    name: 'Flutter forte (~20 dB a 12 e 17 Hz), 20 WPM, 15 dB',
    ref: QSO,
    make: basic(20, 15, { ampAt: (t) => Math.abs(0.6 + 0.3 * Math.sin(2 * Math.PI * 12 * t) + 0.25 * Math.sin(2 * Math.PI * 17 * t + 1)) }),
  },
  { group: 'Transmissor', name: 'Chirp +40 Hz no começo de cada marca, 20 WPM, 10 dB', ref: QSO, make: basic(20, 10, { chirpHz: 40, chirpMs: 25 }) },

  // Rádio
  {
    group: 'Rádio',
    name: 'Filtro CW de 250 Hz (ringing), 20 WPM, 10 dB',
    ref: QSO,
    make: (seed, fs) => narrowFilter(basic(20, 10)(seed, fs), fs, 700, 250),
  },
  {
    group: 'Rádio',
    name: 'Filtro CW de 250 Hz (ringing), 30 WPM, 10 dB',
    ref: QSO,
    make: (seed, fs) => narrowFilter(basic(30, 10)(seed, fs), fs, 700, 250),
  },
  { group: 'Rádio', name: 'AGC rápido (0,1 s), 20 WPM, 10 dB', ref: QSO, make: (seed, fs) => radioAgc(basic(20, 10)(seed, fs), fs, 0.1) },
  { group: 'Rádio', name: 'AGC lento (1 s), 20 WPM, 10 dB', ref: QSO, make: (seed, fs) => radioAgc(basic(20, 10)(seed, fs), fs, 1) },
  {
    group: 'Rádio',
    name: 'Áudio saturado (clipping 6 dB), 20 WPM, 10 dB',
    ref: QSO,
    make: (seed, fs) => basic(20, 10)(seed, fs).map((v) => Math.max(-0.25, Math.min(0.25, v))),
  },

  // Interferência
  {
    group: 'Interferência',
    name: 'Estação vizinha +10 dB a 150 Hz, 20 WPM, 10 dB',
    ref: QSO,
    make: (seed, fs) =>
      mix(basic(20, 10)(seed, fs), render(keyer('TEST DE PY1ABC 5NN TU '.repeat(5), 26, seed + 9), { fs, freqHz: 850, amp: AMP * 3.16 })),
  },
  { group: 'Interferência', name: 'Estalos (QRN), 20 WPM, 10 dB', ref: QSO, make: (seed, fs) => qrn(basic(20, 10)(seed, fs), fs, seed) },

  // Microfone
  {
    group: 'Microfone',
    name: 'Sala com eco (RT60 0,4 s) e zumbido, tom 650 Hz, app em 700',
    ref: QSO,
    make: (seed, fs) => {
      let x = addNoise(render(keyer(QSO, 20, seed), { fs, freqHz: 650 }), fs, 20, seed);
      x = addReverb(x, fs, 0.4, 0.3);
      addRoomNoise(x, 0.01, seed);
      return hum(x, fs, 0.005);
    },
  },

  // Dois operadores
  {
    group: 'QSO',
    name: 'Dois operadores: 22 WPM a 700 Hz e 15 WPM a 730 Hz (−6 dB), 15 dB',
    ref: `${QSO} PT2VHF DE PY9ZZZ R TNX ALEX UR RST 579 NAME JOAO 73 <SK>`,
    make: (seed, fs) => {
      const a = render(keyer(QSO, 22, seed), { fs, freqHz: 700, tailSec: 1.5 });
      const b = render(keyer('PT2VHF DE PY9ZZZ R TNX ALEX UR RST 579 NAME JOAO 73 <SK>', 15, seed + 50), { fs, freqHz: 730, amp: AMP / 2, leadSec: 0 });
      return addNoise(concat(a, b), fs, 15, seed);
    },
  },

  // Placa de som
  { group: 'Placa de som', name: 'Keyer 20 WPM, 10 dB a 44,1 kHz', ref: QSO, fs: 44100, make: basic(20, 10) },
];

/** Texto de referência de um cenário para uma semente (as aulas mudam a cada semente). */
export function referenceOf(sc: Scenario, seed: number): string {
  if (sc.group === 'Aula (LCWO)') return kochGroups(seed);
  return sc.ref;
}
