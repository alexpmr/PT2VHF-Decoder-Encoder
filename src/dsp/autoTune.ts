/**
 * Sintonia automática: acha o tom CW no espectro (os mesmos quadros do waterfall).
 *
 * Mantém um "peak hold" por bin, que segura o tom entre os elementos da
 * manipulação, e compara com a mediana (piso de ruído). Só muda a sintonia
 * quando NÃO há sinal no tom atual: assim nunca abandona a estação em que o
 * operador clicou por causa de outra mais forte.
 */
import { findPeak } from './afc';

/** Até onde o pico conta como "na sintonia" (Hz). */
const NEAR_HZ = 20;
/** Busca local antes da busca na faixa toda (Hz). */
const LOCAL_HZ = 80;

export interface AutoTuneOptions {
  minHz: number;
  maxHz: number;
  /** destaque mínimo do pico sobre o piso de ruído (dB). Padrão 12 */
  minProminenceDb?: number;
  /** queda do peak hold por segundo (dB). Padrão 15 */
  decayDbPerSec?: number;
  /** tempo que o pico precisa ficar estável antes de sintonizar (s). Padrão 0,4 */
  confirmSec?: number;
  /** pausa depois de cada mudança de sintonia (s). Padrão 1,5 */
  holdOffSec?: number;
}

export class AutoTuner {
  enabled = true;
  private held: Float32Array | null = null;
  private candidateHz = 0;
  private candidateSec = 0;
  private holdOff = 0;
  private readonly minProm: number;
  private readonly decay: number;
  private readonly confirm: number;
  private readonly holdOffSec: number;

  constructor(private readonly opts: AutoTuneOptions) {
    this.minProm = opts.minProminenceDb ?? 12;
    this.decay = opts.decayDbPerSec ?? 15;
    this.confirm = opts.confirmSec ?? 0.4;
    this.holdOffSec = opts.holdOffSec ?? 1.5;
  }

  /** O operador sintonizou à mão: dá um tempo antes de procurar outro sinal. */
  userTuned(): void {
    this.candidateSec = 0;
    this.holdOff = this.holdOffSec * 2;
  }

  reset(): void {
    this.held = null;
    this.candidateSec = 0;
    this.holdOff = 0;
  }

  /**
   * Processa um quadro de espectro (dB por bin) de duração `frameSec`.
   * Devolve a nova frequência quando deve sintonizar, ou null.
   */
  push(db: Float32Array, binHz: number, frameSec: number, toneHz: number): number | null {
    if (!this.held || this.held.length !== db.length) this.held = Float32Array.from(db);
    const held = this.held;
    const drop = this.decay * frameSec;
    for (let i = 0; i < db.length; i++) held[i] = Math.max(db[i] as number, (held[i] as number) - drop);
    if (!this.enabled) return null;
    if (this.holdOff > 0) {
      this.holdOff -= frameSec;
      return null;
    }

    const lo = Math.max(1, Math.ceil(this.opts.minHz / binHz));
    const hi = Math.min(held.length - 2, Math.floor(this.opts.maxHz / binHz));
    if (hi <= lo) return null;
    const band = Array.from(held.subarray(lo, hi + 1)).sort((a, b) => a - b);
    const floor = band[Math.floor(band.length / 2)] as number;

    // Há um pico de verdade na sintonia atual (não só o "vazamento" de um tom vizinho)? Então fica.
    const near = findPeak(held, binHz, toneHz, NEAR_HZ);
    if (near && near.db - floor >= this.minProm - 3 && Math.abs(near.frequencyHz - toneHz) < NEAR_HZ - binHz) {
      this.candidateSec = 0;
      return null;
    }

    // Senão: primeiro um sinal perto (correção grossa), depois qualquer sinal na faixa.
    const lo2 = Math.max(this.opts.minHz, toneHz - LOCAL_HZ);
    const hi2 = Math.min(this.opts.maxHz, toneHz + LOCAL_HZ);
    let peak = hi2 > lo2 ? findPeak(held, binHz, (lo2 + hi2) / 2, (hi2 - lo2) / 2) : null;
    if (!peak || peak.db - floor < this.minProm) {
      peak = findPeak(held, binHz, (this.opts.minHz + this.opts.maxHz) / 2, (this.opts.maxHz - this.opts.minHz) / 2);
    }
    if (!peak || peak.db - floor < this.minProm) {
      this.candidateSec = 0;
      return null;
    }
    if (this.candidateSec > 0 && Math.abs(peak.frequencyHz - this.candidateHz) <= 2 * binHz) this.candidateSec += frameSec;
    else this.candidateSec = frameSec;
    this.candidateHz = peak.frequencyHz;
    if (this.candidateSec < this.confirm) return null;

    this.candidateSec = 0;
    this.holdOff = this.holdOffSec;
    return peak.frequencyHz;
  }
}
