/**
 * AudioWorkletProcessor: roda o CwPipeline na thread de áudio.
 * Toda a lógica está em `pipeline.ts` (testada em Node); aqui só há a cola.
 */
import type { WorkletCommand } from './messages';
import { CwPipeline } from './pipeline';

class CwDecoderProcessor extends AudioWorkletProcessor {
  private readonly pipeline: CwPipeline;

  constructor(options?: AudioWorkletNodeOptions) {
    super(options);
    const toneHz = (options?.processorOptions as { toneHz?: number } | undefined)?.toneHz ?? 700;
    this.pipeline = new CwPipeline({ sampleRate, toneHz });
    this.port.onmessage = (e: MessageEvent<WorkletCommand>) => {
      try {
        this.pipeline.command(e.data);
      } catch (err) {
        this.port.postMessage({ type: 'error', message: String(err) });
      }
    };
  }

  override process(inputs: Float32Array[][], outputs: Float32Array[][]): boolean {
    const input = inputs[0]?.[0];
    const out = outputs[0]?.[0];
    if (!input || !out) return true;
    for (const ev of this.pipeline.process(input, out)) {
      if (ev.type === 'spectrum') this.port.postMessage(ev, [ev.db.buffer]);
      else this.port.postMessage(ev);
    }
    // Saída estéreo/multicanal: copia o monitor para os demais canais.
    for (let c = 1; c < (outputs[0]?.length ?? 0); c++) outputs[0]?.[c]?.set(out);
    return true;
  }
}

registerProcessor('cw-decoder', CwDecoderProcessor);
