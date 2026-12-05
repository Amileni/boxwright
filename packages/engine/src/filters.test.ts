import { describe, expect, it } from 'vitest';
import {
  STANDARD_INDUCTORS,
  bandDb,
  eqResponse,
  fitEq,
  logspace,
  nearestStandard,
  passiveResponse,
  type EqBand,
} from './index.ts';

describe('biquads', () => {
  it('peak, shelves and high-pass have their textbook gains', () => {
    const at = (b: EqBand, f: number) => bandDb(b, [f])[0]!;
    expect(at({ type: 'peak', freq: 100, gain: -4, q: 2 }, 100)).toBeCloseTo(-4, 2);
    expect(at({ type: 'peak', freq: 100, gain: -4, q: 2 }, 1000)).toBeCloseTo(0, 1);
    expect(at({ type: 'lowShelf', freq: 300, gain: 6, q: 0.707 }, 20)).toBeCloseTo(6, 1);
    expect(at({ type: 'highShelf', freq: 300, gain: -3, q: 0.707 }, 5000)).toBeCloseTo(-3, 1);
    expect(at({ type: 'highPass', freq: 40, gain: 0, q: Math.SQRT1_2 }, 40)).toBeCloseTo(-3.01, 1);
  });

  it('finds a known correction', () => {
    const freqs = logspace(20, 2000, 120);
    const dip: EqBand = { type: 'peak', freq: 180, gain: -5, q: 1.5 };
    const response = bandDb(dip, freqs);
    const fit = fitEq(
      freqs,
      response,
      freqs.map(() => 0),
      freqs.map(() => 1),
      { bands: 2, maxBoost: 6, fMin: 20, fMax: 2000 },
    );
    expect(fit.errorBefore).toBeGreaterThan(1);
    expect(fit.errorAfter).toBeLessThan(0.2);
    const eq = eqResponse(fit.bands, freqs).db;
    expect(Math.max(...response.map((v, i) => Math.abs(v + eq[i]!)))).toBeLessThan(0.6);
  });
});

describe('passive network', () => {
  it('is transparent without parts, and divides like resistors with them', () => {
    const freqs = [100, 1000];
    const none = passiveResponse({}, freqs, [8, 8], [0, 0]);
    expect(none.db[0]).toBeCloseTo(0, 9);
    // Above the coil corner the resistor alone is in series: 8 / (8 + 8) = −6 dB.
    const net = passiveResponse({ bsc: { l: 0.01, r: 8, core: 'air' } }, [20000], [8], [0]);
    expect(net.db[0]).toBeCloseTo(-6.02, 1);
  });

  it('rounds to stock parts', () => {
    expect(nearestStandard(0.00255, STANDARD_INDUCTORS)).toBeCloseTo(0.0025, 9);
  });
});
