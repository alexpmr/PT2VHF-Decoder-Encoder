/**
 * Analisador de espectro em streaming para o waterfall: janela Hann, FFT e
 * magnitude em dBFS (senoide de amplitude 1 ≈ 0 dB). Só devolve os bins de
 * 0 até `maxHz`, que é o que o waterfall mostra.
 */
import { fftInPlace, hannWindow } from './fft';

export interface SpectrumOptions {
  sampleRate: number;
  /** potência de 2. Padrão: a mais próxima de fs/6 (≈ 6 Hz por bin) */
  fftSize?: number;
  /** avanço entre quadros em amostras. Padrão: 50 ms (≈ 20 quadros/s) */
  hopSize?: number;
  /** maior frequência devolvida, em Hz. Padrão 1500 Hz */
  maxHz?: number;
}

export class SpectrumAnalyzer {
  readonly fftSize: number;
  readonly hopSize: number;
  readonly binHz: number;
  readonly bins: number;
  private readonly window: Float64Array;
  private readonly norm: number;
  private readonly re: Float64Array;
  private readonly im: Float64Array;
  private buf: Float32Array;
  private len = 0;

  constructor(opts: SpectrumOptions) {
    const fs = opts.sampleRate;
    this.fftSize = opts.fftSize ?? 2 ** Math.round(Math.log2(fs / 6));
    this.hopSize = Math.max(1, Math.min(opts.hopSize ?? Math.round(fs * 0.05), this.fftSize));
    this.binHz = fs / this.fftSize;
    const maxHz = Math.min(opts.maxHz ?? 1500, fs / 2);
    this.bins = Math.floor(maxHz / this.binHz) + 1;
    this.window = hannWindow(this.fftSize);
    this.norm = 2 / this.window.reduce((a, b) => a + b, 0);
    this.re = new Float64Array(this.fftSize);
    this.im = new Float64Array(this.fftSize);
    this.buf = new Float32Array(this.fftSize * 2);
  }

  /** Acrescenta amostras e devolve os quadros completos (dBFS por bin). */
  push(samples: Float32Array): Float32Array[] {
    if (this.len + samples.length > this.buf.length) {
      const bigger = new Float32Array(Math.max(this.buf.length * 2, this.len + samples.length));
      bigger.set(this.buf.subarray(0, this.len));
      this.buf = bigger;
    }
    this.buf.set(samples, this.len);
    this.len += samples.length;

    const frames: Float32Array[] = [];
    let start = 0;
    while (this.len - start >= this.fftSize) {
      frames.push(this.frame(start));
      start += this.hopSize;
    }
    if (start > 0) {
      this.buf.copyWithin(0, start, this.len);
      this.len -= start;
    }
    return frames;
  }

  reset(): void {
    this.len = 0;
  }

  private frame(start: number): Float32Array {
    const n = this.fftSize;
    for (let i = 0; i < n; i++) {
      this.re[i] = (this.buf[start + i] as number) * (this.window[i] as number);
      this.im[i] = 0;
    }
    fftInPlace(this.re, this.im);
    const out = new Float32Array(this.bins);
    for (let k = 0; k < this.bins; k++) {
      const mag = Math.hypot(this.re[k] as number, this.im[k] as number) * this.norm;
      out[k] = 20 * Math.log10(Math.max(mag, 1e-12));
    }
    return out;
  }
}
