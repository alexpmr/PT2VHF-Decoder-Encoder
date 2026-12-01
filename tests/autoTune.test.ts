/**
 * Sintonia automática (SIMULAÇÃO): o tom do rádio quase nunca está na
 * frequência padrão. A pipeline deve achar o sinal sozinha no espectro.
 */
import { describe, expect, it } from 'vitest';
import { CwPipeline } from '../src/audio/pipeline';
import { synthesizeCw } from '../src/dsp/cwSynth';
import { tokenize } from '../src/dsp/morse';
import { characterErrorRate } from '../src/dsp/textMetrics';
import { addRoomNoise } from './helpers/room';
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

/**
 * Relato real (PT2AW, 30/11/2026): lição do LCWO tocada no alto-falante e captada pelo microfone
 * "decodifica bem, mas teima em sair da sintonia do sinal". Lição Koch com Farnsworth (espaços
 * longos), silêncio entre lições e zumbido da rede (harmônicos de 60 Hz) captado pelo microfone.
 */
describe('sintonia automática: lição tipo LCWO pelo microfone', () => {
  const LESSON = 'KMRSU AEOTK MSRUA TEOKM RSUAE OTKMR SUAEO TKMRS UAEOT KMRSU';
  const LEAD = 1.5;

  function lessons(farnsworthWpm: number, humAmp: number) {
    const a = synthesizeCw(LESSON, { sampleRate: FS, frequencyHz: 600, wpm: 20, farnsworthWpm, seed: 1, leadInMs: LEAD * 1000, tailMs: 8000 }).samples;
    const b = synthesizeCw(LESSON, { sampleRate: FS, frequencyHz: 600, wpm: 20, farnsworthWpm, seed: 2, leadInMs: 0, tailMs: 2000 }).samples;
    const x = new Float32Array(a.length + b.length);
    x.set(a);
    x.set(b, a.length);
    addRoomNoise(x, 0.005, 1); // ruído de sala fraco
    for (let i = 0; i < x.length; i++) {
      // zumbido da rede (60 Hz e harmônicos), constante
      let h = 0;
      for (const f of [120, 180, 240, 300, 360, 420, 480, 540, 660, 720, 780]) h += Math.sin((2 * Math.PI * f * i) / FS + f);
      x[i] = (x[i] as number) + humAmp * h;
    }
    return x;
  }

  /** Sintonia (a do operador, mostrada na interface) a cada 0,1 s. */
  function tuned(x: Float32Array, appHz: number) {
    const p = new CwPipeline({ sampleRate: FS, toneHz: appHz });
    const mon = new Float32Array(128);
    let text = '';
    const traj: { t: number; hz: number }[] = [];
    for (let i = 0; i < x.length; i += 128) {
      for (const ev of p.process(x.subarray(i, i + 128), mon)) {
        if (ev.type === 'text') text += ev.text;
        if (ev.type === 'status') traj.push({ t: i / FS, hz: ev.tunedHz });
      }
    }
    return { text: text + p.flush(), traj };
  }

  for (const farnsworth of [5, 10]) {
    for (const humAmp of [0, 0.003, 0.01]) {
      for (const appHz of [600, 700]) {
        it(`Farnsworth 20/${farnsworth}, zumbido ${humAmp}, app em ${appHz} Hz: acha o sinal e não sai dele`, () => {
          const r = tuned(lessons(farnsworth, humAmp), appHz);
          // acha o sinal em até 5 s depois que ele começa e fica nele até o fim (incluindo 8 s de silêncio)
          const late = r.traj.filter((p) => p.t >= LEAD + 5);
          const off = late.filter((p) => Math.abs(p.hz - 600) >= 10);
          expect(off.length, `fora do sinal: ${off.slice(0, 3).map((p) => `${p.t.toFixed(1)}s ${p.hz.toFixed(0)} Hz`).join(', ')}`).toBe(0);
          // e, no zumbido, nunca sai para um harmônico da rede
          expect(r.traj.some((p) => Math.abs(p.hz - 540) < 5 || Math.abs(p.hz - 660) < 5)).toBe(false);
          expect(cer(`${LESSON} ${LESSON}`, r.text)).toBeLessThanOrEqual(0.05);
        });
      }
    }
  }

  it('zumbido sozinho (sem CW) nunca vira sintonia', () => {
    const x = new Float32Array(FS * 15);
    for (let i = 0; i < x.length; i++) {
      let h = 0;
      for (const f of [120, 180, 240, 300, 360, 420, 480, 540, 660, 720, 780]) h += Math.sin((2 * Math.PI * f * i) / FS + f);
      x[i] = 0.01 * h;
    }
    expect(tuned(x, 600).traj.every((p) => p.hz === 600)).toBe(true);
  });
});
