/**
 * Ruído impulsivo (QRN, SIMULAÇÃO): estalos de estática, ruído elétrico e de PC.
 * Sem o noise blanker, cada estalo vira um "E".
 */
import { describe, expect, it } from 'vitest';
import { CwDecoder } from '../src/dsp/cwDecoder';
import { synthesizeCw } from '../src/dsp/cwSynth';
import { tokenize } from '../src/dsp/morse';
import { gaussian, mulberry32 } from '../src/dsp/random';
import { characterErrorRate } from '../src/dsp/textMetrics';
import { addRoomNoise } from './helpers/room';
import { QSO } from './helpers/sim';

/** Acrescenta estalos: rajadas de 0,5 a 3 ms, a cada ~120–500 ms, até 25 dB acima do ruído. */
function addQrn(x: Float32Array, fs: number, seed: number, level = 0.8): void {
  const rand = mulberry32(seed * 31337);
  const n = gaussian(mulberry32(seed * 7));
  let i = Math.round(fs * 0.1);
  while (i < x.length) {
    const len = Math.round(fs * (0.0005 + 0.0025 * rand()));
    for (let j = 0; j < len && i + j < x.length; j++) x[i + j] = (x[i + j] as number) + level * n();
    i += Math.round(fs * (0.12 + 0.38 * rand()));
  }
}

function decode(x: Float32Array, fs: number): string {
  const d = new CwDecoder({ sampleRate: fs, toneHz: 700 });
  let out = '';
  for (let i = 0; i < x.length; i += 128) out += d.process(x.subarray(i, i + 128));
  return out + d.flush();
}

describe('QRN: ruído impulsivo (simulação)', () => {
  for (const fs of [8000, 48000]) {
    it(`só ruído com estalos a ${fs} Hz: não inventa texto`, () => {
      for (const seed of [1, 2, 3]) {
        const n = gaussian(mulberry32(seed));
        const x = new Float32Array(fs * 20).map(() => 0.02 * n());
        addQrn(x, fs, seed);
        expect(decode(x, fs).trim().length, `semente ${seed}`).toBeLessThanOrEqual(2);
      }
    });

    it(`QSO a 20 WPM, 10 dB, com estalos a ${fs} Hz: CER ≤ 5%`, () => {
      let errors = 0;
      let total = 0;
      for (const seed of [1, 2, 3]) {
        const sig = synthesizeCw(QSO, { sampleRate: fs, frequencyHz: 700, wpm: 20, snrDb: 10, jitter: 0.05, seed });
        addQrn(sig.samples, fs, seed);
        const k = tokenize(QSO).length;
        errors += Math.round(characterErrorRate(QSO, decode(sig.samples, fs)) * k);
        total += k;
      }
      expect(errors / total).toBeLessThanOrEqual(0.05);
    });
  }

  it('ruído sem sinal no arranque não vira texto', () => {
    for (const seed of [1, 2, 3, 4, 5]) {
      const n = gaussian(mulberry32(seed + 50));
      const x = new Float32Array(48000 * 3).map(() => 0.05 * n());
      expect(decode(x, 48000).trim(), `semente ${seed}`).toBe('');
    }
  });
});

/**
 * Zumbido da rede captado pelo microfone (60 Hz e harmônicos): forma de onda em pulsos a cada
 * 16,7 ms. Não é estalo: o noise blanker não pode apagar o sinal (relato do PT2AW, 30/11/2026).
 */
describe('zumbido da rede no microfone (simulação)', () => {
  for (const [fs, amp] of [[48000, 0.01], [48000, 0.02], [8000, 0.01]] as const) {
    it(`QSO a 20 WPM, áudio limpo (LCWO), zumbido ${amp} a ${fs} Hz: CER ≤ 5%`, () => {
      let errors = 0;
      let total = 0;
      for (const seed of [1, 2]) {
        const x = synthesizeCw(QSO, { sampleRate: fs, frequencyHz: 700, wpm: 20, farnsworthWpm: 10, seed }).samples;
        addRoomNoise(x, 0.005, seed);
        for (let i = 0; i < x.length; i++) {
          let h = 0;
          for (const f of [120, 180, 240, 300, 360, 420, 480, 540, 600, 660, 780, 840]) h += Math.sin((2 * Math.PI * f * i) / fs + f);
          x[i] = (x[i] as number) + amp * h;
        }
        const k = tokenize(QSO).length;
        errors += Math.round(characterErrorRate(QSO, decode(x, fs)) * k);
        total += k;
      }
      expect(errors / total).toBeLessThanOrEqual(0.05);
    });
  }

  it('estalos esparsos continuam sendo apagados com zumbido fraco junto', () => {
    for (const seed of [1, 2, 3]) {
      const fs = 48000;
      const n = gaussian(mulberry32(seed));
      const x = new Float32Array(fs * 20).map(() => 0.02 * n());
      for (let i = 0; i < x.length; i++) x[i] = (x[i] as number) + 0.002 * Math.sin((2 * Math.PI * 120 * i) / fs);
      addQrn(x, fs, seed);
      expect(decode(x, fs).trim().length, `semente ${seed}`).toBeLessThanOrEqual(2);
    }
  });
});
