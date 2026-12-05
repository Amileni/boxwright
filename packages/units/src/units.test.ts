import { describe, expect, it } from 'vitest';
import {
  AIR_DENSITY,
  SPEED_OF_SOUND,
  airDensity,
  convert,
  formatSI,
  fromSI,
  speedOfSound,
  toSI,
} from './index.ts';

describe('conversion', () => {
  it('converts common driver units to SI', () => {
    expect(toSI(26.61, 'L')).toBeCloseTo(0.02661, 8);
    expect(toSI(132, 'cm2')).toBeCloseTo(0.0132, 8);
    expect(toSI(14, 'g')).toBeCloseTo(0.014, 8);
    expect(toSI(0.35, 'mH')).toBeCloseTo(0.35e-3, 10);
    expect(toSI(1.1, 'mm_per_N')).toBeCloseTo(1.1e-3, 10);
  });

  it('converts imperial units', () => {
    expect(toSI(1, 'in')).toBeCloseTo(0.0254, 10);
    expect(convert(1, 'ft3', 'L')).toBeCloseTo(28.3168, 3);
    expect(convert(212, 'F_deg', 'C')).toBeCloseTo(100, 8);
  });

  it('round-trips', () => {
    for (const unit of ['mm', 'L', 'g', 'cm2', 'F_deg'] as const) {
      expect(fromSI(toSI(12.345, unit), unit)).toBeCloseTo(12.345, 10);
    }
  });

  it('refuses to mix quantities', () => {
    expect(() => convert(1, 'L', 'mm')).toThrow(/volume/);
  });
});

describe('constants', () => {
  it('are consistent with the temperature formulas at 20 °C', () => {
    expect(speedOfSound(20)).toBeCloseTo(SPEED_OF_SOUND, 0);
    expect(airDensity(20)).toBeCloseTo(AIR_DENSITY, 2);
  });
});

describe('formatSI', () => {
  it('formats in the display unit', () => {
    expect(formatSI(0.02661, 'L')).toBe('26.6 L');
    expect(formatSI(40.56, 'Hz')).toBe('40.6 Hz');
    expect(formatSI(Number.NaN, 'Hz')).toBe('— Hz');
  });
});
