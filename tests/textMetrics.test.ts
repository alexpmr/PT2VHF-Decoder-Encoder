import { describe, expect, it } from 'vitest';
import { characterErrorRate, editDistance } from '../src/dsp/textMetrics';

describe('textMetrics', () => {
  it('distância de edição em tokens', () => {
    expect(editDistance(['A', 'B', 'C'], ['A', 'C'])).toBe(1);
    expect(editDistance([], ['A'])).toBe(1);
    expect(editDistance(['K', 'I', 'T'], ['S', 'I', 'T', 'E'])).toBe(2);
  });

  it('CER conta prosign como um caractere e ignora espaços nas pontas', () => {
    expect(characterErrorRate('CQ <AR>', ' CQ <AR> ')).toBe(0);
    expect(characterErrorRate('CQ <AR>', 'CQ <KN>')).toBeCloseTo(1 / 4, 6);
    expect(characterErrorRate('ABCD', '')).toBe(1);
  });
});
