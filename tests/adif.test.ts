import { describe, expect, it } from 'vitest';
import { bandForFrequency, exportAdif, parseAdif, toAscii } from '../src/log/adif';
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
});
