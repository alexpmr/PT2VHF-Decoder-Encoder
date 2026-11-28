/**
 * Gerador CW sintético: texto → amostras de áudio.
 *
 * Usado nos testes (sinal com SNR, deriva e "punho" humano controlados) e como
 * sidetone de pré-visualização do Sender. NÃO transmite nada.
 *
 * Convenção de SNR: potência do tom com a tecla abaixada dividida pela potência
 * do ruído numa banda de referência de 2500 Hz (padrão de geradores de teste de
 * radioamador). O ruído é branco e gaussiano em toda a banda 0..fs/2.
 */
import { encodeText } from './morse';
import { gaussian, mulberry32 } from './random';

export interface CwTiming {
  /** duração do ponto e do espaço entre elementos, em segundos */
  dot: number;
  /** espaço entre caracteres (3 pontos, ou esticado no Farnsworth) */
  charGap: number;
  /** espaço entre palavras (7 pontos, ou esticado no Farnsworth) */
  wordGap: number;
}

export const MIN_WPM = 5;
export const MAX_WPM = 60;

/**
 * Temporização PARIS (50 unidades por palavra). Com Farnsworth, os caracteres
 * saem na velocidade `wpm` e os espaços são esticados para dar a velocidade
 * efetiva `farnsworthWpm` (fórmula da ARRL).
 */
export function cwTiming(wpm: number, farnsworthWpm?: number): CwTiming {
  if (!(wpm >= MIN_WPM && wpm <= MAX_WPM)) throw new RangeError(`WPM fora da faixa ${MIN_WPM}–${MAX_WPM}: ${wpm}`);
  const dot = 1.2 / wpm;
  if (farnsworthWpm === undefined || farnsworthWpm >= wpm) {
    if (farnsworthWpm !== undefined && farnsworthWpm > wpm) {
      throw new RangeError('A velocidade Farnsworth deve ser menor ou igual à velocidade dos caracteres');
    }
    return { dot, charGap: 3 * dot, wordGap: 7 * dot };
  }
  if (!(farnsworthWpm >= 2)) throw new RangeError(`Velocidade Farnsworth inválida: ${farnsworthWpm}`);
  const s = farnsworthWpm;
  const ta = (60 * wpm - 37.2 * s) / (s * wpm); // atraso total das 19 unidades de espaço
  return { dot, charGap: (3 * ta) / 19, wordGap: (7 * ta) / 19 };
}

export interface KeySegment {
  on: boolean;
  duration: number;
}

export interface TimingOptions {
  wpm: number;
  farnsworthWpm?: number;
  /** desvio padrão do "punho", como fração do ponto, somado a cada elemento (0 = perfeito) */
  jitter?: number;
  seed?: number;
}

/** Texto → sequência de segmentos de tecla (abaixada/levantada) em segundos. */
export function textToSegments(text: string, opts: TimingOptions): KeySegment[] {
  const t = cwTiming(opts.wpm, opts.farnsworthWpm);
  const jitter = opts.jitter ?? 0;
  const normal = gaussian(mulberry32((opts.seed ?? 1) * 2654435761));
  const vary = (d: number) => (jitter > 0 ? Math.max(0.3 * t.dot, d + normal() * jitter * t.dot) : d);

  const segs: KeySegment[] = [];
  const words = encodeText(text);
  const trailingSpace = /\s$/.test(text);
  words.forEach((word, wi) => {
    word.forEach((code, ci) => {
      for (let ei = 0; ei < code.length; ei++) {
        segs.push({ on: true, duration: vary(code[ei] === '-' ? 3 * t.dot : t.dot) });
        if (ei < code.length - 1) segs.push({ on: false, duration: vary(t.dot) });
      }
      if (ci < word.length - 1) segs.push({ on: false, duration: vary(t.charGap) });
    });
    if (wi < words.length - 1 || trailingSpace) segs.push({ on: false, duration: vary(t.wordGap) });
  });
  return segs;
}

export interface CwSynthOptions extends TimingOptions {
  sampleRate: number;
  frequencyHz: number;
  /** amplitude de pico do tom (0..1), padrão 0,5 */
  amplitude?: number;
  /** rampa de subida e descida (cosseno levantado), em ms. Padrão 5 ms */
  riseMs?: number;
  /** SNR em dB na banda de referência. Sem valor = sem ruído */
  snrDb?: number;
  /** banda de referência do SNR, padrão 2500 Hz */
  noiseBandwidthHz?: number;
  /** deriva linear total de frequência ao longo de todo o sinal, em Hz */
  driftHz?: number;
  /** silêncio (ou só ruído) antes e depois, em ms. Padrão 500 ms */
  leadInMs?: number;
  tailMs?: number;
}

export interface CwSynthResult {
  samples: Float32Array;
  segments: KeySegment[];
  durationSec: number;
  /** frequência instantânea do tom no instante t (s) */
  frequencyAt(t: number): number;
}

export function synthesizeCw(text: string, opts: CwSynthOptions): CwSynthResult {
  const fs = opts.sampleRate;
  const amp = opts.amplitude ?? 0.5;
  const rise = Math.max(0, (opts.riseMs ?? 5) / 1000);
  const lead = (opts.leadInMs ?? 500) / 1000;
  const tail = (opts.tailMs ?? 500) / 1000;
  const segments = text.trim() === '' ? [] : textToSegments(text, opts);
  const keyed = segments.reduce((a, s) => a + s.duration, 0);
  const n = Math.round((lead + keyed + tail) * fs);
  const durationSec = n / fs;
  const drift = opts.driftHz ?? 0;
  const frequencyAt = (t: number) => opts.frequencyHz + (durationSec > 0 ? (drift * t) / durationSec : 0);

  // Envoltória: cada marca sobe em `rise` a partir do início e desce em `rise`
  // a partir do fim. Assim a largura a 50% da amplitude é a duração nominal.
  const env = new Float32Array(n);
  let t = lead;
  for (const s of segments) {
    if (s.on) {
      const i0 = Math.round(t * fs);
      const i1 = Math.round((t + s.duration) * fs);
      const r = Math.max(1, Math.round(rise * fs));
      for (let i = i0; i < Math.min(n, i1 + r); i++) {
        let g = 1;
        if (i < i0 + r) g = 0.5 - 0.5 * Math.cos((Math.PI * (i - i0)) / r);
        if (i >= i1) g = Math.min(g, 0.5 + 0.5 * Math.cos((Math.PI * (i - i1)) / r));
        env[i] = Math.min(1, (env[i] ?? 0) + g);
      }
    }
    t += s.duration;
  }

  const out = new Float32Array(n);
  let phase = 0;
  for (let i = 0; i < n; i++) {
    out[i] = amp * (env[i] ?? 0) * Math.sin(phase);
    phase += (2 * Math.PI * frequencyAt(i / fs)) / fs;
    if (phase > 2 * Math.PI) phase -= 2 * Math.PI;
  }

  if (opts.snrDb !== undefined) {
    const bw = opts.noiseBandwidthHz ?? 2500;
    const signalPower = (amp * amp) / 2;
    const noiseInBw = signalPower / 10 ** (opts.snrDb / 10);
    const sigma = Math.sqrt((noiseInBw * (fs / 2)) / bw);
    const normal = gaussian(mulberry32(((opts.seed ?? 1) ^ 0x9e3779b9) >>> 0));
    for (let i = 0; i < n; i++) out[i] = (out[i] ?? 0) + sigma * normal();
  }

  return { samples: out, segments, durationSec, frequencyAt };
}
