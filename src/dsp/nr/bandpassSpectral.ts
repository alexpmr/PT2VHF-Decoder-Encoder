/**
 * NR básica: passa-banda estreito centrado no tom + subtração espectral simples.
 *
 * 1. Dois biquads passa-banda em cascata (4ª ordem), centrados no tom do AFC.
 * 2. STFT com janela raiz-de-Hann (análise e síntese) e 50% de sobreposição.
 *    Ruído estimado por bin com rastreamento de mínimo (sobe devagar, desce
 *    rápido). Ganho de Wiener simplificado com sobre-subtração e piso.
 *
 * É propositalmente simples: serve de base e de referência para os plugins
 * futuros. Introduz atraso de um quadro de STFT (≈ 32 ms).
 */
import { Biquad } from '../biquad';
import { fftInPlace, periodicHann } from '../fft';
import type { NoiseReducer, NoiseReducerConfig, NoiseReducerFactory } from './NoiseReducer';

export interface BandpassSpectralOptions {
  bandwidthHz?: number;
  /** fator de sobre-subtração (padrão 2) */
  overSubtraction?: number;
  /** ganho mínimo por bin, linear (padrão 0,1 = -20 dB) */
  gainFloor?: number;
}

export class BandpassSpectralNR implements NoiseReducer {
  readonly id = 'bandpass-spectral';
  readonly latencySamples: number;
  private readonly fs: number;
  private readonly bw: number;
  private readonly over: number;
  private readonly floor: number;
  private readonly bp1 = new Biquad();
  private readonly bp2 = new Biquad();
  private center = 0;

  private readonly n: number;
  private readonly hop: number;
  private readonly win: Float64Array;
  private readonly inBuf: Float64Array;
  private inPos: number;
  private readonly ola: Float64Array;
  private readonly outBuf: Float64Array;
  private outPos = 0;
  private readonly re: Float64Array;
  private readonly im: Float64Array;
  private readonly psd: Float64Array;
  private readonly noise: Float64Array;
  private readonly gain: Float64Array;
  private frames = 0;

  constructor(cfg: NoiseReducerConfig, opts: BandpassSpectralOptions = {}) {
    this.fs = cfg.sampleRate;
    this.bw = opts.bandwidthHz ?? 200;
    this.over = opts.overSubtraction ?? 2;
    this.floor = opts.gainFloor ?? 0.1;
    this.setCenterFrequency(cfg.centerHz);

    this.n = 2 ** Math.round(Math.log2(this.fs * 0.032));
    this.hop = this.n / 2;
    this.latencySamples = this.n;
    this.win = periodicHann(this.n).map(Math.sqrt);
    this.inBuf = new Float64Array(this.n);
    this.inPos = this.n - this.hop;
    this.ola = new Float64Array(this.n);
    this.outBuf = new Float64Array(this.hop);
    this.re = new Float64Array(this.n);
    this.im = new Float64Array(this.n);
    const bins = this.n / 2 + 1;
    this.psd = new Float64Array(bins);
    this.noise = new Float64Array(bins);
    this.gain = new Float64Array(bins).fill(1);
  }

  setCenterFrequency(hz: number): void {
    if (Math.abs(hz - this.center) < 0.5) return;
    this.center = hz;
    this.bp1.setBandpass(this.fs, hz, this.bw);
    this.bp2.setBandpass(this.fs, hz, this.bw);
  }

  process(input: Float32Array, output: Float32Array): void {
    for (let i = 0; i < input.length; i++) {
      const x = this.bp2.process(this.bp1.process(input[i] as number));
      this.inBuf[this.inPos++] = x;
      output[i] = this.outBuf[this.outPos++] as number;
      if (this.inPos === this.n) this.processFrame();
    }
  }

  reset(): void {
    this.bp1.reset();
    this.bp2.reset();
    this.inBuf.fill(0);
    this.ola.fill(0);
    this.outBuf.fill(0);
    this.inPos = this.n - this.hop;
    this.outPos = 0;
    this.frames = 0;
    this.gain.fill(1);
  }

  private processFrame(): void {
    const n = this.n;
    for (let i = 0; i < n; i++) {
      this.re[i] = (this.inBuf[i] as number) * (this.win[i] as number);
      this.im[i] = 0;
    }
    fftInPlace(this.re, this.im);

    const bins = n / 2 + 1;
    for (let k = 0; k < bins; k++) {
      const p = (this.re[k] as number) ** 2 + (this.im[k] as number) ** 2;
      const s = this.frames === 0 ? p : 0.7 * (this.psd[k] as number) + 0.3 * p;
      this.psd[k] = s;
      // Rastreamento de mínimo: desce imediatamente, sobe ~3 dB/s.
      const nz = this.noise[k] as number;
      this.noise[k] = this.frames === 0 || s < nz ? s : nz * (1 + 0.7 * (this.hop / this.fs));
      const g = Math.max(this.floor, 1 - (this.over * (this.noise[k] as number)) / Math.max(s, 1e-20));
      this.gain[k] = 0.5 * (this.gain[k] as number) + 0.5 * g;
    }
    this.frames++;

    for (let k = 0; k < n; k++) {
      const g = this.gain[k <= n / 2 ? k : n - k] as number;
      this.re[k] = (this.re[k] as number) * g;
      // conjugado para a IFFT via FFT direta
      this.im[k] = -(this.im[k] as number) * g;
    }
    fftInPlace(this.re, this.im);
    for (let i = 0; i < n; i++) {
      this.ola[i] = (this.ola[i] as number) + ((this.re[i] as number) / n) * (this.win[i] as number);
    }

    this.outBuf.set(this.ola.subarray(0, this.hop));
    this.ola.copyWithin(0, this.hop);
    this.ola.fill(0, n - this.hop);
    this.inBuf.copyWithin(0, this.hop);
    this.inPos = n - this.hop;
    this.outPos = 0;
  }
}

export const bandpassSpectralFactory: NoiseReducerFactory = {
  id: 'bandpass-spectral',
  name: 'Passa-banda + subtração espectral',
  description: 'Filtro de 200 Hz centrado no tom (segue o AFC) e subtração espectral simples.',
  create: (cfg) => new BandpassSpectralNR(cfg),
};
