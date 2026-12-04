/**
 * Simulação de microfone captando o alto-falante do rádio numa sala.
 * Reverberação de Schroeder (4 filtros pente em paralelo + 2 passa-tudo em série),
 * ruído ambiente e AGC do rádio. Só para testes (SIMULAÇÃO, não é medição real).
 */
import { gaussian, mulberry32 } from '../../src/dsp/random';

/** Reverberação com tempo RT60 (s) e proporção do som refletido (`wet`, 0..1). */
export function addReverb(x: Float32Array, fs: number, rt60: number, wet: number): Float32Array {
  const combMs = [29.7, 37.1, 41.1, 43.7];
  const out = new Float32Array(x.length);
  for (const ms of combMs) {
    const d = Math.round((ms / 1000) * fs);
    const g = 10 ** ((-3 * (ms / 1000)) / rt60);
    const buf = new Float32Array(d);
    let p = 0;
    for (let i = 0; i < x.length; i++) {
      const y = (x[i] as number) + g * (buf[p] as number);
      buf[p] = y;
      p = (p + 1) % d;
      out[i] = (out[i] as number) + y / combMs.length;
    }
  }
  for (const [ms, g] of [[5, 0.7], [1.7, 0.7]] as const) {
    const d = Math.round((ms / 1000) * fs);
    const buf = new Float32Array(d);
    let p = 0;
    for (let i = 0; i < out.length; i++) {
      const b = buf[p] as number;
      const y = -g * (out[i] as number) + b;
      buf[p] = (out[i] as number) + g * y;
      p = (p + 1) % d;
      out[i] = y;
    }
  }
  // normaliza a energia do refletido para a do direto
  let ex = 0;
  let eo = 0;
  for (let i = 0; i < x.length; i++) {
    ex += (x[i] as number) ** 2;
    eo += (out[i] as number) ** 2;
  }
  const k = eo > 0 ? Math.sqrt(ex / eo) : 0;
  const res = new Float32Array(x.length);
  for (let i = 0; i < x.length; i++) res[i] = (1 - wet) * (x[i] as number) + wet * k * (out[i] as number);
  return res;
}

/** Ruído ambiente "rosa" aproximado (ventilador, sala), com nível RMS `rms`. */
export function addRoomNoise(x: Float32Array, rms: number, seed: number): void {
  const n = gaussian(mulberry32(seed * 104729));
  let b0 = 0;
  let b1 = 0;
  let b2 = 0;
  for (let i = 0; i < x.length; i++) {
    const w = n();
    b0 = 0.99765 * b0 + w * 0.099046;
    b1 = 0.963 * b1 + w * 0.2965164;
    b2 = 0.57 * b2 + w * 1.0526913;
    x[i] = (x[i] as number) + rms * 0.25 * (b0 + b1 + b2 + w * 0.1848);
  }
}
