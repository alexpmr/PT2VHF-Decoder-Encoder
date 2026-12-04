/**
 * Ruído sem sinal não pode virar texto (SIMULAÇÃO).
 *
 * Relato real (04/12/2026): "mesmo com ruído, ele mostra caracteres aleatórios". Confirmado no
 * mesmo dia em hardware real (alto-falante → microfone → app): 4 s de ruído de sala no conjunto
 * de microfones do notebook viraram "TWE E ESEI E T E". Antes da correção (commit f72dc3c), em
 * simulação a 48 kHz: estática 14 a 21 caracteres por minuto, ruído subindo e descendo 41,
 * microfone na sala com batidas 14, voz 69. Os testes antigos só usavam ruído branco constante.
 *
 * A correção só aceita como caractere o que for um TOM (fase estável entre blocos).
 */
import { describe, expect, it } from 'vitest';
import { NOISES } from '../bench/noise';
import { CwPipeline } from '../src/audio/pipeline';
import { CwDecoder } from '../src/dsp/cwDecoder';
import { synthesizeCw } from '../src/dsp/cwSynth';
import { tokenize } from '../src/dsp/morse';
import { characterErrorRate } from '../src/dsp/textMetrics';
import { QSO } from './helpers/sim';

const FS = 48000; // a taxa real do app
const SECONDS = 60;

function viaPipeline(x: Float32Array, fs = FS): string {
  const p = new CwPipeline({ sampleRate: fs, toneHz: 700 });
  const mon = new Float32Array(128);
  let text = '';
  for (let i = 0; i < x.length; i += 128) for (const ev of p.process(x.subarray(i, i + 128), mon)) if (ev.type === 'text') text += ev.text;
  return text + p.flush();
}

describe('ruído sem sinal não vira texto (simulação, 48 kHz)', () => {
  // Voz tem harmônicos que são tons de verdade: fica só no relatório (npm run bench), sem critério.
  for (const noise of NOISES.filter((n) => !n.name.startsWith('Voz'))) {
    it(`${noise.name}: no máximo 2 caracteres por minuto`, () => {
      let chars = 0;
      for (const seed of [1, 2]) chars += viaPipeline(noise.make(seed, FS, SECONDS)).replace(/\s/g, '').length;
      expect(chars / 2).toBeLessThanOrEqual(2);
    });
  }
});

describe('qualidade do tom', () => {
  const run = (x: Float32Array) => {
    const d = new CwDecoder({ sampleRate: FS, toneHz: 700 });
    for (let i = 0; i < x.length; i += 128) d.process(x.subarray(i, i + 128));
    d.flush();
    return d;
  };

  it('CW dá qualidade alta e nenhum caractere descartado; ruído variável é descartado', () => {
    const cw = run(synthesizeCw(QSO, { sampleRate: FS, frequencyHz: 700, wpm: 20, snrDb: 10, seed: 1 }).samples);
    expect(cw.toneQuality).toBeGreaterThan(0.85);
    expect(cw.rejectedCount).toBe(0);
    const swell = NOISES.find((n) => n.name.startsWith('SSB com ruído subindo'))!;
    const noise = run(swell.make(1, FS, 60));
    expect(noise.toneQuality).toBeLessThan(0.6);
    expect(noise.rejectedCount).toBeGreaterThan(10);
  });

  it('sintonia 40 Hz fora ainda é um tom', () => {
    for (const offset of [-40, 40]) {
      const d = new CwDecoder({ sampleRate: FS, toneHz: 700 + offset, afc: false });
      const x = synthesizeCw(QSO, { sampleRate: FS, frequencyHz: 700, wpm: 20, snrDb: 10, seed: 2 }).samples;
      for (let i = 0; i < x.length; i += 128) d.process(x.subarray(i, i + 128));
      expect(d.toneQuality, `${offset} Hz`).toBeGreaterThan(0.85);
    }
  });
});

describe('CW depois de ruído (simulação)', () => {
  const n = tokenize(QSO).length;
  for (const name of ['SSB com ruído subindo e descendo (AGC/QSB, ±10 dB)', 'SSB com estática (estouros de 20–300 ms)', 'Microfone na sala: ruído fraco e batidas']) {
    it(`20 s de "${name}" e depois um QSO: o ruído não vira texto nem estraga a velocidade`, () => {
      const noise = NOISES.find((c) => c.name === name)!;
      let errors = 0;
      for (const seed of [1, 2]) {
        const lead = noise.make(seed, FS, 20);
        const tail = noise.make(seed + 10, FS, 40);
        const cw = synthesizeCw(QSO, { sampleRate: FS, frequencyHz: 700, wpm: 20, amplitude: 0.5, jitter: 0.05, seed, leadInMs: 0, tailMs: 0 }).samples;
        const x = new Float32Array(lead.length + Math.max(cw.length, tail.length));
        x.set(lead);
        // o sinal entra por cima do mesmo tipo de ruído, 14 dB abaixo do nível usado sozinho
        for (let i = 0; i < x.length - lead.length; i++) x[lead.length + i] = (cw[i] ?? 0) + 0.2 * (tail[i] ?? 0);
        errors += Math.round(characterErrorRate(QSO, viaPipeline(x)) * n);
      }
      expect(errors / (2 * n)).toBeLessThanOrEqual(0.08);
    });
  }
});
