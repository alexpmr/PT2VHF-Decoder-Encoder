/** Funções puras do waterfall (testáveis sem DOM). */
import { USEFUL_MAX_HZ, USEFUL_MIN_HZ } from '../dsp/cwDecoder';

export interface FreqView {
  minHz: number;
  maxHz: number;
  width: number;
}

export function hzToX(hz: number, v: FreqView): number {
  return ((hz - v.minHz) / (v.maxHz - v.minHz)) * v.width;
}

export function xToHz(x: number, v: FreqView): number {
  return v.minHz + (x / v.width) * (v.maxHz - v.minHz);
}

/**
 * dB → índice de cor 0..255.
 * @param level piso em dB (abaixo disso fica preto)
 * @param contrast faixa em dB mapeada na paleta inteira
 */
export function dbToLevel(db: number, level: number, contrast: number): number {
  const t = (db - level) / Math.max(1, contrast);
  return Math.round(Math.min(1, Math.max(0, t)) * 255);
}

export function clampTone(hz: number): number {
  return Math.min(USEFUL_MAX_HZ, Math.max(USEFUL_MIN_HZ, hz));
}

/** Paleta tipo "SDR": preto → azul → ciano → amarelo → vermelho → branco. RGBA empacotado. */
export function buildPalette(): Uint32Array {
  const stops: [number, number, number, number][] = [
    [0, 0, 0, 0], [0.2, 0, 0, 140], [0.4, 0, 160, 220], [0.6, 240, 220, 0], [0.8, 255, 60, 0], [1, 255, 255, 255],
  ];
  const pal = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    const t = i / 255;
    let j = 0;
    while (j < stops.length - 2 && t > (stops[j + 1] as number[])[0]!) j++;
    const [t0, r0, g0, b0] = stops[j]!;
    const [t1, r1, g1, b1] = stops[j + 1]!;
    const f = (t - t0) / (t1 - t0);
    const r = Math.round(r0 + (r1 - r0) * f);
    const g = Math.round(g0 + (g1 - g0) * f);
    const b = Math.round(b0 + (b1 - b0) * f);
    pal[i] = (255 << 24) | (b << 16) | (g << 8) | r; // little-endian ABGR para ImageData
  }
  return pal;
}
