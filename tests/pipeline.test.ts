import { describe, expect, it } from 'vitest';
import { CwPipeline } from '../src/audio/pipeline';
import type { WorkletEvent } from '../src/audio/messages';
import { synthesizeCw } from '../src/dsp/cwSynth';
import { CQ } from './helpers/sim';

function run(p: CwPipeline, x: Float32Array): WorkletEvent[] {
  const events: WorkletEvent[] = [];
  const out = new Float32Array(128);
  for (let i = 0; i + 128 <= x.length; i += 128) {
    events.push(...p.process(x.subarray(i, i + 128), out));
  }
  return events;
}

describe('CwPipeline (lógica do AudioWorklet)', () => {
  const fs = 8000;
  const sig = synthesizeCw(CQ, { sampleRate: fs, wpm: 20, frequencyHz: 700, snrDb: 10, seed: 1 });

  it('emite texto, status (~10/s) e espectro (~20/s)', () => {
    const p = new CwPipeline({ sampleRate: fs, toneHz: 700 });
    const ev = run(p, sig.samples);
    const text = ev.flatMap((e) => (e.type === 'text' ? [e.text] : [])).join('');
    expect(text.trim()).toBe(CQ);
    const secs = sig.samples.length / fs;
    const status = ev.filter((e) => e.type === 'status').length;
    const spectra = ev.filter((e) => e.type === 'spectrum').length;
    expect(status).toBeGreaterThan(secs * 8);
    expect(status).toBeLessThan(secs * 12);
    expect(spectra).toBeGreaterThan(secs * 15);
    expect(spectra).toBeLessThan(secs * 25);
  });

  it('aceita comandos: sintonia, AFC, NR e reset', () => {
    const p = new CwPipeline({ sampleRate: fs, toneHz: 700 });
    p.command({ type: 'tune', hz: 650 });
    p.command({ type: 'afc', enabled: false });
    p.command({ type: 'nr', id: 'bandpass-spectral' });
    const ev = run(p, sig.samples.subarray(0, fs));
    const st = ev.filter((e) => e.type === 'status').at(-1);
    expect(st).toMatchObject({ type: 'status', tunedHz: 650, toneHz: 650, nr: 'bandpass-spectral', afc: false });
    p.command({ type: 'reset' });
    expect(() => p.command({ type: 'nr', id: 'nao-existe' })).toThrow();
  });

  it('a saída de monitor tem o mesmo tamanho e passa o áudio (NR desligada)', () => {
    const p = new CwPipeline({ sampleRate: fs, toneHz: 700 });
    const out = new Float32Array(128);
    const block = sig.samples.subarray(4000, 4128);
    p.process(block, out);
    expect(out).toEqual(block);
  });
});
