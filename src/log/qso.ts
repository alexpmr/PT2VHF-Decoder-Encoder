/** Registro de um contato (QSO). Datas sempre em UTC. */
export interface Qso {
  id?: number;
  /** ISO 8601 em UTC, com segundos: "2026-11-28T14:05:09Z" */
  datetimeUtc: string;
  /** frequência de operação (dial) em Hz */
  frequencyHz: number;
  call: string;
  rstSent: string;
  rstRcvd: string;
  name?: string;
  qth?: string;
  notes?: string;
  mode: 'CW';
}

const CALL_RE = /^[A-Z0-9]{1,4}\/?[A-Z0-9]+(\/[A-Z0-9]+)?$/;
const RST_RE = /^[1-5][1-9][1-9]?[A-Z]?$/;
const ISO_UTC_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/;

/** Normaliza e valida um QSO. Lança erro com mensagem em português. */
export function validateQso(q: Qso): Qso {
  const call = q.call.trim().toUpperCase();
  if (call.length < 3 || !CALL_RE.test(call)) throw new Error(`Indicativo inválido: "${q.call}"`);
  if (!ISO_UTC_RE.test(q.datetimeUtc) || Number.isNaN(Date.parse(q.datetimeUtc))) {
    throw new Error(`Data/hora UTC inválida: "${q.datetimeUtc}"`);
  }
  if (!Number.isFinite(q.frequencyHz) || q.frequencyHz <= 0) throw new Error('Frequência inválida');
  const rstSent = q.rstSent.trim().toUpperCase();
  const rstRcvd = q.rstRcvd.trim().toUpperCase();
  if (!RST_RE.test(rstSent) || !RST_RE.test(rstRcvd)) throw new Error('RST inválido (ex.: 599)');
  const opt = (s?: string) => {
    const t = s?.trim();
    return t ? t : undefined;
  };
  const out: Qso = {
    datetimeUtc: q.datetimeUtc,
    frequencyHz: Math.round(q.frequencyHz),
    call,
    rstSent,
    rstRcvd,
    mode: 'CW',
  };
  if (q.id !== undefined) out.id = q.id;
  const name = opt(q.name);
  const qth = opt(q.qth);
  const notes = opt(q.notes);
  if (name) out.name = name;
  if (qth) out.qth = qth;
  if (notes) out.notes = notes;
  return out;
}

/** Data/hora UTC atual no formato usado pelo log. */
export function nowUtc(date = new Date()): string {
  return date.toISOString().replace(/\.\d{3}Z$/, 'Z');
}
