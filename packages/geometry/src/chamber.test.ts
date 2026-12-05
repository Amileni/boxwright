import { describe, expect, it } from 'vitest';
import { planChamber, sizeRectangularBox } from './index.ts';

const t = 0.018;
const box = sizeRectangularBox({
  netVolume: 0.05,
  thickness: t,
  driver: { outerDiameter: 0.22, cutoutDiameter: 0.19, depth: 0.1, displacementVolume: 0.001 },
  ratios: { width: 0.6, height: 1.6, depth: 1 },
});
const mid = { y: 0.18, outer: 0.105, cutout: 0.093, depth: 0.06 };

describe('midrange chamber', () => {
  it('closes the volume asked with a shelf and a back wall', () => {
    const c = planChamber({
      box,
      thickness: t,
      mid,
      wooferTop: 0.3,
      deepest: 0.06,
      volume: 0.005,
      style: 'partition',
    });
    expect(c.fits).toBe(true);
    expect(c.backWall).toBe(true);
    expect(c.volume).toBeCloseTo(0.005, 4);
    // The shelf sits under the midrange frame, above the woofer.
    expect(c.shelfY!).toBeGreaterThan(mid.y + mid.outer / 2);
    expect(c.shelfY! + t).toBeLessThanOrEqual(0.3);
    expect(c.displacement).toBeGreaterThan(c.volume);
  });

  it('never makes the chamber shallower than the drivers in it', () => {
    const c = planChamber({
      box,
      thickness: t,
      mid,
      wooferTop: 0.3,
      deepest: 0.06,
      volume: 0.001,
      style: 'partition',
    });
    expect(c.depth!).toBeCloseTo(0.08, 6);
    expect(c.reason).toMatch(/more than/);
  });

  it('refuses a shelf when the woofer is right under the midrange', () => {
    const c = planChamber({
      box,
      thickness: t,
      mid,
      wooferTop: mid.y + mid.outer / 2 + 0.01,
      deepest: 0.06,
      volume: 0.002,
      style: 'partition',
    });
    expect(c.fits).toBe(false);
  });

  it('sizes a PVC pipe, and says when it is longer than the box is deep', () => {
    const ok = planChamber({
      box,
      thickness: t,
      mid,
      wooferTop: 0.4,
      deepest: 0.06,
      volume: 0.0015,
      style: 'tube',
    });
    expect(ok.fits).toBe(true);
    expect(ok.tube!.inner).toBeGreaterThan(mid.cutout);
    expect(ok.volume).toBeCloseTo(0.0015, 5);
    const long = planChamber({
      box,
      thickness: t,
      mid,
      wooferTop: 0.4,
      deepest: 0.06,
      volume: 0.01,
      style: 'tube',
    });
    expect(long.fits).toBe(false);
    expect(long.reason).toMatch(/depth/);
  });
});
