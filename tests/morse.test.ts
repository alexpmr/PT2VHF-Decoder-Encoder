import { describe, expect, it } from 'vitest';
import {
  MORSE_TABLE,
  PROSIGNS,
  decodeSymbol,
  encodeText,
  tokenize,
} from '../src/dsp/morse';

describe('tabela Morse', () => {
  it('tem as 26 letras e os 10 números', () => {
    for (const ch of 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789') {
      expect(MORSE_TABLE[ch], ch).toMatch(/^[.-]+$/);
    }
  });

  it('tem a pontuação usual', () => {
    for (const ch of `.,?'!/()&:;=+-_"$@`) {
      expect(MORSE_TABLE[ch], ch).toMatch(/^[.-]+$/);
    }
  });

  it('tem os prosigns AR, SK, BT, KN e BK com os códigos ITU', () => {
    expect(PROSIGNS['<AR>']).toBe('.-.-.');
    expect(PROSIGNS['<SK>']).toBe('...-.-');
    expect(PROSIGNS['<BT>']).toBe('-...-');
    expect(PROSIGNS['<KN>']).toBe('-.--.');
    expect(PROSIGNS['<BK>']).toBe('-...-.-');
  });

  it('confere alguns códigos conhecidos', () => {
    expect(MORSE_TABLE.A).toBe('.-');
    expect(MORSE_TABLE.Q).toBe('--.-');
    expect(MORSE_TABLE['0']).toBe('-----');
    expect(MORSE_TABLE['?']).toBe('..--..');
    expect(MORSE_TABLE['/']).toBe('-..-.');
    expect(MORSE_TABLE['@']).toBe('.--.-.');
  });

  it('não tem códigos duplicados entre caracteres comuns', () => {
    const codes = Object.values(MORSE_TABLE);
    expect(new Set(codes).size).toBe(codes.length);
  });

  it('decodifica todo símbolo da tabela de volta para o caractere', () => {
    for (const [ch, code] of Object.entries(MORSE_TABLE)) {
      const expected = Object.entries(PROSIGNS).find(([, c]) => c === code)?.[0] ?? ch;
      expect(decodeSymbol(code), ch).toBe(expected);
    }
    for (const [ps, code] of Object.entries(PROSIGNS)) {
      expect(decodeSymbol(code)).toBe(ps);
    }
  });

  it('devolve * para padrão desconhecido', () => {
    expect(decodeSymbol('........')).toBe('*');
    expect(decodeSymbol('')).toBe('');
  });
});

describe('tokenize / encodeText', () => {
  it('separa prosigns como um único token e normaliza para maiúsculas', () => {
    expect(tokenize('cq de pt2vhf <ar>')).toEqual([
      'C', 'Q', ' ', 'D', 'E', ' ', 'P', 'T', '2', 'V', 'H', 'F', ' ', '<AR>',
    ]);
  });

  it('colapsa espaços repetidos', () => {
    expect(tokenize('  A   B  ')).toEqual(['A', ' ', 'B']);
  });

  it('codifica texto em palavras e símbolos', () => {
    expect(encodeText('CQ <KN>')).toEqual([['-.-.', '--.-'], ['-.--.']]);
  });

  it('aceita +, = e ( como AR, BT e KN', () => {
    expect(encodeText('+ = (')).toEqual([['.-.-.'], ['-...-'], ['-.--.']]);
  });

  it('rejeita caracteres sem código Morse', () => {
    expect(() => encodeText('ção')).toThrow(/sem código Morse/);
  });
});
