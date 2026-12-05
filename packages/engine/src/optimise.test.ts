import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { parseDriver } from '@boxwright/drivers';
import {
  designVented,
  flaredRadius,
  optimiseVentedTuning,
  portLengthFor,
  portMass,
  portPipeResonance,
  simulate,
  cutoff,
  toSimDriver,
  ventedTuning,
} from './index.ts';

const driver = () => {
  const r = parseDriver(
    JSON.parse(
      readFileSync(
        new URL('../../../data/drivers/dayton-audio/rs150-8.json', import.meta.url),
        'utf8',
      ),
    ),
  );
  if (!r.ok) throw new Error('driver');
  return toSimDriver(r.driver);
};

describe('flared ports', () => {
  it('a zero flare is the straight port', () => {
    const p = { diameter: 0.05, length: 0.2, count: 1, endCorrection: 1.46 };
    expect(portMass({ ...p, flare: 0 })).toBe(portMass(p));
  });

  it('the profile is a quarter circle at each mouth', () => {
    expect(flaredRadius(0.02, 0.01, 0, 0.2)).toBeCloseTo(0.03, 9);
    expect(flaredRadius(0.02, 0.01, 0.2, 0.2)).toBeCloseTo(0.03, 9);
    expect(flaredRadius(0.02, 0.01, 0.1, 0.2)).toBe(0.02);
  });

  it('solves the length for the tuning, longer than a straight port of the same bore', () => {
    const vb = 0.012;
    const fb = 45;
    const base = { diameter: 0.05, count: 1, endCorrection: 1.46 };
    const straight = portLengthFor(vb, fb, base);
    const flared = portLengthFor(vb, fb, { ...base, flare: 0.015 });
    expect(flared).toBeGreaterThan(straight);
    expect(ventedTuning(vb, { ...base, flare: 0.015, length: flared })).toBeCloseTo(fb, 3);
  });

  it('gives the pipe resonance of the port', () => {
    const f = portPipeResonance({ diameter: 0.05, length: 0.3, count: 1, endCorrection: 1.46 });
    expect(f).toBeGreaterThan(450);
    expect(f).toBeLessThan(600);
  });
});

describe('tuning optimiser', () => {
  const d = driver();
  const best = optimiseVentedTuning(d, { maxVolume: 0.015 })[0]!;

  it('stays within the volume and keeps the response flat', () => {
    expect(best.vb).toBeLessThanOrEqual(0.015 + 1e-12);
    expect(best.peak).toBeLessThanOrEqual(0.5);
  });

  it('goes at least as deep as the rule-of-thumb alignment in the same volume', () => {
    const auto = designVented(d, { power: 20, maxVolume: 0.015 });
    const r = simulate(d, auto.load);
    const f3Auto = cutoff(r, d.fs, 3)!;
    expect(best.f3).toBeLessThanOrEqual(f3Auto * 1.02);
  });

  it('allowing a bump goes deeper', () => {
    const bumpy = optimiseVentedTuning(d, { maxVolume: 0.015, maxPeak: 2 })[0]!;
    expect(bumpy.f3).toBeLessThanOrEqual(best.f3);
  });
});
