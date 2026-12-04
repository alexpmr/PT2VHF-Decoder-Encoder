/**
 * Exportação e importação ADIF 3.x no formato .adi (texto com tags).
 * Referência: https://adif.org/314/ADIF_314.htm
 *
 * O formato .adi só aceita ASCII nos campos de texto; acentos são
 * transliterados ("João" → "Joao"). Os campos *_INTL existem só no formato ADX.
 */
import type { Qso } from './qso';

export const ADIF_VERSION = '3.1.4';
export const PROGRAM_ID = 'PT2VHF-Morse';
export const PROGRAM_VERSION = '0.1.0';

const BANDS: [string, number, number][] = [
  ['2190m', 0.1357, 0.1378], ['630m', 0.472, 0.479], ['160m', 1.8, 2.0], ['80m', 3.5, 4.0],
  ['60m', 5.06, 5.45], ['40m', 7.0, 7.3], ['30m', 10.1, 10.15], ['20m', 14.0, 14.35],
  ['17m', 18.068, 18.168], ['15m', 21.0, 21.45], ['12m', 24.89, 24.99], ['10m', 28.0, 29.7],
  ['6m', 50, 54], ['4m', 70, 71], ['2m', 144, 148], ['1.25m', 222, 225], ['70cm', 420, 450],
  ['23cm', 1240, 1300],
];

/** Banda ADIF para a frequência (Hz), ou undefined fora das bandas de radioamador. */
export function bandForFrequency(hz: number): string | undefined {
  const mhz = hz / 1e6;
  return BANDS.find(([, lo, hi]) => mhz >= lo && mhz <= hi)?.[0];
}

/** Remove acentos e troca o que sobrar fora do ASCII imprimível. */
export function toAscii(s: string): string {
  return s
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[–—]/g, '-')
    .replace(/[‘’]/g, "'")
    .replace(/[“”]/g, '"')
    .replace(/[^\x20-\x7e]/g, '?');
}

function field(name: string, value: string | undefined): string {
  if (value === undefined || value === '') return '';
  const v = toAscii(value);
  return `<${name}:${v.length}>${v} `;
}

function compactUtc(iso: string): { date: string; time: string } {
  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})Z$/.exec(iso);
  if (!m) throw new Error(`Data/hora UTC inválida: ${iso}`);
  return { date: `${m[1]}${m[2]}${m[3]}`, time: `${m[4]}${m[5]}${m[6]}` };
}

export interface ExportOptions {
  createdUtc?: string;
}

export function exportAdif(qsos: readonly Qso[], opts: ExportOptions = {}): string {
  const created = compactUtc(opts.createdUtc ?? new Date().toISOString().replace(/\.\d{3}Z$/, 'Z'));
  let out = `PT2VHF Morse Decode & Sender - exportacao ADIF\n`;
  out += field('ADIF_VER', ADIF_VERSION);
  out += field('PROGRAMID', PROGRAM_ID);
  out += field('PROGRAMVERSION', PROGRAM_VERSION);
  out += field('CREATED_TIMESTAMP', `${created.date} ${created.time}`);
  out += '<EOH>\n';
  for (const q of qsos) {
    const { date, time } = compactUtc(q.datetimeUtc);
    out +=
      field('CALL', q.call) +
      field('QSO_DATE', date) +
      field('TIME_ON', time) +
      field('FREQ', (q.frequencyHz / 1e6).toFixed(6)) +
      field('BAND', bandForFrequency(q.frequencyHz)) +
      field('MODE', q.mode) +
      field('RST_SENT', q.rstSent) +
      field('RST_RCVD', q.rstRcvd) +
      field('NAME', q.name) +
      field('QTH', q.qth) +
      field('COMMENT', q.notes) +
      '<EOR>\n';
  }
  return out;
}

export interface AdifImport {
  qsos: Qso[];
  /** Registros válidos ignorados por terem MODE diferente de CW. */
  skippedNonCw: number;
}

const utf8 = new TextDecoder('utf-8', { fatal: true });
const cp1252 = new TextDecoder('windows-1252');
function decodeField(bytes: Uint8Array): string {
  try {
    return utf8.decode(bytes);
  } catch {
    return cp1252.decode(bytes); // logs antigos em Latin-1/Windows-1252
  }
}

/** O campo termina onde começa a próxima tag (ou no fim), admitindo espaços entre eles. */
function fitsAt(bytes: Uint8Array, end: number): boolean {
  if (end > bytes.length) return false;
  let i = end;
  while (i < bytes.length && (bytes[i] === 0x20 || bytes[i] === 0x09 || bytes[i] === 0x0a || bytes[i] === 0x0d)) i++;
  return i === bytes.length || bytes[i] === 0x3c;
}

/** Fim do campo contando `len` caracteres UTF-8 a partir de `start`. */
function charEnd(bytes: Uint8Array, start: number, len: number): number {
  let i = start;
  for (let n = 0; n < len && i < bytes.length; n++) {
    i++;
    while (i < bytes.length && ((bytes[i] as number) & 0xc0) === 0x80) i++;
  }
  return i;
}

/**
 * Lê um arquivo .adi (texto ou bytes). Campos desconhecidos são ignorados e só QSOs de CW são importados.
 * O tamanho dos campos pode estar em bytes UTF-8 ou em caracteres: vale o que fechar com a próxima tag.
 */
export function parseAdifFile(input: string | Uint8Array): AdifImport {
  const bytes = typeof input === 'string' ? new TextEncoder().encode(input) : input;
  // Um caractere por byte: as posições do regex são posições em bytes.
  let text = '';
  for (let i = 0; i < bytes.length; i += 8192) text += String.fromCharCode(...bytes.subarray(i, i + 8192));

  const result: AdifImport = { qsos: [], skippedNonCw: 0 };
  let pos = 0;
  const eoh = text.search(/<eoh>/i);
  if (eoh >= 0) pos = eoh + 5;
  else if (text[0] !== '<') return result; // cabeçalho sem <EOH>: inválido

  let rec: Record<string, string> = {};
  const tag = /<([A-Za-z0-9_]+)(?::(\d+)(?::[A-Za-z])?)?>/g;
  tag.lastIndex = pos;
  for (let m = tag.exec(text); m; m = tag.exec(text)) {
    const name = (m[1] as string).toUpperCase();
    if (name === 'EOR') {
      const mode = rec.MODE?.trim().toUpperCase();
      const q = recordToQso(rec);
      if (q && mode && mode !== 'CW') result.skippedNonCw++;
      else if (q) result.qsos.push(q);
      rec = {};
      continue;
    }
    if (m[2] === undefined) continue;
    const len = Number(m[2]);
    const start = m.index + m[0].length;
    let end = start + len;
    if (!fitsAt(bytes, end)) {
      const alt = charEnd(bytes, start, len);
      if (fitsAt(bytes, alt)) end = alt;
    }
    end = Math.min(end, bytes.length);
    rec[name] = decodeField(bytes.subarray(start, end));
    tag.lastIndex = end;
  }
  return result;
}

/** Lê um arquivo .adi e devolve só os QSOs de CW. */
export function parseAdif(input: string | Uint8Array): Qso[] {
  return parseAdifFile(input).qsos;
}

function recordToQso(r: Record<string, string>): Qso | null {
  const call = r.CALL?.trim().toUpperCase();
  const date = r.QSO_DATE?.trim();
  if (!call || !date || !/^\d{8}$/.test(date)) return null;
  const t = (r.TIME_ON?.trim() ?? '0000').padEnd(6, '0');
  const datetimeUtc = `${date.slice(0, 4)}-${date.slice(4, 6)}-${date.slice(6, 8)}T${t.slice(0, 2)}:${t.slice(2, 4)}:${t.slice(4, 6)}Z`;
  const q: Qso = {
    datetimeUtc,
    frequencyHz: Math.round(Number(r.FREQ ?? '0') * 1e6),
    call,
    rstSent: r.RST_SENT?.trim() ?? '599',
    rstRcvd: r.RST_RCVD?.trim() ?? '599',
    mode: 'CW',
  };
  if (r.NAME) q.name = r.NAME;
  if (r.QTH) q.qth = r.QTH;
  if (r.COMMENT) q.notes = r.COMMENT;
  return q;
}
