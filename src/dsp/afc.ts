/**
 * AFC grosso: procura o pico do espectro numa janela em torno da sintonia.
 * Usado ao clicar no waterfall, para "cair" exatamente em cima do tom.
 * O acompanhamento fino da deriva fica no CwDecoder (discriminador de fase).
 */

export interface Peak {
  frequencyHz: number;
  db: number;
}

/**
 * @param spectrumDb magnitude em dB por bin (bin 0 = 0 Hz)
 * @param binHz largura de cada bin
 * @param centerHz centro da busca
 * @param searchHz meia largura da janela de busca
 */
export function findPeak(spectrumDb: ArrayLike<number>, binHz: number, centerHz: number, searchHz: number): Peak | null {
  const lo = Math.max(1, Math.ceil((centerHz - searchHz) / binHz));
  const hi = Math.min(spectrumDb.length - 2, Math.floor((centerHz + searchHz) / binHz));
  if (hi < lo) return null;
  let k = lo;
  for (let i = lo + 1; i <= hi; i++) if ((spectrumDb[i] as number) > (spectrumDb[k] as number)) k = i;
  // Interpolação parabólica sobre os três bins em dB.
  const a = spectrumDb[k - 1] as number;
  const b = spectrumDb[k] as number;
  const c = spectrumDb[k + 1] as number;
  const den = a - 2 * b + c;
  const delta = den !== 0 ? Math.max(-0.5, Math.min(0.5, (0.5 * (a - c)) / den)) : 0;
  return { frequencyHz: (k + delta) * binHz, db: b - 0.25 * (a - c) * delta };
}

/** Média em dB de vários quadros (suaviza o ruído antes de procurar o pico). */
export function averageFrames(frames: readonly Float32Array[]): Float32Array | null {
  const first = frames[0];
  if (!first) return null;
  const out = new Float32Array(first.length);
  for (const f of frames) for (let i = 0; i < out.length; i++) out[i] = (out[i] as number) + (f[i] ?? 0) / frames.length;
  return out;
}
