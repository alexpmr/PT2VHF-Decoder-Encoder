/**
 * Microfone captando o alto-falante do rádio (SIMULAÇÃO): tom fora da
 * frequência padrão, ruído ambiente e eco da sala; e keyer com "peso".
 */
import { describe, expect, it } from 'vitest';
import { CwPipeline } from '../src/audio/pipeline';
import { CwDecoder } from '../src/dsp/cwDecoder';
import { synthesizeCw, textToSegments } from '../src/dsp/cwSynth';
import { tokenize } from '../src/dsp/morse';
import { gaussian, mulberry32 } from '../src/dsp/random';
import { characterErrorRate } from '../src/dsp/textMetrics';
import { addReverb, addRoomNoise } from './helpers/room';
import { QSO } from './helpers/sim';

const n = tokenize(QSO).length;

function viaPipeline(x: Float32Array, fs: number): string {
  const p = new CwPipeline({ sampleRate: fs, toneHz: 700 });
  const mon = new Float32Array(128);
  let text = '';
  for (let i = 0; i < x.length; i += 128) for (const ev of p.process(x.subarray(i, i + 128), mon)) if (ev.type === 'text') text += ev.text;
  return text + p.flush();
}

describe('microfone na sala (simulação)', () => {
  const FS = 16000;
  for (const [rt60, wet, wpm] of [[0, 0, 20], [0.3, 0.3, 20], [0.5, 0.4, 20], [0.5, 0.4, 25], [0.5, 0.4, 15]] as const) {
    it(`tom em 650 Hz (app em 700), ruído de sala, eco RT60 ${rt60} s, ${wpm} WPM: CER ≤ 5%`, () => {
      let errors = 0;
      for (const seed of [1, 2]) {
        let x = synthesizeCw(QSO, { sampleRate: FS, frequencyHz: 650, wpm, snrDb: 15, jitter: 0.08, seed }).samples;
        if (rt60) x = addReverb(x, FS, rt60, wet);
        addRoomNoise(x, 0.02, seed);
        errors += Math.round(characterErrorRate(QSO, viaPipeline(x, FS)) * n);
      }
      expect(errors / (2 * n)).toBeLessThanOrEqual(0.05);
    });
  }
});

describe('keyer com peso (simulação)', () => {
  const fs = 8000;
  for (const [wpm, weightMs] of [[20, -15], [20, 25], [30, 15]] as const) {
    it(`${wpm} WPM, marcas ${weightMs > 0 ? '+' : ''}${weightMs} ms e espaços ${weightMs > 0 ? '−' : '+'}${Math.abs(weightMs)} ms: CER ≤ 8%`, () => {
      let errors = 0;
      for (const seed of [1, 2, 3]) {
        let t = 0.5;
        const on: [number, number][] = [];
        for (const s of textToSegments(QSO, { wpm, jitter: 0.05, seed })) {
          if (s.on) on.push([t, t + s.duration + weightMs / 1000]);
          t += s.duration;
        }
        const len = Math.round((t + 1) * fs);
        const x = new Float32Array(len);
        for (const [a, b] of on) {
          for (let i = Math.round(a * fs); i < Math.round(b * fs); i++) {
            const ramp = Math.min(1, (i - a * fs) / 40, (b * fs - i) / 40);
            x[i] = 0.5 * ramp * Math.sin((2 * Math.PI * 700 * i) / fs);
          }
        }
        const g = gaussian(mulberry32(seed));
        const sigma = Math.sqrt(((0.125 / 10) * (fs / 2)) / 2500);
        for (let i = 0; i < len; i++) x[i] = (x[i] as number) + sigma * g();
        const d = new CwDecoder({ sampleRate: fs, toneHz: 700 });
        let out = '';
        for (let i = 0; i < len; i += 128) out += d.process(x.subarray(i, i + 128));
        errors += Math.round(characterErrorRate(QSO, out + d.flush()) * n);
      }
      expect(errors / (3 * n)).toBeLessThanOrEqual(0.08);
    });
  }
});
