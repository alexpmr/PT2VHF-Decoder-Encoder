/** Protocolo de mensagens entre a thread principal e o AudioWorklet. */

export type WorkletCommand =
  | { type: 'tune'; hz: number }
  | { type: 'afc'; enabled: boolean }
  | { type: 'autotune'; enabled: boolean }
  | { type: 'nr'; id: string }
  | { type: 'reset' };

export interface StatusEvent {
  type: 'status';
  toneHz: number;
  tunedHz: number;
  afcOffsetHz: number;
  afc: boolean;
  autoTune: boolean;
  nr: string;
  wpm: number;
  effectiveWpm: number;
  snrDb: number;
  signal: boolean;
  keyDown: boolean;
}

export type WorkletEvent =
  | { type: 'text'; text: string }
  | StatusEvent
  | { type: 'spectrum'; db: Float32Array; binHz: number }
  | { type: 'error'; message: string };
