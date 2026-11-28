import { describe, expect, it } from 'vitest';
import { clampTone, dbToLevel, hzToX, xToHz } from '../src/ui/waterfallMath';

describe('waterfallMath', () => {
  it('converte Hz ↔ x de forma inversa', () => {
    const view = { minHz: 200, maxHz: 1400, width: 600 };
    expect(hzToX(200, view)).toBe(0);
    expect(hzToX(1400, view)).toBe(600);
    expect(xToHz(hzToX(733, view), view)).toBeCloseTo(733, 9);
  });

  it('mapeia dB para 0..255 com nível (piso) e contraste (faixa)', () => {
    expect(dbToLevel(-100, -90, 60)).toBe(0);
    expect(dbToLevel(-90, -90, 60)).toBe(0);
    expect(dbToLevel(-60, -90, 60)).toBe(128);
    expect(dbToLevel(-30, -90, 60)).toBe(255);
    expect(dbToLevel(0, -90, 60)).toBe(255);
  });

  it('limita a sintonia à faixa útil', () => {
    expect(clampTone(250)).toBe(300);
    expect(clampTone(700)).toBe(700);
    expect(clampTone(1300)).toBe(1200);
  });
});
