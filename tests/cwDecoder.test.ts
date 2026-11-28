import { describe, expect, it } from 'vitest';
import { CwDecoder } from '../src/dsp/cwDecoder';
import { synthesizeCw } from '../src/dsp/cwSynth';
import { characterErrorRate } from '../src/dsp/textMetrics';
import { CQ, QSO, simulate } from './helpers/sim';

const norm = (s: string) => s.trim().replace(/\s+/g, ' ');

describe('CwDecoder — sinal limpo', () => {
  it('decodifica o CQ sem erros a 20 WPM', () => {
    const r = simulate(CQ, { wpm: 20 });
    expect(norm(r.text)).toBe(CQ);
  });

  it('decodifica o QSO com prosigns sem erros a 20 WPM', () => {
    const r = simulate(QSO, { wpm: 20 });
    expect(norm(r.text)).toBe(QSO);
  });

  it('decodifica números e pontuação', () => {
    const msg = '1234567890 . , ? / = 73';
    const r = simulate(msg, { wpm: 22 });
    expect(norm(r.text)).toBe('1234567890 . , ? / <BT> 73');
  });

  it('dá o mesmo resultado em blocos de 128 amostras ou de uma vez', () => {
    const sig = synthesizeCw(CQ, { sampleRate: 8000, wpm: 25, frequencyHz: 650, snrDb: 12, seed: 5 });
    const a = new CwDecoder({ sampleRate: 8000, toneHz: 650 });
    const textA = a.process(sig.samples) + a.flush();
    const r = simulate(CQ, { wpm: 25, frequencyHz: 650, snrDb: 12, seed: 5 });
    expect(textA).toBe(r.text);
  });

  it('funciona a 48 kHz', () => {
    const r = simulate(CQ, { wpm: 20, sampleRate: 48000, snrDb: 10, seed: 2 });
    expect(norm(r.text)).toBe(CQ);
  });
});

describe('CwDecoder — estimativa de WPM', () => {
  for (const wpm of [5, 12, 20, 30, 40, 50]) {
    it(`estima ${wpm} WPM com erro < 10% e decodifica`, () => {
      const r = simulate(CQ, { wpm, snrDb: 15, seed: wpm });
      expect(r.decoder.wpm).toBeGreaterThan(wpm * 0.9);
      expect(r.decoder.wpm).toBeLessThan(wpm * 1.1);
      expect(characterErrorRate(CQ, r.text)).toBeLessThanOrEqual(0.05);
    });
  }

  it('acompanha mudança de velocidade no meio da transmissão', () => {
    const a = simulate(`${CQ} ${CQ}`, { wpm: 15, snrDb: 15, seed: 1 });
    const sigFast = simulate(`${CQ} ${CQ}`, { wpm: 35, snrDb: 15, seed: 1 });
    expect(characterErrorRate(`${CQ} ${CQ}`, a.text)).toBeLessThanOrEqual(0.05);
    expect(characterErrorRate(`${CQ} ${CQ}`, sigFast.text)).toBeLessThanOrEqual(0.05);
    // mesma instância, duas velocidades em sequência
    const dec = new CwDecoder({ sampleRate: 8000, toneHz: 700 });
    const s1 = synthesizeCw(CQ, { sampleRate: 8000, wpm: 15, frequencyHz: 700, snrDb: 15, seed: 3 });
    const s2 = synthesizeCw(CQ, { sampleRate: 8000, wpm: 35, frequencyHz: 700, snrDb: 15, seed: 4 });
    const t1 = dec.process(s1.samples) + dec.flush();
    const t2 = dec.process(s2.samples) + dec.flush();
    expect(characterErrorRate(CQ, t1)).toBeLessThanOrEqual(0.05);
    expect(characterErrorRate(CQ, t2)).toBeLessThanOrEqual(0.1);
    expect(dec.wpm).toBeGreaterThan(30);
    // e no sentido contrário (rápido → lento)
    const s3 = synthesizeCw(CQ, { sampleRate: 8000, wpm: 15, frequencyHz: 700, snrDb: 15, seed: 5 });
    const t3 = dec.process(s3.samples) + dec.flush();
    expect(characterErrorRate(CQ, t3)).toBeLessThanOrEqual(0.1);
    expect(dec.wpm).toBeLessThan(17);
  });

  it('decodifica Farnsworth 18/5 (espaços muito longos)', () => {
    const r = simulate(QSO, { wpm: 18, farnsworthWpm: 5, snrDb: 12, seed: 3, jitter: 0.05 });
    expect(characterErrorRate(QSO, r.text)).toBeLessThanOrEqual(0.05);
    expect(r.decoder.effectiveWpm).toBeGreaterThan(4.5);
    expect(r.decoder.effectiveWpm).toBeLessThan(5.5);
  });

  it('decodifica Farnsworth 18/8 sem quebrar palavras e informa a velocidade efetiva', () => {
    const r = simulate(CQ, { wpm: 18, farnsworthWpm: 8, snrDb: 15, seed: 9 });
    expect(characterErrorRate(CQ, r.text)).toBeLessThanOrEqual(0.05);
    expect(r.decoder.wpm).toBeGreaterThan(16);
    expect(r.decoder.wpm).toBeLessThan(20);
    expect(r.decoder.effectiveWpm).toBeGreaterThan(6.5);
    expect(r.decoder.effectiveWpm).toBeLessThan(9.5);
  });
});

describe('CwDecoder — ruído e squelch', () => {
  for (const seed of [1, 2, 3, 4, 5]) {
    it(`não imprime lixo com 10 s de ruído puro (semente ${seed})`, () => {
      const fs = 8000;
      const sig = synthesizeCw('', { sampleRate: fs, wpm: 20, frequencyHz: 700, snrDb: 10, seed, leadInMs: 10000, tailMs: 0 });
      const dec = new CwDecoder({ sampleRate: fs, toneHz: 700 });
      const out = (dec.process(sig.samples) + dec.flush()).replace(/\s/g, '');
      expect(out.length).toBeLessThanOrEqual(2);
    });
  }
});

describe('CwDecoder — AFC', () => {
  it('puxa a sintonia quando o clique fica 30 Hz fora', () => {
    const r = simulate(CQ, { wpm: 20, frequencyHz: 730, snrDb: 10, seed: 3 }, { toneHz: 700 });
    expect(Math.abs(r.decoder.toneHz - 730)).toBeLessThan(3);
    expect(r.decoder.afcOffsetHz).toBeGreaterThan(27);
    expect(characterErrorRate(CQ, r.text)).toBeLessThanOrEqual(0.05);
  });

  for (const drift of [50, -50]) {
    it(`acompanha deriva de ${drift} Hz`, () => {
      const r = simulate(QSO, { wpm: 20, frequencyHz: 700, snrDb: 10, seed: 4, driftHz: drift });
      expect(Math.abs(r.decoder.toneHz - r.finalFrequencyHz)).toBeLessThan(5);
      expect(characterErrorRate(QSO, r.text)).toBeLessThanOrEqual(0.02);
    });
  }

  it('com AFC desligado não mexe na sintonia', () => {
    const r = simulate(CQ, { wpm: 20, frequencyHz: 720 }, { toneHz: 700, afc: false });
    expect(r.decoder.toneHz).toBe(700);
  });

  it('limita a sintonia à faixa útil de 300 a 1200 Hz', () => {
    const dec = new CwDecoder({ sampleRate: 8000, toneHz: 100 });
    expect(dec.toneHz).toBe(300);
    dec.setTone(5000);
    expect(dec.toneHz).toBe(1200);
  });
});
