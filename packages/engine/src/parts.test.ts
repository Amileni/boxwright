import { describe, expect, it } from 'vitest';
import {
  CHEAP_STOCK,
  PART_TYPES,
  STOCK,
  c,
  defaultPartType,
  isStock,
  logspace,
  nearestStock,
  netlistStress,
  stockPair,
  typeLoss,
  type WayNetlist,
} from './index.ts';

describe('part catalogue', () => {
  it('gives coils the DCR of retail tables', () => {
    // Jantzen 18 AWG air core (Parts Express listings).
    for (const [mh, ohm] of [
      [0.1, 0.13],
      [0.95, 0.48],
      [12, 2.05],
      [16, 2.7],
    ] as const) {
      expect(Math.abs(typeLoss('air-18', mh * 1e-3) / ohm - 1)).toBeLessThan(0.12);
    }
    // Thicker wire and cores: less resistance for the same value.
    const l = 2.2e-3;
    expect(typeLoss('air-15', l)).toBeLessThan(typeLoss('air-18', l));
    expect(typeLoss('iron', l)).toBeLessThan(typeLoss('air-18', l));
    expect(typeLoss('laminated', l)).toBeLessThan(typeLoss('iron', l));
    expect(typeLoss('mkp', 10e-6)).toBe(0.01);
    expect(typeLoss('cement-10', 4.7)).toBe(0);
  });

  it('picks the recommended type for a value', () => {
    expect(defaultPartType('L', 0.33e-3, 'iron')).toBe('air-18');
    expect(defaultPartType('L', 1.5e-3, 'iron')).toBe('iron');
    expect(defaultPartType('C', 0.47e-6)).toBe('mkt');
    expect(defaultPartType('C', 33e-6)).toBe('mkp');
    expect(defaultPartType('C', 47e-6)).toBe('elco');
    expect(defaultPartType('R', 6.8)).toBe('cement-10');
    expect(defaultPartType('R', 220)).toBe('film');
  });

  it('sells every value the calculated networks use, in their default type', () => {
    for (const stock of [STOCK, CHEAP_STOCK]) {
      for (const kind of ['L', 'C', 'R'] as const) {
        for (const v of stock[kind]) {
          for (const core of ['air', 'iron'] as const) {
            expect(isStock(defaultPartType(kind, v, core), v), `${kind} ${v}`).toBe(true);
          }
        }
      }
    }
  });

  it('keeps each type within its range', () => {
    expect(nearestStock('mkp', 150e-6)).toBeCloseTo(47e-6, 12);
    expect(PART_TYPES.iron.values[0]).toBeGreaterThan(0.4e-3);
    expect(isStock('mkp', 2.73e-6)).toBe(false);
  });

  it('finds a pair of stock parts closer than the nearest single one', () => {
    const v = 5e-6;
    const pair = stockPair('mkp', v)!;
    expect(pair.join).toBe('parallel');
    expect(Math.abs(pair.value / v - 1)).toBeLessThan(Math.abs(nearestStock('mkp', v) / v - 1));
    for (const x of pair.values) expect(isStock('mkp', x)).toBe(true);
    expect(stockPair('air-18', 1e-3)).toBeUndefined();
    expect(stockPair('cement-10', 9.5)!.join).toBe('series');
  });
});

describe('part stress', () => {
  const freqs = logspace(10, 40000, 200);
  const load = freqs.map(() => c(8));

  it('gives a series resistor its music power', () => {
    // 8 Ω in series with an 8 Ω driver: 0.25 A at 4 V, 0.5 W in the resistor.
    const net: WayNetlist = {
      parts: [{ id: 'R1', kind: 'R', value: 8, nodes: ['in', 'spk+'] }],
      blocks: [],
      wires: [['spk-', 'gnd']],
    };
    const s = netlistStress(net, freqs, load, { vAvg: 4, vPeak: 20 })!.R1!;
    expect(s.currentRms).toBeCloseTo(0.25, 6);
    expect(s.power).toBeCloseTo(0.5, 6);
    expect(s.voltagePeak).toBeCloseTo(10, 6);
  });

  it('gives a series capacitor the full peak below its corner', () => {
    const net: WayNetlist = {
      parts: [{ id: 'C1', kind: 'C', value: 4.7e-6, nodes: ['in', 'spk+'] }],
      blocks: [],
      wires: [['spk-', 'gnd']],
    };
    const s = netlistStress(net, freqs, load, { vAvg: 4, vPeak: 20 })!.C1!;
    expect(s.voltagePeak).toBeGreaterThan(19.9);
    expect(s.voltagePeak).toBeLessThanOrEqual(20.001);
  });
});
