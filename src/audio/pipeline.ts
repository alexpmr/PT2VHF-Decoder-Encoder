/**
 * Lógica do AudioWorklet, separada para ser testável em Node:
 * entrada → [NR] → decoder CW, e entrada → analisador de espectro (waterfall).
 */
import { AutoTuner } from '../dsp/autoTune';
import { CwDecoder, USEFUL_MAX_HZ, USEFUL_MIN_HZ } from '../dsp/cwDecoder';
import type { NoiseReducer } from '../dsp/nr/NoiseReducer';
import { createNoiseReducer } from '../dsp/nr/registry';
import { SpectrumAnalyzer } from '../dsp/spectrum';
import type { WorkletCommand, WorkletEvent } from './messages';

export interface PipelineOptions {
  sampleRate: number;
  toneHz: number;
  /** maior frequência enviada ao waterfall */
  maxHz?: number;
}

export class CwPipeline {
  private readonly fs: number;
  private readonly decoder: CwDecoder;
  private readonly spectrum: SpectrumAnalyzer;
  private readonly autoTune = new AutoTuner({ minHz: USEFUL_MIN_HZ, maxHz: USEFUL_MAX_HZ });
  private nr: NoiseReducer;
  private nrId = 'none';
  private readonly statusEvery: number;
  private sinceStatus = 0;
  private work = new Float32Array(128);

  constructor(opts: PipelineOptions) {
    this.fs = opts.sampleRate;
    this.decoder = new CwDecoder({ sampleRate: opts.sampleRate, toneHz: opts.toneHz });
    this.spectrum = new SpectrumAnalyzer({ sampleRate: opts.sampleRate, maxHz: opts.maxHz ?? 1500 });
    this.nr = createNoiseReducer('none', { sampleRate: this.fs, centerHz: opts.toneHz });
    this.statusEvery = Math.round(this.fs / 10);
  }

  command(cmd: WorkletCommand): void {
    switch (cmd.type) {
      case 'tune':
        this.decoder.setTone(cmd.hz);
        this.autoTune.userTuned();
        break;
      case 'autotune':
        this.autoTune.enabled = cmd.enabled;
        break;
      case 'afc':
        this.decoder.afcEnabled = cmd.enabled;
        break;
      case 'nr':
        this.nr = createNoiseReducer(cmd.id, { sampleRate: this.fs, centerHz: this.decoder.toneHz });
        this.nrId = cmd.id;
        break;
      case 'reset':
        this.decoder.reset();
        this.nr.reset();
        this.spectrum.reset();
        this.autoTune.reset();
        break;
    }
  }

  /** Fim do fluxo (testes): fecha o caractere pendente. */
  flush(): string {
    return this.decoder.flush();
  }

  /** Processa um bloco. `monitor` recebe o áudio após a NR (para ouvir). */
  process(input: Float32Array, monitor: Float32Array): WorkletEvent[] {
    const events: WorkletEvent[] = [];
    const frameSec = this.spectrum.hopSize / this.fs;
    for (const db of this.spectrum.push(input)) {
      // Sintonia automática antes de transferir o quadro (o buffer é enviado ao waterfall).
      // Compara com a sintonia do operador (a mostrada na tela), não com a correção do AFC:
      // se o AFC já puxou o decoder para o sinal, a sintonia acompanha.
      const hz = this.autoTune.push(db, this.spectrum.binHz, frameSec, this.decoder.tunedHz);
      if (hz !== null) this.decoder.setTone(hz);
      events.push({ type: 'spectrum', db, binHz: this.spectrum.binHz });
    }

    if (this.work.length < input.length) this.work = new Float32Array(input.length);
    const filtered = this.work.subarray(0, input.length);
    this.nr.setCenterFrequency(this.decoder.toneHz);
    this.nr.process(input, filtered);
    monitor.set(filtered.subarray(0, monitor.length));

    const text = this.decoder.process(filtered);
    if (text) events.push({ type: 'text', text });

    this.sinceStatus += input.length;
    if (this.sinceStatus >= this.statusEvery) {
      this.sinceStatus -= this.statusEvery;
      const d = this.decoder;
      events.push({
        type: 'status',
        toneHz: d.toneHz,
        tunedHz: d.tunedHz,
        afcOffsetHz: d.afcOffsetHz,
        afc: d.afcEnabled,
        autoTune: this.autoTune.enabled,
        nr: this.nrId,
        wpm: d.wpm,
        effectiveWpm: d.effectiveWpm,
        snrDb: d.snrDb,
        signal: d.signalPresent,
        keyDown: d.keyDown,
      });
    }
    return events;
  }
}
