/**
 * Seletividade (SIMULAÇÃO): QSO de referência a 20 WPM com 10 dB de SNR e uma
 * estação vizinha a 26 WPM, 10 dB mais forte, deslocada de 150, 300 ou 500 Hz.
 * O decoder roda SEM redução de ruído (padrão da interface).
 */
import { describe, expect, it } from 'vitest';
import { CwDecoder } from '../src/dsp/cwDecoder';
import { synthesizeCw } from '../src/dsp/cwSynth';
import { tokenize } from '../src/dsp/morse';
import { characterErrorRate } from '../src/dsp/textMetrics';
import { QSO, simulate } from './helpers/sim';

const FS = 8000;
const TONE = 700;
const QRM_TEXT = 'TEST DE PY1ABC PY1ABC TEST DE PY1ABC 5NN 5NN TU '.repeat(3);

function decodeWithQrm(offsetHz: number, seed: number): string {
  const ref = synthesizeCw(QSO, { sampleRate: FS, frequencyHz: TONE, wpm: 20, snrDb: 10, jitter: 0.05, seed });
  const qrm = synthesizeCw(QRM_TEXT, { sampleRate: FS, frequencyHz: TONE + offsetHz, wpm: 26, amplitude: 0.5 * Math.sqrt(10), leadInMs: 120 * seed, seed: seed + 100 });
  const mix = new Float32Array(ref.samples.length);
  for (let i = 0; i < mix.length; i++) mix[i] = (ref.samples[i] as number) + ((qrm.samples[i] as number | undefined) ?? 0);
  const dec = new CwDecoder({ sampleRate: FS, toneHz: TONE });
  let out = '';
  for (let i = 0; i < mix.length; i += 128) out += dec.process(mix.subarray(i, i + 128));
  return out + dec.flush();
}

describe('seletividade com QRM (simulação)', () => {
  for (const offset of [150, -150, 300, -300, 500]) {
    it(`estação vizinha +10 dB a ${offset > 0 ? '+' : ''}${offset} Hz: CER ≤ 5%`, () => {
      let errors = 0;
      let total = 0;
      for (const seed of [1, 2, 3, 4, 5]) {
        const n = tokenize(QSO).length;
        errors += Math.round(characterErrorRate(QSO, decodeWithQrm(offset, seed)) * n);
        total += n;
      }
      expect(errors / total).toBeLessThanOrEqual(0.05);
    });
  }
});

describe('sintonia imprecisa (simulação)', () => {
  // O waterfall já ajusta o clique ao pico do espectro (±40 Hz); este é o erro que sobra quando o ajuste não atua.
  for (const errHz of [25, -25, 40, -40]) {
    it(`clique ${errHz > 0 ? '+' : ''}${errHz} Hz fora do tom: AFC trava e CER ≤ 2%`, () => {
      let errors = 0;
      let total = 0;
      for (const seed of [1, 2, 3]) {
        const r = simulate(QSO, { wpm: 20, snrDb: 10, jitter: 0.05, seed }, { toneHz: TONE + errHz });
        const n = tokenize(QSO).length;
        errors += Math.round(characterErrorRate(QSO, r.text) * n);
        total += n;
        expect(Math.abs(r.decoder.toneHz - TONE)).toBeLessThan(10);
      }
      expect(errors / total).toBeLessThanOrEqual(0.02);
    });
  }
});
