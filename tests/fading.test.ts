/**
 * Desvanecimento (SIMULAÇÃO): QSB lento e flutter rápido (propagação auroral/polar).
 * Antes da correção (commit ad33109): flutter moderado 31%, QSB 20 dB/3 s com 25 dB no pico 46%.
 * O QSB de 20 dB com só 15 dB no pico fica fora daqui: o fundo cai a -5 dB, abaixo do limite do
 * decoder mesmo em sinal constante; é acompanhado só no relatório (npm run bench).
 */
import { describe, expect, it } from 'vitest';
import { SCENARIOS, referenceOf } from '../bench/scenarios';
import { CwPipeline } from '../src/audio/pipeline';
import { synthesizeCw } from '../src/dsp/cwSynth';
import { tokenize } from '../src/dsp/morse';
import { characterErrorRate } from '../src/dsp/textMetrics';
import { QSO } from './helpers/sim';

const FS = 16000;

function cerOf(name: string, seeds = [1, 2, 3]): number {
  const sc = SCENARIOS.find((s) => s.name === name);
  if (!sc) throw new Error(`cenário não encontrado: ${name}`);
  let errors = 0;
  let total = 0;
  for (const seed of seeds) {
    const p = new CwPipeline({ sampleRate: FS, toneHz: sc.appHz ?? 700 });
    const x = sc.make(seed, FS);
    const mon = new Float32Array(128);
    let text = '';
    for (let i = 0; i < x.length; i += 128) for (const ev of p.process(x.subarray(i, i + 128), mon)) if (ev.type === 'text') text += ev.text;
    const ref = referenceOf(sc, seed);
    const n = tokenize(ref).length;
    errors += Math.round(characterErrorRate(ref, text + p.flush()) * n);
    total += n;
  }
  return errors / total;
}

describe('desvanecimento (simulação)', () => {
  for (const [name, max] of [
    ['QSB 10 dB a cada 3 s, 20 WPM, 15 dB no pico', 0.02],
    ['QSB 20 dB a cada 8 s, 20 WPM, 25 dB no pico', 0.02],
    ['QSB 20 dB a cada 3 s, 20 WPM, 25 dB no pico', 0.08],
    ['Flutter moderado (~7 dB a 12 e 17 Hz), 20 WPM, 15 dB', 0.05],
  ] as const) {
    it(`${name}: CER ≤ ${max * 100}%`, () => {
      expect(cerOf(name)).toBeLessThanOrEqual(max);
    });
  }
});

describe('squelch depois do fim da transmissão', () => {
  for (const snrDb of [10, 3]) {
    it(`QSO a ${snrDb} dB seguido de 15 s só de ruído: nada inventado depois do fim`, () => {
      for (const seed of [1, 2, 3]) {
        const x = synthesizeCw(QSO, { sampleRate: FS, frequencyHz: 700, wpm: 20, snrDb, jitter: 0.05, seed, tailMs: 15000 }).samples;
        const p = new CwPipeline({ sampleRate: FS, toneHz: 700 });
        const mon = new Float32Array(128);
        let text = '';
        for (let i = 0; i < x.length; i += 128) for (const ev of p.process(x.subarray(i, i + 128), mon)) if (ev.type === 'text') text += ev.text;
        text = (text + p.flush()).trim();
        // o QSO termina em <KN>: o que vier depois foi inventado a partir do ruído
        const after = text.slice(text.lastIndexOf('<KN>') + 4).trim();
        expect(text.lastIndexOf('<KN>'), `semente ${seed}: ${text}`).toBeGreaterThan(0);
        expect(after.length, `semente ${seed}: "${after}"`).toBeLessThanOrEqual(1);
      }
    });
  }
});
