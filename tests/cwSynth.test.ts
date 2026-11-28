import { describe, expect, it } from 'vitest';
import { cwTiming, synthesizeCw, textToSegments } from '../src/dsp/cwSynth';

const FS = 8000;
const sum = (xs: number[]) => xs.reduce((a, b) => a + b, 0);

describe('cwTiming', () => {
  it('usa PARIS: ponto = 1,2/WPM segundos', () => {
    const t = cwTiming(20);
    expect(t.dot).toBeCloseTo(0.06, 6);
    expect(t.charGap).toBeCloseTo(0.18, 6);
    expect(t.wordGap).toBeCloseTo(0.42, 6);
  });

  it('Farnsworth (ARRL): espaços esticados para a velocidade efetiva', () => {
    const t = cwTiming(18, 5);
    expect(t.dot).toBeCloseTo(1.2 / 18, 6);
    // "PARIS " a 5 WPM efetivos dura 60/5 = 12 s
    const segs = textToSegments('PARIS ', { wpm: 18, farnsworthWpm: 5 });
    expect(sum(segs.map((s) => s.duration))).toBeCloseTo(12, 3);
  });

  it('rejeita velocidades fora de 5 a 60 WPM', () => {
    expect(() => cwTiming(2)).toThrow();
    expect(() => cwTiming(20, 30)).toThrow();
  });
});

describe('textToSegments', () => {
  it('"PARIS " a 20 WPM dura exatamente 3 s (50 unidades)', () => {
    const segs = textToSegments('PARIS ', { wpm: 20 });
    expect(sum(segs.map((s) => s.duration))).toBeCloseTo(3, 6);
  });

  it('gera marcas de 1 e 3 unidades para "A"', () => {
    const segs = textToSegments('A', { wpm: 20 });
    expect(segs.map((s) => [s.on, Number((s.duration / 0.06).toFixed(3))])).toEqual([
      [true, 1],
      [false, 1],
      [true, 3],
    ]);
  });

  it('jitter muda as durações sem mudar a média', () => {
    const text = 'EEEEEEEEEE EEEEEEEEEE EEEEEEEEEE EEEEEEEEEE';
    const segs = textToSegments(text, { wpm: 20, jitter: 0.1, seed: 7 });
    const marks = segs.filter((s) => s.on).map((s) => s.duration);
    const mean = sum(marks) / marks.length;
    const sd = Math.sqrt(sum(marks.map((m) => (m - mean) ** 2)) / marks.length);
    expect(mean).toBeGreaterThan(0.06 * 0.95);
    expect(mean).toBeLessThan(0.06 * 1.05);
    expect(sd).toBeGreaterThan(0.06 * 0.05);
    expect(sd).toBeLessThan(0.06 * 0.15);
  });
});

describe('synthesizeCw', () => {
  const base = { sampleRate: FS, wpm: 20, frequencyHz: 700, leadInMs: 0, tailMs: 0 };

  it('é determinístico para a mesma semente', () => {
    const a = synthesizeCw('TEST', { ...base, snrDb: 10, jitter: 0.1, seed: 3 }).samples;
    const b = synthesizeCw('TEST', { ...base, snrDb: 10, jitter: 0.1, seed: 3 }).samples;
    const c = synthesizeCw('TEST', { ...base, snrDb: 10, jitter: 0.1, seed: 4 }).samples;
    expect(a).toEqual(b);
    expect(a).not.toEqual(c);
  });

  it('aplica rampa de subida: começa em ~0 e chega à amplitude após riseMs', () => {
    const { samples } = synthesizeCw('T', { ...base, amplitude: 0.5, riseMs: 5 });
    const rise = Math.round(0.005 * FS);
    const peak = (from: number, to: number) => {
      let m = 0;
      for (let i = from; i < to; i++) m = Math.max(m, Math.abs(samples[i] ?? 0));
      return m;
    };
    expect(peak(0, 4)).toBeLessThan(0.02);
    expect(peak(rise, rise + 40)).toBeGreaterThan(0.49);
    expect(peak(0, samples.length)).toBeLessThanOrEqual(0.5 + 1e-6);
  });

  it('gera ruído com o SNR pedido (referência de 2500 Hz)', () => {
    const opts = { ...base, amplitude: 0.5, riseMs: 5 };
    const clean = synthesizeCw('TTTTT', opts).samples;
    const noisy = synthesizeCw('TTTTT', { ...opts, snrDb: 10, seed: 11 }).samples;
    let pn = 0;
    for (let i = 0; i < clean.length; i++) pn += ((noisy[i] ?? 0) - (clean[i] ?? 0)) ** 2;
    pn /= clean.length;
    const noiseIn2500 = pn * (2500 / (FS / 2));
    const snr = 10 * Math.log10(0.5 ** 2 / 2 / noiseIn2500);
    expect(snr).toBeGreaterThan(9.7);
    expect(snr).toBeLessThan(10.3);
  });

  it('aplica deriva linear de frequência', () => {
    const r = synthesizeCw('TTTTTTTTTT', { ...base, driftHz: 50 });
    expect(r.frequencyAt(0)).toBeCloseTo(700, 6);
    expect(r.frequencyAt(r.durationSec)).toBeCloseTo(750, 6);
    // Mede a frequência real no último traço por cruzamentos de zero.
    const segs = r.segments;
    let t = 0;
    let lastStart = 0;
    for (const s of segs) {
      if (s.on) lastStart = t;
      t += s.duration;
    }
    const i0 = Math.round((lastStart + 0.02) * FS);
    const i1 = Math.round((lastStart + 0.16) * FS);
    let crossings = 0;
    for (let i = i0 + 1; i < i1; i++) {
      if ((r.samples[i - 1] ?? 0) < 0 && (r.samples[i] ?? 0) >= 0) crossings++;
    }
    const f = crossings / ((i1 - i0) / FS);
    expect(f).toBeGreaterThan(740);
    expect(f).toBeLessThan(756);
  });

  it('inclui silêncio de entrada e saída', () => {
    const r = synthesizeCw('E', { ...base, leadInMs: 100, tailMs: 200 });
    expect(r.samples.length).toBe(Math.round((0.1 + 0.06 + 0.2) * FS));
  });
});
