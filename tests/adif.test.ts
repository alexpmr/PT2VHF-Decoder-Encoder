import { describe, expect, it } from 'vitest';
import { bandForFrequency, exportAdif, parseAdif, parseAdifFile, toAscii } from '../src/log/adif';
import type { Qso } from '../src/log/qso';

const qso: Qso = {
  datetimeUtc: '2026-11-28T14:05:09Z',
  frequencyHz: 7_025_500,
  call: 'PY9ZZZ',
  rstSent: '599',
  rstRcvd: '579',
  name: 'Alex',
  qth: 'Brasilia',
  notes: 'Primeiro QSO <teste>',
  mode: 'CW',
};

describe('ADIF', () => {
  it('exporta cabeçalho ADIF 3.x e campos com o comprimento certo', () => {
    const adi = exportAdif([qso], { createdUtc: '2026-11-28T15:00:00Z' });
    expect(adi).toContain('<ADIF_VER:5>3.1.4');
    expect(adi).toContain('<PROGRAMID:');
    expect(adi).toContain('<CREATED_TIMESTAMP:15>20261128 150000');
    expect(adi).toContain('<EOH>');
    expect(adi).toContain('<CALL:6>PY9ZZZ');
    expect(adi).toContain('<QSO_DATE:8>20261128');
    expect(adi).toContain('<TIME_ON:6>140509');
    expect(adi).toContain('<FREQ:8>7.025500');
    expect(adi).toContain('<BAND:3>40m');
    expect(adi).toContain('<MODE:2>CW');
    expect(adi).toContain('<RST_SENT:3>599');
    expect(adi).toContain('<RST_RCVD:3>579');
    expect(adi).toContain('<COMMENT:20>Primeiro QSO <teste>');
    expect(adi.trim().endsWith('<EOR>')).toBe(true);
  });

  it('faz round-trip export → parse', () => {
    const list: Qso[] = [qso, { ...qso, call: 'PT2VHF/P', datetimeUtc: '2026-01-02T03:04:05Z', frequencyHz: 14_030_000, name: undefined, qth: undefined, notes: undefined }];
    const back = parseAdif(exportAdif(list));
    expect(back).toEqual(list);
  });

  it('lê ADIF de outros programas (minúsculas, campos extras, tipo de dado)', () => {
    const adi = 'Gerado por outro log\n<adif_ver:5>3.1.0<eoh>\n<call:5>pp5aa <qso_date:8:d>20250101 <time_on:4>1230 <freq:6>3.5250 <mode:2>CW <rst_sent:3>599 <rst_rcvd:3>599 <tx_pwr:3>100 <eor>\n';
    const [q] = parseAdif(adi);
    expect(q).toMatchObject({ call: 'PP5AA', datetimeUtc: '2025-01-01T12:30:00Z', frequencyHz: 3_525_000, mode: 'CW' });
  });

  it('translitera acentos, pois o formato .adi só aceita ASCII', () => {
    expect(toAscii('João São Paulo — ação')).toBe('Joao Sao Paulo - acao');
    const adi = exportAdif([{ ...qso, name: 'João' }]);
    expect(adi).toContain('<NAME:4>Joao');
  });

  it('deriva a banda pela frequência', () => {
    expect(bandForFrequency(1_830_000)).toBe('160m');
    expect(bandForFrequency(3_525_000)).toBe('80m');
    expect(bandForFrequency(10_110_000)).toBe('30m');
    expect(bandForFrequency(28_050_000)).toBe('10m');
    expect(bandForFrequency(50_090_000)).toBe('6m');
    expect(bandForFrequency(144_050_000)).toBe('2m');
    expect(bandForFrequency(5_000_000)).toBeUndefined();
  });


  it('importa só QSOs de CW e conta os de outros modos', () => {
    const adi =
      '<EOH>\n<CALL:5>PY2XX <QSO_DATE:8>20261101 <TIME_ON:4>1200 <MODE:3>SSB <FREQ:6>14.200 <EOR>\n' +
      '<CALL:5>PY2YY <QSO_DATE:8>20261101 <TIME_ON:4>1201 <MODE:3>FT8 <EOR>\n' +
      '<CALL:5>PY2ZZ <QSO_DATE:8>20261101 <TIME_ON:4>1202 <MODE:2>cw <EOR>\n' +
      '<CALL:5>PY2WW <QSO_DATE:8>20261101 <TIME_ON:4>1203 <EOR>\n';
    const r = parseAdifFile(adi);
    expect(r.qsos.map((q) => q.call)).toEqual(['PY2ZZ', 'PY2WW']);
    expect(r.skippedNonCw).toBe(2);
    expect(parseAdif(adi)).toHaveLength(2);
  });

  const enc = (s: string) => new TextEncoder().encode(s);
  it('lê acentos com tamanho em bytes UTF-8 (padrão de vários loggers)', () => {
    const adi = enc('<EOH>\n<CALL:5>PY2XX <NAME:5>João<QTH:8>Brasilia <QSO_DATE:8>20261101 <TIME_ON:4>1200 <MODE:2>CW <EOR>\n');
    const [q] = parseAdifFile(adi).qsos;
    expect(q).toMatchObject({ call: 'PY2XX', name: 'João', qth: 'Brasilia' });
  });

  it('lê acentos com tamanho em caracteres', () => {
    const adi = enc('<EOH>\n<CALL:5>PY2XX <NAME:4>João <QTH:9>São Paulo<QSO_DATE:8>20261101 <TIME_ON:4>1200 <EOR>\n');
    const [q] = parseAdifFile(adi).qsos;
    expect(q).toMatchObject({ name: 'João', qth: 'São Paulo' });
    expect(parseAdif('<EOH><CALL:5>PY2XX <NAME:4>João <QSO_DATE:8>20261101 <EOR>')[0]?.name).toBe('João');
  });

  it('lê arquivo em Windows-1252 (Latin-1)', () => {
    const bytes = Uint8Array.from([...enc('<EOH><CALL:5>PY2XX <NAME:4>Jo'), 0xe3, ...enc('o <QSO_DATE:8>20261101 <EOR>')]);
    expect(parseAdifFile(bytes).qsos[0]?.name).toBe('João');
  });
});
