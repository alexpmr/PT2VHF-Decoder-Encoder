import { describe, expect, it } from 'vitest';
import { synthesizeCw } from '../src/dsp/cwSynth';
import { createNoiseReducer, listNoiseReducers } from '../src/dsp/nr/registry';
import { characterErrorRate } from '../src/dsp/textMetrics';
import { QSO, simulate } from './helpers/sim';

const FS = 8000;

function runNr(id: string, x: Float32Array): Float32Array {
  const nr = createNoiseReducer(id, { sampleRate: FS, centerHz: 700 });
  const y = new Float32Array(x.length);
  for (let i = 0; i < x.length; i += 128) {
    nr.process(x.subarray(i, i + 128), y.subarray(i, i + 128));
  }
  return y;
}

/** Contraste em dB: potência média com tecla abaixada / com tecla levantada. */
function keyContrastDb(y: Float32Array, segments: { on: boolean; duration: number }[], latency: number, leadIn: number): number {
  let on = 0, nOn = 0, off = 0, nOff = 0;
  let t = leadIn;
  for (const s of segments) {
    const i0 = Math.round((t + 0.01) * FS) + latency;
    const i1 = Math.round((t + s.duration - 0.01) * FS) + latency;
    for (let i = i0; i < i1 && i < y.length; i++) {
      const v = (y[i] ?? 0) ** 2;
      if (s.on) { on += v; nOn++; } else { off += v; nOff++; }
    }
    t += s.duration;
  }
  return 10 * Math.log10(on / nOn / (off / nOff));
}

describe('plugins de redução de ruído', () => {
  it('lista os plugins disponíveis', () => {
    const ids = listNoiseReducers().map((p) => p.id);
    expect(ids).toContain('none');
    expect(ids).toContain('bandpass-spectral');
  });

  it('o plugin "none" é passagem direta', () => {
    const sig = synthesizeCw('TEST', { sampleRate: FS, wpm: 20, frequencyHz: 700, snrDb: 5, seed: 1 });
    expect(runNr('none', sig.samples)).toEqual(sig.samples);
  });

  it('id desconhecido gera erro', () => {
    expect(() => createNoiseReducer('xyz', { sampleRate: FS, centerHz: 700 })).toThrow();
  });

  it('bandpass-spectral melhora o contraste marca/espaço em mais de 10 dB', () => {
    const lead = 0.5;
    const sig = synthesizeCw('PARIS PARIS PARIS', { sampleRate: FS, wpm: 20, frequencyHz: 700, snrDb: 0, seed: 2, leadInMs: lead * 1000 });
    const nr = createNoiseReducer('bandpass-spectral', { sampleRate: FS, centerHz: 700 });
    const y = runNr('bandpass-spectral', sig.samples);
    const before = keyContrastDb(sig.samples, sig.segments, 0, lead);
    const after = keyContrastDb(y, sig.segments, nr.latencySamples, lead);
    process.stdout.write(`\nNR contraste marca/espaço: antes ${before.toFixed(1)} dB, depois ${after.toFixed(1)} dB\n`);
    expect(after - before).toBeGreaterThan(10);
  });

  it('não piora a decodificação (QSO, 20 WPM, 10 dB, CER ≤ 2%)', () => {
    const nr = createNoiseReducer('bandpass-spectral', { sampleRate: FS, centerHz: 700 });
    const r = simulate(QSO, { wpm: 20, snrDb: 10, jitter: 0.05, seed: 3, driftHz: 50 }, {}, nr);
    expect(characterErrorRate(QSO, r.text)).toBeLessThanOrEqual(0.02);
  });
});
