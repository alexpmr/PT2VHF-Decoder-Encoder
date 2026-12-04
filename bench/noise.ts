/**
 * Ruídos realistas SEM sinal CW (SIMULAÇÃO), para medir quanto texto o decoder inventa.
 * Relato real (04/12/2026): "mesmo com ruído, ele mostra caracteres aleatórios".
 * Os testes antigos usavam só ruído branco por 10–20 s; aqui são minutos de ruído como o de um
 * receptor (filtro de SSB ou de CW, AGC, estática) e de um microfone numa sala.
 */
import { Biquad } from '../src/dsp/biquad';
import { gaussian, mulberry32 } from '../src/dsp/random';

export interface NoiseCase {
  name: string;
  make(seed: number, fs: number, seconds: number): Float32Array;
}

function white(seed: number, n: number, rms: number): Float32Array {
  const g = gaussian(mulberry32(seed * 7919 + 13));
  const x = new Float32Array(n);
  for (let i = 0; i < n; i++) x[i] = rms * g();
  return x;
}

/** Passa-banda de 4ª ordem (dois biquads) entre `lo` e `hi`. */
function band(x: Float32Array, fs: number, lo: number, hi: number): Float32Array {
  const center = Math.sqrt(lo * hi);
  const a = new Biquad();
  const b = new Biquad();
  a.setBandpass(fs, center, hi - lo);
  b.setBandpass(fs, center, hi - lo);
  return x.map((v) => b.process(a.process(v)));
}

/** Multiplica por um ganho que varia no tempo. */
function gain(x: Float32Array, fs: number, at: (t: number) => number): Float32Array {
  return x.map((v, i) => v * at(i / fs));
}

/** Estática: estouros de 20 a 300 ms, bem acima do ruído, a intervalos irregulares. */
function crashes(x: Float32Array, fs: number, seed: number, level: number): Float32Array {
  const r = mulberry32(seed * 104729);
  const g = gaussian(mulberry32(seed * 31));
  let i = Math.round(fs * (0.5 + r()));
  while (i < x.length) {
    const len = Math.round(fs * (0.02 + 0.28 * r() * r()));
    const amp = level * (0.3 + 0.7 * r());
    for (let j = 0; j < len && i + j < x.length; j++) x[i + j] = (x[i + j] as number) + amp * Math.exp(-3 * (j / len)) * g();
    i += len + Math.round(fs * (0.3 + 4 * r()));
  }
  return x;
}

/** Batidas e cliques da sala (teclado, mesa): 3 a 30 ms, espectro largo. */
function thumps(x: Float32Array, fs: number, seed: number, level: number): Float32Array {
  const r = mulberry32(seed * 6151);
  const g = gaussian(mulberry32(seed * 17));
  let i = Math.round(fs * r());
  while (i < x.length) {
    const len = Math.round(fs * (0.003 + 0.027 * r()));
    for (let j = 0; j < len && i + j < x.length; j++) x[i + j] = (x[i + j] as number) + level * Math.exp(-5 * (j / len)) * g();
    i += len + Math.round(fs * (0.08 + 1.5 * r()));
  }
  return x;
}

/** Voz aproximada: harmônicos de um tom que varia (100–220 Hz), em sílabas de 3 a 6 por segundo. */
function voice(fs: number, seed: number, n: number, level: number): Float32Array {
  const r = mulberry32(seed * 2221);
  const x = new Float32Array(n);
  let phase = 0;
  let pitch = 140;
  let target = 140;
  let env = 0;
  let on = false;
  let until = 0;
  for (let i = 0; i < n; i++) {
    if (i >= until) {
      on = r() < 0.7;
      until = i + Math.round(fs * (0.08 + 0.25 * r()));
      target = 100 + 120 * r();
    }
    pitch += (target - pitch) * (8 / fs);
    env += ((on ? 1 : 0) - env) * (40 / fs);
    phase += (2 * Math.PI * pitch) / fs;
    let s = 0;
    for (let h = 1; h <= 18; h++) s += Math.sin(h * phase) / (1 + Math.abs(h * pitch - 600) / 400);
    x[i] = level * env * s * 0.2;
  }
  return x;
}

function hum(x: Float32Array, fs: number, amp: number): Float32Array {
  return x.map((v, i) => {
    let h = 0;
    for (const f of [60, 120, 180, 240, 300, 360, 420, 480, 540, 660, 720, 780]) h += Math.sin((2 * Math.PI * f * i) / fs + f);
    return v + amp * h;
  });
}

function add(a: Float32Array, b: Float32Array): Float32Array {
  return a.map((v, i) => v + (b[i] as number));
}

const n = (fs: number, seconds: number) => Math.round(fs * seconds);

export const NOISES: NoiseCase[] = [
  { name: 'Ruído branco fraco', make: (s, fs, sec) => white(s, n(fs, sec), 0.01) },
  { name: 'Ruído branco forte', make: (s, fs, sec) => white(s, n(fs, sec), 0.2) },
  { name: 'Receptor em SSB (300–2700 Hz)', make: (s, fs, sec) => band(white(s, n(fs, sec), 0.3), fs, 300, 2700) },
  { name: 'Receptor com filtro de CW (500 Hz em 700)', make: (s, fs, sec) => band(white(s, n(fs, sec), 0.5), fs, 450, 950) },
  { name: 'Receptor com filtro de CW estreito (250 Hz)', make: (s, fs, sec) => band(white(s, n(fs, sec), 0.7), fs, 575, 825) },
  {
    name: 'SSB com ruído subindo e descendo (AGC/QSB, ±10 dB)',
    make: (s, fs, sec) => gain(band(white(s, n(fs, sec), 0.3), fs, 300, 2700), fs, (t) => 10 ** (0.5 * Math.sin(2 * Math.PI * 0.23 * t) + 0.25 * Math.sin(2 * Math.PI * 1.1 * t))),
  },
  { name: 'SSB com estática (estouros de 20–300 ms)', make: (s, fs, sec) => crashes(band(white(s, n(fs, sec), 0.1), fs, 300, 2700), fs, s, 1.2) },
  { name: 'Filtro de CW com estática', make: (s, fs, sec) => band(crashes(white(s, n(fs, sec), 0.2), fs, s, 3), fs, 450, 950) },
  { name: 'Microfone na sala: ruído fraco e batidas', make: (s, fs, sec) => thumps(white(s, n(fs, sec), 0.004), fs, s, 0.3) },
  { name: 'Microfone na sala com zumbido e batidas', make: (s, fs, sec) => thumps(hum(white(s, n(fs, sec), 0.004), fs, 0.004), fs, s, 0.3) },
  { name: 'Voz (SSB ou alguém falando perto)', make: (s, fs, sec) => add(white(s, n(fs, sec), 0.01), voice(fs, s, n(fs, sec), 0.4)) },
  { name: 'Voz pelo receptor em SSB', make: (s, fs, sec) => band(add(white(s, n(fs, sec), 0.05), voice(fs, s, n(fs, sec), 0.5)), fs, 300, 2700) },
  { name: 'Silêncio digital (zeros)', make: (_s, fs, sec) => new Float32Array(n(fs, sec)) },
  { name: 'Quase silêncio (microfone mudo, ruído de −80 dB)', make: (s, fs, sec) => white(s, n(fs, sec), 0.0001) },
];
