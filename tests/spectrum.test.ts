import { describe, expect, it } from 'vitest';
import { fftInPlace, hannWindow } from '../src/dsp/fft';
import { SpectrumAnalyzer } from '../src/dsp/spectrum';
import { findPeak } from '../src/dsp/afc';

function tone(fs: number, f: number, n: number, a = 1): Float32Array {
  const x = new Float32Array(n);
  for (let i = 0; i < n; i++) x[i] = a * Math.sin((2 * Math.PI * f * i) / fs);
  return x;
}

describe('fft', () => {
  it('confere com a DFT direta', () => {
    const n = 64;
    const re = new Float64Array(n);
    const im = new Float64Array(n);
    for (let i = 0; i < n; i++) re[i] = Math.sin(i * 0.7) + 0.3 * Math.cos(i * 2.1) + (i % 5) * 0.1;
    const ref = Array.from({ length: n }, (_, k) => {
      let sr = 0;
      let si = 0;
      for (let t = 0; t < n; t++) {
        sr += (re[t] ?? 0) * Math.cos((-2 * Math.PI * k * t) / n);
        si += (re[t] ?? 0) * Math.sin((-2 * Math.PI * k * t) / n);
      }
      return [sr, si];
    });
    fftInPlace(re, im);
    for (let k = 0; k < n; k++) {
      expect(re[k]).toBeCloseTo(ref[k]?.[0] ?? NaN, 9);
      expect(im[k]).toBeCloseTo(ref[k]?.[1] ?? NaN, 9);
    }
  });

  it('rejeita tamanho que não é potência de 2', () => {
    expect(() => fftInPlace(new Float64Array(10), new Float64Array(10))).toThrow();
  });

  it('janela Hann: zero na ponta e 1 no centro', () => {
    const w = hannWindow(9);
    expect(w[0]).toBeCloseTo(0, 9);
    expect(w[8]).toBeCloseTo(0, 9);
    expect(w[4]).toBeCloseTo(1, 9);
  });
});

describe('SpectrumAnalyzer', () => {
  it('senoide de amplitude 1 aparece em ~0 dBFS no bin certo', () => {
    const fs = 8000;
    const sa = new SpectrumAnalyzer({ sampleRate: fs, fftSize: 1024, hopSize: 512, maxHz: 1500 });
    const frames = sa.push(tone(fs, 703.125, 4096));
    expect(frames.length).toBe(Math.floor((4096 - 1024) / 512) + 1);
    const db = frames.at(-1)!;
    const k = Math.round(703.125 / sa.binHz);
    expect(db[k]).toBeGreaterThan(-0.5);
    expect(db[k]).toBeLessThan(0.5);
    expect(db.length).toBe(Math.floor(1500 / sa.binHz) + 1);
  });

  it('gera os mesmos quadros em streaming (blocos de 128)', () => {
    const fs = 8000;
    const x = tone(fs, 600, 5000, 0.3);
    const a = new SpectrumAnalyzer({ sampleRate: fs, fftSize: 512, hopSize: 256, maxHz: 1500 });
    const b = new SpectrumAnalyzer({ sampleRate: fs, fftSize: 512, hopSize: 256, maxHz: 1500 });
    const fa = a.push(x);
    const fb: Float32Array[] = [];
    for (let i = 0; i < x.length; i += 128) fb.push(...b.push(x.subarray(i, i + 128)));
    expect(fb).toEqual(fa);
  });

  it('escolhe tamanho de FFT para ~6 Hz de resolução por padrão', () => {
    expect(new SpectrumAnalyzer({ sampleRate: 48000 }).fftSize).toBe(8192);
    expect(new SpectrumAnalyzer({ sampleRate: 8000 }).fftSize).toBe(1024);
  });
});

describe('findPeak (AFC grosso)', () => {
  it('acha o pico com interpolação parabólica (erro < 1 Hz)', () => {
    const fs = 8000;
    const sa = new SpectrumAnalyzer({ sampleRate: fs, fftSize: 1024, hopSize: 1024, maxHz: 1500 });
    const db = sa.push(tone(fs, 712.3, 1024))[0]!;
    const p = findPeak(db, sa.binHz, 700, 50);
    expect(p).not.toBeNull();
    expect(Math.abs(p!.frequencyHz - 712.3)).toBeLessThan(1);
  });

  it('ignora sinal mais forte fora da janela de busca', () => {
    const fs = 8000;
    const sa = new SpectrumAnalyzer({ sampleRate: fs, fftSize: 1024, hopSize: 1024, maxHz: 1500 });
    const x = tone(fs, 690, 1024, 0.1);
    const y = tone(fs, 900, 1024, 1);
    for (let i = 0; i < x.length; i++) x[i] = (x[i] ?? 0) + (y[i] ?? 0);
    const p = findPeak(sa.push(x)[0]!, sa.binHz, 700, 60);
    expect(Math.abs(p!.frequencyHz - 690)).toBeLessThan(2);
  });

  it('devolve null quando a janela está fora do espectro', () => {
    expect(findPeak(new Float32Array(10), 10, 5000, 50)).toBeNull();
  });
});
