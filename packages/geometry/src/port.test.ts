import { describe, expect, it } from 'vitest';
import {
  faceNormal,
  faceSize,
  obstacleDistance,
  isWatertight,
  placeOnFace,
  meshBounds,
  meshVolume,
  planPortRoute,
  portMesh,
  printParts,
  sampleRoute,
  sizeRectangularBox,
  toStl,
  type Obstacle,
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
const entry = { u: box.external.width / 2, v: box.external.height - 0.06 };
const H = box.external.height;
const woofer: Obstacle = {
  kind: 'cylinder',
  from: [box.external.width / 2, H - 0.12, 0],
  axis: [0, 0, 1],
  length: 0.074,
  radius: 0.061,
  label: 'woofer',
};
const drv = [woofer];

describe('port route', () => {
  it('stays straight when the port is short', () => {
    const r = planPortRoute({ box, thickness: t, entry, length: 0.12, port, obstacles: drv });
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
      obstacles: drv,
    });
    expect(r.kind).toBe('L');
    expect(r.fits).toBe(true);
    expect(r.clearance).toBeGreaterThanOrEqual(2 * (port.throatRadius + port.flare) - 1e-9);
  });

  it('folds a much longer port, with as few bends as it can', () => {
    const r = planPortRoute({ box, thickness: t, entry, length: 0.38, port, obstacles: drv });
    expect(r.fits).toBe(true);
    expect(r.bends).toBeGreaterThanOrEqual(1);
    expect(r.bends).toBeLessThanOrEqual(2);
  });

  it('never routes the port into the driver magnet', () => {
    for (const length of [0.3, 0.38, 0.45]) {
      const r = planPortRoute({ box, thickness: t, entry, length, port, obstacles: drv });
      if (!r.fits) continue;
      const ro = port.throatRadius + port.wall;
      for (const s of sampleRoute(r, 0.005)) {
        expect(obstacleDistance(s.p, woofer)).toBeGreaterThanOrEqual(ro - 1e-6);
      }
    }
  });

  it('keeps the centreline length', () => {
    const L = box.internal.depth + 0.08;
    const r = planPortRoute({ box, thickness: t, entry, length: L, port, obstacles: drv });
    expect(sampleRoute(r).at(-1)!.s).toBeCloseTo(L, 6);
  });

  it('says when nothing fits', () => {
    const r = planPortRoute({ box, thickness: t, entry, length: 3, port, obstacles: drv });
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
    obstacles: drv,
  });
  const bent = planPortRoute({
    box,
    thickness: t,
    entry,
    length: box.internal.depth + 0.08,
    port,
    obstacles: drv,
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
    obstacles: drv,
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

describe('ports on any face', () => {
  it('starts on its face and runs inwards', () => {
    for (const face of ['rear', 'bottom', 'left', 'right'] as const) {
      const [U, V] = faceSize(face, box);
      const r = planPortRoute({
        box,
        thickness: t,
        face,
        entry: { u: U / 2, v: V / 2 },
        length: 0.08,
        port,
      });
      expect([face, r.kind, r.fits]).toEqual([face, 'straight', true]);
      const n = faceNormal(face);
      const s = sampleRoute(r);
      const d = [0, 1, 2].map((a) => s.at(-1)!.p[a]! - s[0]!.p[a]!);
      expect(d[0]! * n[0] + d[1]! * n[1] + d[2]! * n[2]).toBeCloseTo(0.08, 6);
    }
  });

  it('places items on a face clear of the drivers and of the chamber', () => {
    const chamber: Obstacle = {
      kind: 'box',
      min: [t, H - 0.15, t],
      max: [box.external.width - t, H - t, box.external.depth - t],
      label: 'chamber',
    };
    const onRear = placeOnFace({
      box,
      thickness: t,
      face: 'rear',
      diameter: 0.06,
      count: 1,
      obstacles: [chamber],
    })!;
    // Below the chamber, which takes the top 15 cm.
    expect(onRear[0]!.v).toBeGreaterThan(0.15 + 0.03);
    const onFront = placeOnFace({
      box,
      thickness: t,
      face: 'front',
      diameter: 0.06,
      count: 2,
      avoid: [{ u: box.external.width / 2, v: 0.12, r: 0.075 }],
    })!;
    for (const p of onFront) {
      expect(Math.hypot(p.u - box.external.width / 2, p.v - 0.12)).toBeGreaterThan(0.075 + 0.03);
    }
  });

  it('turns a printed part flange-down whatever its face', () => {
    const r = planPortRoute({
      box,
      thickness: t,
      face: 'left',
      entry: { u: box.external.depth / 2, v: H / 2 },
      length: 0.08,
      port,
    });
    const [part] = printParts(r, port, 1);
    const b = meshBounds(part!.mesh);
    // Standing on its flange: the long axis is z.
    expect(b.max[2] - b.min[2]).toBeGreaterThan(0.07);
  });
});
