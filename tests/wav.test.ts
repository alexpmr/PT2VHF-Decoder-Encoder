import { describe, expect, it } from 'vitest';
import { encodeWav } from '../src/dsp/wav';

describe('encodeWav', () => {
  it('gera WAV PCM 16 bits mono com cabeçalho correto', () => {
    const x = new Float32Array([0, 0.5, -0.5, 1, -1, 2]);
    const buf = encodeWav(x, 8000);
    const v = new DataView(buf);
    const str = (o: number) => String.fromCharCode(v.getUint8(o), v.getUint8(o + 1), v.getUint8(o + 2), v.getUint8(o + 3));
    expect(str(0)).toBe('RIFF');
    expect(str(8)).toBe('WAVE');
    expect(str(12)).toBe('fmt ');
    expect(v.getUint16(20, true)).toBe(1); // PCM
    expect(v.getUint16(22, true)).toBe(1); // mono
    expect(v.getUint32(24, true)).toBe(8000);
    expect(v.getUint16(34, true)).toBe(16);
    expect(str(36)).toBe('data');
    expect(v.getUint32(40, true)).toBe(12);
    expect(buf.byteLength).toBe(44 + 12);
    expect(v.getInt16(46, true)).toBe(16384);
    expect(v.getInt16(50, true)).toBe(32767);
    expect(v.getInt16(52, true)).toBe(-32768);
    expect(v.getInt16(54, true)).toBe(32767); // saturação
  });
});
