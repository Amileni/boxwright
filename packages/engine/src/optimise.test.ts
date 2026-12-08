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
  apparentVolume,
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

  it('tunes like the straight bore: the MD38T port (Madisound, Zaph|Audio ZRT)', () => {
    // 2" flared port, 38 L net, 12.1 cm for 30 Hz; heavy fill (+15 % apparent volume).
    const port = { diameter: 0.0508, count: 1, endCorrection: 1.46, flare: 0.029 };
    const length = portLengthFor(0.038 * 1.15, 30, port);
    expect(length).toBeGreaterThan(0.11);
    expect(length).toBeLessThan(0.13);
    expect(ventedTuning(0.038 * 1.15, { ...port, length })).toBeCloseTo(30, 3);
  });

  it('gives the pipe resonance of the port', () => {
    const f = portPipeResonance({ diameter: 0.05, length: 0.3, count: 1, endCorrection: 1.46 });
    expect(f).toBeGreaterThan(450);
    expect(f).toBeLessThan(600);
  });
});

describe('fibre fill', () => {
  const d = driver();
  const port = { diameter: 0.05, count: 1, endCorrection: 1.46, length: 0.15 };
  const fill = { volumeGain: 1.15, qa: 10 };

  it('makes the box act larger', () => {
    expect(apparentVolume({ vb: 0.02, fill })).toBeCloseTo(0.023, 9);
    const bare = simulate(d, { kind: 'vented', vb: 0.02, port });
    const filled = simulate(d, { kind: 'vented', vb: 0.02, port, fill });
    expect(filled.fb!).toBeLessThan(bare.fb!);
    expect(filled.fb!).toBeCloseTo(bare.fb! / Math.sqrt(1.15), 6);
  });

  it('damps the impedance peaks of the box', () => {
    const peak = (r: { freq: number[]; impedance: number[] }) =>
      Math.max(...r.impedance.filter((_, i) => r.freq[i]! < 200));
    const bare = simulate(d, { kind: 'sealed', vb: 0.01 });
    const filled = simulate(d, { kind: 'sealed', vb: 0.01, fill: { volumeGain: 1, qa: 10 } });
    expect(peak(filled)).toBeLessThan(peak(bare));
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
