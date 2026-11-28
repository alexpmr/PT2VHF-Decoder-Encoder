/**
 * Sintonia automática (SIMULAÇÃO): o tom do rádio quase nunca está na
 * frequência padrão. A pipeline deve achar o sinal sozinha no espectro.
 */
import { describe, expect, it } from 'vitest';
import { CwPipeline } from '../src/audio/pipeline';
import { synthesizeCw } from '../src/dsp/cwSynth';
import { tokenize } from '../src/dsp/morse';
import { characterErrorRate } from '../src/dsp/textMetrics';
import { QSO } from './helpers/sim';

const FS = 48000;

function run(samples: Float32Array, tunedHz: number, autoTune = true) {
  const p = new CwPipeline({ sampleRate: FS, toneHz: tunedHz });
  if (!autoTune) p.command({ type: 'autotune', enabled: false });
  const mon = new Float32Array(128);
  let text = '';
  let tone = tunedHz;
  for (let i = 0; i < samples.length; i += 128) {
    for (const ev of p.process(samples.subarray(i, i + 128), mon)) {
      if (ev.type === 'text') text += ev.text;
      if (ev.type === 'status') tone = ev.toneHz;
    }
  }
  return { text: text + p.flush(), tone };
}

const cer = (ref: string, hyp: string) => characterErrorRate(ref, hyp);

describe('sintonia automática', () => {
  for (const [toneHz, tunedHz] of [[600, 700], [1000, 700], [450, 800]] as const) {
    it(`acha o tom em ${toneHz} Hz com a sintonia em ${tunedHz} Hz`, () => {
      let errors = 0;
      let total = 0;
      for (const seed of [1, 2]) {
        const sig = synthesizeCw(QSO, { sampleRate: FS, frequencyHz: toneHz, wpm: 20, snrDb: 10, jitter: 0.05, seed });
        const r = run(sig.samples, tunedHz);
        expect(Math.abs(r.tone - toneHz), `tom final ${r.tone}`).toBeLessThan(10);
        const n = tokenize(QSO).length;
        errors += Math.round(cer(QSO, r.text) * n);
        total += n;
      }
      expect(errors / total).toBeLessThanOrEqual(0.03);
    });
  }

  it('desligada, fica onde o operador sintonizou', () => {
    const sig = synthesizeCw(QSO, { sampleRate: FS, frequencyHz: 1000, wpm: 20, snrDb: 10, seed: 1 });
    expect(run(sig.samples, 700, false).tone).toBeCloseTo(700, 0);
  });

  it('não abandona a estação sintonizada por causa de outra mais forte', () => {
    const weak = synthesizeCw(QSO, { sampleRate: FS, frequencyHz: 700, wpm: 20, snrDb: 10, seed: 3 });
    const strong = synthesizeCw('TEST DE PY1ABC 5NN TU '.repeat(4), { sampleRate: FS, frequencyHz: 950, wpm: 26, amplitude: 1.5, seed: 4 });
    const mix = new Float32Array(weak.samples.length);
    for (let i = 0; i < mix.length; i++) mix[i] = (weak.samples[i] as number) + ((strong.samples[i] as number | undefined) ?? 0);
    const r = run(mix, 700);
    expect(Math.abs(r.tone - 700)).toBeLessThan(10);
    expect(cer(QSO, r.text)).toBeLessThanOrEqual(0.05);
  });
});
