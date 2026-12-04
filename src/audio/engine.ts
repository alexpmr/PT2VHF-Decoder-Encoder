/**
 * Motor de áudio da thread principal: AudioContext, entrada (microfone/placa
 * de som ou arquivo WAV), AudioWorklet do decoder e sidetone do Sender.
 */
import workletUrl from './cwWorklet.ts?worker&url';
import type { WorkletCommand, WorkletEvent } from './messages';
import { synthesizeCw } from '../dsp/cwSynth';

export type InputKind = 'mic' | 'file';

export interface SidetoneOptions {
  text: string;
  wpm: number;
  farnsworthWpm?: number;
  frequencyHz: number;
}

export class AudioEngine {
  private ctx: AudioContext | null = null;
  private node: AudioWorkletNode | null = null;
  private monitorGain: GainNode | null = null;
  private source: AudioNode | null = null;
  private stream: MediaStream | null = null;
  private sidetone: AudioBufferSourceNode | null = null;
  private pending: WorkletCommand[] = [];
  onEvent: (e: WorkletEvent) => void = () => {};
  onEnded: () => void = () => {};

  get sampleRate(): number | null {
    return this.ctx?.sampleRate ?? null;
  }

  get running(): boolean {
    return this.source !== null;
  }

  /** Lista as entradas de áudio. Os nomes só aparecem depois da permissão. */
  static async listInputs(): Promise<MediaDeviceInfo[]> {
    if (!navigator.mediaDevices?.enumerateDevices) return [];
    const all = await navigator.mediaDevices.enumerateDevices();
    return all.filter((d) => d.kind === 'audioinput');
  }

  private async ensureGraph(toneHz: number): Promise<AudioContext> {
    if (!this.ctx) {
      this.ctx = new AudioContext({ latencyHint: 'interactive' });
      await this.ctx.audioWorklet.addModule(workletUrl);
    }
    if (!this.node) {
      this.node = new AudioWorkletNode(this.ctx, 'cw-decoder', {
        numberOfInputs: 1,
        numberOfOutputs: 1,
        outputChannelCount: [1],
        channelCount: 1,
        channelCountMode: 'explicit',
        processorOptions: { toneHz },
      });
      this.node.port.onmessage = (e: MessageEvent<WorkletEvent>) => this.onEvent(e.data);
      this.monitorGain = this.ctx.createGain();
      this.monitorGain.gain.value = 0;
      this.node.connect(this.monitorGain).connect(this.ctx.destination);
      for (const c of this.pending) this.node.port.postMessage(c);
      this.pending = [];
    }
    if (this.ctx.state === 'suspended') await this.ctx.resume();
    return this.ctx;
  }

  send(cmd: WorkletCommand): void {
    if (this.node) this.node.port.postMessage(cmd);
    else this.pending.push(cmd);
  }

  setMonitor(on: boolean, volume = 0.8): void {
    if (this.monitorGain) this.monitorGain.gain.value = on ? volume : 0;
  }

  /**
   * Entrada ao vivo. Desliga cancelamento de eco, supressão de ruído e AGC do navegador.
   * Devolve os filtros de voz que continuaram ligados (o navegador ou o driver pode ignorar o pedido).
   */
  async startMic(deviceId: string | undefined, toneHz: number): Promise<string[]> {
    this.stopInput();
    const ctx = await this.ensureGraph(toneHz);
    this.stream = await navigator.mediaDevices.getUserMedia({
      audio: {
        deviceId: deviceId ? { exact: deviceId } : undefined,
        echoCancellation: false,
        noiseSuppression: false,
        autoGainControl: false,
        channelCount: 1,
      },
    });
    const src = ctx.createMediaStreamSource(this.stream);
    src.connect(this.node!);
    this.source = src;
    const st = this.stream.getAudioTracks()[0]?.getSettings() ?? {};
    const names: [keyof MediaTrackSettings, string][] = [
      ['echoCancellation', 'cancelamento de eco'],
      ['noiseSuppression', 'supressão de ruído'],
      ['autoGainControl', 'controle automático de ganho'],
    ];
    return names.filter(([k]) => st[k] === true).map(([, label]) => label);
  }

  /** Toca um arquivo de áudio (WAV etc.) pela mesma cadeia, em tempo real. */
  async startFile(file: File, toneHz: number): Promise<number> {
    this.stopInput();
    const ctx = await this.ensureGraph(toneHz);
    const buf = await ctx.decodeAudioData(await file.arrayBuffer());
    const src = ctx.createBufferSource();
    src.buffer = buf;
    src.connect(this.node!);
    src.onended = () => {
      if (this.source === src) {
        this.source = null;
        this.onEnded();
      }
    };
    src.start();
    this.source = src;
    return buf.duration;
  }

  stopInput(): void {
    if (this.source instanceof AudioBufferSourceNode) {
      this.source.onended = null;
      try {
        this.source.stop();
      } catch {
        /* já parado */
      }
    }
    this.source?.disconnect();
    this.source = null;
    this.stream?.getTracks().forEach((t) => t.stop());
    this.stream = null;
  }

  /** Sidetone local de pré-visualização. NÃO transmite. */
  async playSidetone(opts: SidetoneOptions): Promise<number> {
    this.stopSidetone();
    if (!this.ctx) this.ctx = new AudioContext({ latencyHint: 'interactive' });
    if (this.ctx.state === 'suspended') await this.ctx.resume();
    const ctx = this.ctx;
    const sig = synthesizeCw(opts.text, {
      sampleRate: ctx.sampleRate,
      wpm: opts.wpm,
      farnsworthWpm: opts.farnsworthWpm,
      frequencyHz: opts.frequencyHz,
      amplitude: 0.3,
      leadInMs: 50,
      tailMs: 50,
    });
    const buf = ctx.createBuffer(1, sig.samples.length, ctx.sampleRate);
    buf.copyToChannel(sig.samples as Float32Array<ArrayBuffer>, 0);
    const src = ctx.createBufferSource();
    src.buffer = buf;
    src.connect(ctx.destination);
    src.onended = () => {
      if (this.sidetone === src) this.sidetone = null;
    };
    src.start();
    this.sidetone = src;
    return sig.durationSec;
  }

  stopSidetone(): void {
    try {
      this.sidetone?.stop();
    } catch {
      /* já parado */
    }
    this.sidetone = null;
  }
}
