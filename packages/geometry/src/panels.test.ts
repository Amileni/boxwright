import { describe, expect, it } from 'vitest';
import { baffleLayout, boxPanels, sizeRectangularBox } from './index.ts';

const driver = {
  outerDiameter: 0.17,
  cutoutDiameter: 0.146,
  depth: 0.078,
  displacementVolume: 0.0006,
};
const t = 0.018;
const box = sizeRectangularBox({ netVolume: 0.02, thickness: t, driver });
const base = { box, thickness: t, driverOuter: 0.17, driverCutout: 0.146 };

describe('panels', () => {
  it('butt joints give the right internal volume', () => {
    const p = boxPanels({ ...base, joinery: 'butt' });
    const get = (id: string) => p.find((x) => x.id === id)!;
    // Internal width between the sides = top width; internal depth = side width.
    expect(get('top').width).toBeCloseTo(box.internal.width, 9);
    expect(get('left').width).toBeCloseTo(box.internal.depth, 9);
    expect(get('left').height).toBeCloseTo(box.external.height, 9);
    expect(get('front').width).toBeCloseTo(box.external.width, 9);
    expect(p).toHaveLength(6);
  });

  it('mitre joints use full outside sizes with bevels', () => {
    const p = boxPanels({ ...base, joinery: 'mitre' });
    expect(p.find((x) => x.id === 'left')!.width).toBeCloseTo(box.external.depth, 9);
    expect(p.every((x) => x.bevelled)).toBe(true);
  });

  it('cuts the driver hole in the front, inside the panel', () => {
    const front = boxPanels({ ...base, joinery: 'butt' }).find((x) => x.id === 'front')!;
    const hole = front.holes.find((h) => h.kind === 'driver')!;
    expect(hole.diameter).toBe(0.146);
    expect(hole.u - hole.diameter / 2).toBeGreaterThan(0);
    expect(hole.u + hole.diameter / 2).toBeLessThan(front.width);
    expect(hole.v - hole.diameter / 2).toBeGreaterThan(0);
  });

  it('places two radiators side by side on the bottom', () => {
    const b = sizeRectangularBox({
      netVolume: 0.02,
      thickness: t,
      driver,
      radiator: { sd: 0.0132, count: 2, face: 'bottom' },
    });
    const layout = baffleLayout({
      ...base,
      box: b,
      radiator: { outerDiameter: b.radiatorOuterDiameter!, count: 2, face: 'bottom' },
    });
    expect(layout.radiators).toHaveLength(2);
    const bottom = boxPanels({
      ...base,
      box: b,
      joinery: 'butt',
      radiator: { outerDiameter: b.radiatorOuterDiameter!, count: 2, face: 'bottom' },
    }).find((x) => x.id === 'bottom')!;
    for (const h of bottom.holes) {
      expect(h.u - h.diameter / 2).toBeGreaterThan(-1e-9);
      expect(h.u + h.diameter / 2).toBeLessThan(bottom.width + 1e-9);
    }
  });
});
