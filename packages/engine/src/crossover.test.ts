import { describe, expect, it } from 'vitest';
import {
  STOCK,
  abs,
  add,
  c,
  designPassiveWay,
  ladderResponse,
  arg,
  filterAt,
  logspace,
  minimumPhase,
  sumWays,
  type CrossoverFilter,
} from './index.ts';

const db = (x: { re: number; im: number }) => 20 * Math.log10(abs(x));

describe('crossover filters', () => {
  it('are −3 dB (Butterworth, Bessel) or −6 dB (Linkwitz-Riley) at the corner', () => {
    for (const order of [1, 2, 3, 4]) {
      expect(db(filterAt('lp', { family: 'BW', order, freq: 1000 }, 1000))).toBeCloseTo(-3.01, 1);
    }
    for (const order of [2, 3, 4]) {
      expect(db(filterAt('hp', { family: 'BE', order, freq: 800 }, 800))).toBeCloseTo(-3.01, 1);
    }
    expect(db(filterAt('lp', { family: 'LR', order: 4, freq: 2000 }, 2000))).toBeCloseTo(-6.02, 1);
  });

  it('LR4 low-pass and high-pass sum flat', () => {
    const f: CrossoverFilter = { family: 'LR', order: 4, freq: 2000 };
    for (const x of logspace(100, 20000, 30)) {
      expect(db(add(filterAt('lp', f, x), filterAt('hp', f, x)))).toBeCloseTo(0, 6);
    }
  });
});

describe('minimum phase', () => {
  it('rebuilds the phase of a minimum-phase filter from its magnitude', () => {
    const f: CrossoverFilter = { family: 'BW', order: 2, freq: 100 };
    const freq = logspace(10, 20000, 264);
    const mag = freq.map((x) => db(filterAt('hp', f, x)));
    const phase = minimumPhase(freq, mag);
    for (const x of [50, 100, 200, 400]) {
      const i = freq.findIndex((v) => v >= x);
      const exact = (arg(filterAt('hp', f, freq[i]!)) * 180) / Math.PI;
      expect(Math.abs((phase[i]! * 180) / Math.PI - exact)).toBeLessThan(4);
    }
  });
});

describe('sum of the ways', () => {
  it('keeps a lone unfiltered way on the axis unchanged', () => {
    const freq = [100, 1000];
    const s = sumWays(freq, [
      {
        db: [85, 85],
        phase: [0, 0],
        gain: 0,
        inverted: false,
        delay: 0,
        position: { x: 0, y: 0, z: 0 },
      },
    ]);
    expect(s.db[0]).toBeCloseTo(85, 9);
  });
});

describe('passive ladder', () => {
  const load = [c(8), c(8)];
  it('divides like resistors and reports the input impedance', () => {
    const r = ladderResponse(
      {
        elements: [{ place: 'series', parts: [{ kind: 'R', value: 8 }], role: 'pad' }],
        core: 'air',
      },
      [100, 1000],
      load,
    );
    expect(db(r.h[0]!)).toBeCloseTo(-6.02, 2);
    expect(abs(r.zin[0]!)).toBeCloseTo(16, 6);
  });

  it('fits a 2nd-order high-pass from stock parts to a flat driver', () => {
    const freqs = logspace(100, 20000, 120);
    const way = designPassiveWay({
      freqs,
      driverDb: freqs.map(() => 90),
      load: freqs.map(() => c(6)),
      highPass: { family: 'LR', order: 2, freq: 2500 },
      targetLevel: 87,
      core: 'air',
    });
    expect(way.error).toBeLessThan(1);
    for (const e of way.ladder.elements) {
      for (const p of e.parts) expect(STOCK[p.kind]).toContain(p.value);
    }
    // Pad: 3 dB down in the pass band.
    const i = freqs.findIndex((f) => f > 12000);
    expect(90 + db(way.h[i]!)).toBeCloseTo(87, 0);
  });
});
