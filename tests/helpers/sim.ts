import { CwDecoder, type CwDecoderOptions } from '../../src/dsp/cwDecoder';
import { synthesizeCw, type CwSynthOptions } from '../../src/dsp/cwSynth';
import type { NoiseReducer } from '../../src/dsp/nr/NoiseReducer';

export const CQ = 'CQ CQ DE PT2VHF PT2VHF K';
export const QSO =
  'PY9ZZZ DE PT2VHF GM OM TNX FER CALL UR RST 599 599 NAME ALEX QTH BRASILIA <BT> HW? <AR> PY9ZZZ DE PT2VHF <KN>';

export interface SimResult {
  text: string;
  decoder: CwDecoder;
  durationSec: number;
  finalFrequencyHz: number;
}

/** Gera o sinal sintético e passa pelo decoder em blocos de 128 amostras (como o AudioWorklet). */
export function simulate(
  text: string,
  synth: Partial<CwSynthOptions> & { wpm: number },
  decoderOpts: Partial<CwDecoderOptions> = {},
  nr?: NoiseReducer,
): SimResult {
  const sampleRate = synth.sampleRate ?? 8000;
  const frequencyHz = synth.frequencyHz ?? 700;
  const sig = synthesizeCw(text, { sampleRate, frequencyHz, ...synth });
  const dec = new CwDecoder({ sampleRate, toneHz: frequencyHz, ...decoderOpts });
  let out = '';
  const block = 128;
  const nrOut = new Float32Array(block);
  for (let i = 0; i < sig.samples.length; i += block) {
    let chunk = sig.samples.subarray(i, Math.min(i + block, sig.samples.length));
    if (nr) {
      nr.setCenterFrequency(dec.toneHz);
      const o = nrOut.subarray(0, chunk.length);
      nr.process(chunk, o);
      chunk = o;
    }
    out += dec.process(chunk);
  }
  out += dec.flush();
  return {
    text: out,
    decoder: dec,
    durationSec: sig.durationSec,
    finalFrequencyHz: sig.frequencyAt(sig.durationSec),
  };
}
