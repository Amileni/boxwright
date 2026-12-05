import { describe, expect, it } from 'vitest';
import {
  isWatertight,
  meshBounds,
  meshVolume,
  planPortRoute,
  portMesh,
  printParts,
  sampleRoute,
  sizeRectangularBox,
  toStl,
  type PortGeometry,
} from './index.ts';

const driver = {
  outerDiameter: 0.15,
  cutoutDiameter: 0.122,
  depth: 0.074,
  displacementVolume: 0.0005,
};
const t = 0.018;
const port: PortGeometry = {
  throatRadius: 0.025,
  flare: 0.012,
  wall: 0.0024,
  flangeWidth: 0.008,
  flangeThickness: 0.003,
};
const box = sizeRectangularBox({
  netVolume: 0.012,
  thickness: t,
  driver,
  ratios: { width: 0.75, height: 1.25, depth: 1 },
});
const entry = { x: box.external.width / 2, y: box.external.height - 0.06 };
const drv = { x: box.external.width / 2, y: 0.12, radius: 0.061, depth: 0.074 };

describe('port route', () => {
  it('stays straight when the port is short', () => {
    const r = planPortRoute({ box, thickness: t, entry, length: 0.12, port, driver: drv });
    expect(r.kind).toBe('straight');
    expect(r.fits).toBe(true);
  });

  it('bends once when the port is longer than the box depth', () => {
    const r = planPortRoute({
      box,
      thickness: t,
      entry,
      length: box.internal.depth + 0.08,
      port,
      driver: drv,
    });
    expect(r.kind).toBe('L');
    expect(r.fits).toBe(true);
    expect(r.clearance).toBeGreaterThanOrEqual(2 * (port.throatRadius + port.flare) - 1e-9);
  });

  it('folds twice for a much longer port', () => {
    const r = planPortRoute({ box, thickness: t, entry, length: 0.38, port, driver: drv });
    expect(r.kind).toBe('U');
    expect(r.fits).toBe(true);
    expect(r.mouthDir).toEqual([0, 0, -1]);
  });

  it('never routes the port into the driver magnet', () => {
    // Folded up, a 45 cm port would end on the magnet; nothing else has room.
    const r = planPortRoute({ box, thickness: t, entry, length: 0.45, port, driver: drv });
    expect(r.fits).toBe(false);
    const free = planPortRoute({ box, thickness: t, entry, length: 0.45, port });
    expect(free.fits).toBe(true);
  });

  it('keeps the centreline length', () => {
    const L = box.internal.depth + 0.08;
    const r = planPortRoute({ box, thickness: t, entry, length: L, port, driver: drv });
    expect(sampleRoute(r).at(-1)!.s).toBeCloseTo(L, 6);
  });

  it('says when nothing fits', () => {
    const r = planPortRoute({ box, thickness: t, entry, length: 3, port, driver: drv });
    expect(r.fits).toBe(false);
    expect(r.reason).toMatch(/too long/);
  });
});

describe('port mesh and STL', () => {
  const straight = planPortRoute({
    box,
    thickness: t,
    entry,
    length: 0.12,
    port: { ...port, flare: 0 },
    driver: drv,
  });
  const bent = planPortRoute({
    box,
    thickness: t,
    entry,
    length: box.internal.depth + 0.08,
    port,
    driver: drv,
  });

  it('is watertight, straight or bent', () => {
    expect(isWatertight(portMesh(straight, { ...port, flare: 0 }))).toBe(true);
    expect(isWatertight(portMesh(bent, port))).toBe(true);
  });

  it('has the volume of the tube wall plus the flange', () => {
    const p = { ...port, flare: 0 };
    const mesh = portMesh(straight, p, 96);
    const ro = p.throatRadius + p.wall;
    const tube = Math.PI * (ro ** 2 - p.throatRadius ** 2) * 0.12;
    const flange = Math.PI * ((ro + p.flangeWidth) ** 2 - ro ** 2) * p.flangeThickness;
    expect(meshVolume(mesh)).toBeGreaterThan(0);
    expect(meshVolume(mesh) / (tube + flange)).toBeCloseTo(1, 1);
  });

  it('writes a binary STL in millimetres, flange on the plate', () => {
    const mesh = portMesh(bent, port);
    const stl = toStl(mesh);
    const view = new DataView(stl);
    const tris = view.getUint32(80, true);
    expect(tris).toBe(mesh.indices.length / 3);
    expect(stl.byteLength).toBe(84 + tris * 50);
    const b = meshBounds(mesh);
    expect((b.max[2] - b.min[2]) * 1000).toBeGreaterThan(50);
  });
});

describe('printing in parts', () => {
  const route = planPortRoute({
    box,
    thickness: t,
    entry,
    length: box.internal.depth + 0.08,
    port,
    driver: drv,
  });

  it('keeps one part when it fits the printer', () => {
    expect(printParts(route, port, 1)).toHaveLength(1);
  });

  it('splits a tall port in two watertight parts with a socket', () => {
    const whole = printParts(route, port, 1)[0]!;
    const parts = printParts(route, port, whole.size[2] - 0.01);
    expect(parts).toHaveLength(2);
    for (const p of parts) {
      expect(isWatertight(p.mesh)).toBe(true);
      expect(meshVolume(p.mesh)).toBeGreaterThan(0);
    }
    expect(parts[0]!.size[2]).toBeLessThan(whole.size[2]);
    expect(parts[1]!.size[2]).toBeLessThan(whole.size[2]);
    // The socket is wider than the tube that slides in.
    expect(parts[0]!.size[0]).toBeGreaterThan(2 * (port.throatRadius + port.wall));
  });
});
