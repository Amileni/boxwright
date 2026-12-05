import { describe, expect, it } from 'vitest';
import { radiatorClearance, sizeRectangularBox, type BoxInput } from './index.ts';

const driver = {
  outerDiameter: 0.17,
  cutoutDiameter: 0.146,
  depth: 0.078,
  displacementVolume: 0.0006,
};
const base: BoxInput = { netVolume: 0.02, thickness: 0.018, driver };

describe('rectangular box', () => {
  it('reaches the net volume with golden proportions', () => {
    const r = sizeRectangularBox(base);
    expect(r.netVolume).toBeCloseTo(0.02, 9);
    expect(r.internal.height / r.internal.width).toBeCloseTo(1.62 / 0.62, 6);
    expect(r.grossVolume).toBeCloseTo(0.0206, 9);
    expect(r.warnings).toEqual([]);
  });

  it('widens the front to fit the driver and keeps the volume', () => {
    const r = sizeRectangularBox({ ...base, netVolume: 0.004 });
    expect(r.external.width).toBeGreaterThanOrEqual(0.17 + 0.03 - 1e-9);
    expect(r.internal.depth).toBeGreaterThanOrEqual(0.078 + 0.02 - 1e-9);
    expect(r.netVolume).toBeCloseTo(0.004, 9);
  });

  it('honours a locked dimension', () => {
    const r = sizeRectangularBox({ ...base, locked: { height: 0.5 } });
    expect(r.external.height).toBeCloseTo(0.5, 9);
    expect(r.netVolume).toBeCloseTo(0.02, 9);
  });

  it('reports a volume mismatch when every side is locked', () => {
    const r = sizeRectangularBox({ ...base, locked: { width: 0.25, height: 0.3, depth: 0.25 } });
    expect(r.warnings.join()).toMatch(/net volume/);
  });

  it('subtracts the port and checks whether it fits', () => {
    const r = sizeRectangularBox({ ...base, port: { diameter: 0.05, length: 0.15, count: 1 } });
    expect(r.displaced.port).toBeCloseTo(Math.PI * 0.028 ** 2 * 0.15, 9);
    expect(r.portFit).toBe('straight');
    const long = sizeRectangularBox({ ...base, port: { diameter: 0.05, length: 2, count: 1 } });
    expect(long.portFit).toBe('too-long');
  });

  it('adds feet for a bottom radiator and fits it on that face', () => {
    const sd = 0.0132;
    const r = sizeRectangularBox({
      ...base,
      radiator: { sd, count: 1, xmax: 0.01, face: 'bottom' },
    });
    const d = 2 * Math.sqrt(sd / Math.PI);
    expect(r.feetHeight).toBeCloseTo(d / 4 + 0.01, 9);
    expect(radiatorClearance(d, 0.01)).toBeCloseTo(r.feetHeight!, 9);
    expect(r.external.depth).toBeGreaterThanOrEqual(r.radiatorOuterDiameter! + 0.03 - 1e-9);
  });

  it('gives the baffle step frequency', () => {
    const r = sizeRectangularBox(base);
    expect(r.baffleStep).toBeCloseTo(115 / r.external.width, 9);
  });
});
