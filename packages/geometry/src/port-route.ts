import type { BoxResult } from './rectangular.ts';

/**
 * Route of a round port inside a rectangular box (DESIGN.md, section 10.7).
 *
 * Box coordinates, metres: x across the front from the left, y up from the
 * bottom of the box, z from the front face (0) to the back (D). The port starts
 * on the outside of its flange (z = −flange thickness) and runs along +z.
 */
export type Vec3 = [number, number, number];
export type RouteKind = 'straight' | 'L' | 'U';
export type BendDirection = 'up' | 'down' | 'left' | 'right';

export interface PortGeometry {
  /** Bore radius, m. */
  throatRadius: number;
  /** Round-over radius of both mouths, m (0 = straight tube). */
  flare: number;
  /** Wall thickness of the printed tube, m. */
  wall: number;
  /** Flange on the outside of the baffle: radial width and thickness, m. */
  flangeWidth: number;
  flangeThickness: number;
}

export interface RouteInput {
  box: BoxResult;
  thickness: number;
  /** Port centre on the front: from the left and from the top of the box, m. */
  entry: { x: number; y: number };
  /** Centreline length, flange included, m. */
  length: number;
  port: PortGeometry;
  /** Driver basket and magnet seen as a cylinder from the front, m. */
  driver?: { x: number; y: number; radius: number; depth: number };
  /** Top of the space the port may use, from the bottom of the box (a chamber shelf), m. */
  ceiling?: number;
}

export interface Leg {
  dir: Vec3;
  length: number;
}

export interface PortRoute {
  kind: RouteKind;
  fits: boolean;
  direction?: BendDirection;
  /** Straight legs; consecutive legs are joined by 90° bends of `bendRadius`. */
  legs: Leg[];
  bendRadius: number;
  start: Vec3;
  mouth: Vec3;
  mouthDir: Vec3;
  /** Free space in front of the inner mouth, m. */
  clearance: number;
  /** Diameter of the hole to cut in the baffle, m. */
  baffleHole: number;
  reason?: string;
}

const DIRS: Record<BendDirection, Vec3> = {
  up: [0, 1, 0],
  down: [0, -1, 0],
  left: [-1, 0, 0],
  right: [1, 0, 0],
};
const Z: Vec3 = [0, 0, 1];
const BACK: Vec3 = [0, 0, -1];

const add = (a: Vec3, b: Vec3, k = 1): Vec3 => [a[0] + b[0] * k, a[1] + b[1] * k, a[2] + b[2] * k];

/** Points along the centreline, every `step` metres, with their tangent. */
export function sampleRoute(route: Pick<PortRoute, 'legs' | 'bendRadius' | 'start'>, step = 0.002) {
  const out: { s: number; p: Vec3; t: Vec3 }[] = [];
  let p = route.start;
  let s = 0;
  route.legs.forEach((leg, i) => {
    // Zero-length legs (a mouth right after a bend) add no point.
    const n = leg.length > 1e-9 ? Math.max(1, Math.ceil(leg.length / step)) : 0;
    for (let k = 0; k < n; k++) {
      out.push({
        s: s + (leg.length * k) / n,
        p: add(p, leg.dir, (leg.length * k) / n),
        t: leg.dir,
      });
    }
    p = add(p, leg.dir, leg.length);
    s += leg.length;
    const next = route.legs[i + 1];
    if (next) {
      // Quarter circle from leg.dir to next.dir.
      const R = route.bendRadius;
      const centre = add(p, next.dir, R);
      const m = Math.max(4, Math.ceil(((Math.PI / 2) * R) / step));
      for (let k = 0; k < m; k++) {
        const a = ((Math.PI / 2) * k) / m;
        const q = add(add(centre, next.dir, -R * Math.cos(a)), leg.dir, R * Math.sin(a));
        const t = add([0, 0, 0], leg.dir, Math.cos(a));
        out.push({ s: s + R * a, p: q, t: add(t, next.dir, Math.sin(a)) });
      }
      p = add(centre, leg.dir, R);
      s += (Math.PI / 2) * R;
    }
  });
  out.push({ s, p, t: route.legs.at(-1)!.dir });
  return out;
}

/** Plan the simplest route that fits: straight, then one bend (L), then two (U). */
export function planPortRoute(input: RouteInput): PortRoute {
  const { box, thickness: t, port } = input;
  const { width: W, height: H, depth: D } = box.external;
  // Inner top of the port's compartment, from the bottom.
  const top = input.ceiling ?? H - t;
  const ro = port.throatRadius + port.wall;
  const mouthR = port.throatRadius + port.flare;
  const mouthOuter = mouthR + port.wall;
  const clearanceNeeded = Math.max(2 * mouthR, 0.02);
  const gap = 0.003;
  const R = 2 * ro; // centreline bend radius: one outer diameter
  const z0 = -port.flangeThickness;
  const start: Vec3 = [input.entry.x, H - input.entry.y, z0];
  const L = input.length;
  const baffleHole = 2 * (flaredOuter(port, port.flangeThickness, L) + 0.0005);

  // Room from the port axis to each inner wall, for a body of radius r.
  const room = (d: BendDirection, r: number) => {
    const [x, y] = [start[0], start[1]];
    if (d === 'up') return top - y - r;
    if (d === 'down') return y - t - r;
    if (d === 'left') return x - t - r;
    return W - t - x - r;
  };
  const inner = (z: number) => D - t - z;

  const collides = (route: Pick<PortRoute, 'legs' | 'bendRadius' | 'start'>) => {
    const dr = input.driver;
    for (const { p } of sampleRoute(route, 0.005)) {
      // Inside the box, against the walls.
      if (p[2] > t) {
        if (p[0] - ro < t - 1e-9 || p[0] + ro > W - t + 1e-9) return true;
        if (p[1] - ro < t - 1e-9 || p[1] + ro > top + 1e-9) return true;
        if (p[2] + ro > D - t + 1e-9) return true;
      }
      if (dr) {
        const dx = p[0] - dr.x;
        const dy = p[1] - (H - dr.y);
        if (p[2] < dr.depth + ro && Math.hypot(dx, dy) < dr.radius + ro) return true;
      }
    }
    return false;
  };

  const make = (kind: RouteKind, legs: Leg[], direction?: BendDirection): PortRoute => {
    const samples = sampleRoute({ legs, bendRadius: R, start });
    const last = samples.at(-1)!;
    const mouthDir = legs.at(-1)!.dir;
    // Distance from the mouth to the wall it faces.
    let clearance: number;
    if (mouthDir[2] === 1) clearance = inner(last.p[2]);
    else if (mouthDir[2] === -1) clearance = last.p[2] - t;
    else if (mouthDir[1] === 1) clearance = top - last.p[1];
    else if (mouthDir[1] === -1) clearance = last.p[1] - t;
    else if (mouthDir[0] === -1) clearance = last.p[0] - t;
    else clearance = W - t - last.p[0];
    const route: PortRoute = {
      kind,
      fits: true,
      legs,
      bendRadius: R,
      start,
      mouth: last.p,
      mouthDir,
      clearance,
      baffleHole,
      ...(direction ? { direction } : {}),
    };
    if (clearance < clearanceNeeded - 1e-6) {
      route.fits = false;
      route.reason = `Only ${Math.round(clearance * 1000)} mm in front of the inner mouth; ${Math.round(clearanceNeeded * 1000)} mm needed.`;
    } else if (collides(route)) {
      route.fits = false;
      route.reason = 'The port would hit a wall or the driver.';
    }
    return route;
  };

  // 1. Straight.
  const straight = make('straight', [{ dir: Z, length: L }]);
  if (straight.fits) return straight;

  const candidates: PortRoute[] = [];
  // Longest first leg that leaves room for the bend before the back wall.
  const aMax = D - t - gap - R - ro - z0;
  for (const d of ['up', 'down', 'left', 'right'] as BendDirection[]) {
    const dir = DIRS[d];
    // 2. One bend: the first leg as long as possible, shorter when the whole
    // port is shorter than the depth plus the bend.
    const a = Math.min(aMax, L - (Math.PI / 2) * R);
    const b = L - a - (Math.PI / 2) * R;
    if (a > t - z0 && b >= -1e-9 && room(d, mouthOuter) >= R + b + clearanceNeeded - 1e-9) {
      const r = make(
        'L',
        [
          { dir: Z, length: a },
          { dir, length: Math.max(0, b) },
        ],
        d,
      );
      if (r.fits) candidates.push(r);
    }
  }
  if (candidates.length) return best(candidates);

  for (const d of ['up', 'down', 'left', 'right'] as BendDirection[]) {
    const dir = DIRS[d];
    // 3. Two bends, back towards the front; the middle leg takes what the
    // third cannot without blocking the mouth.
    const zEnd = aMax + z0; // z of the third leg's start
    const eMax = zEnd - t - clearanceNeeded;
    let c = Math.max(0, L - aMax - Math.PI * R - Math.max(0, eMax));
    const e = L - aMax - Math.PI * R - c;
    if (e < 0) c = Math.max(0, c + e);
    const eFinal = L - aMax - Math.PI * R - c;
    if (eFinal < 0 || aMax <= t - z0) continue;
    if (room(d, ro) < 2 * R + c - 1e-9) continue;
    const r = make(
      'U',
      [
        { dir: Z, length: aMax },
        { dir, length: c },
        { dir: BACK, length: eFinal },
      ],
      d,
    );
    if (r.fits) candidates.push(r);
  }
  if (candidates.length) return best(candidates);

  return {
    ...straight,
    fits: false,
    reason:
      'The port is too long for this box, even folded. Use a larger box, a wider port with a lower air speed limit, or a passive radiator.',
  };
}

function best(routes: PortRoute[]): PortRoute {
  return routes.reduce((a, b) => (b.clearance > a.clearance ? b : a));
}

/** Outer radius of the printed tube at distance s along the centreline. */
export function flaredOuter(port: PortGeometry, s: number, length: number): number {
  const rf = Math.min(port.flare, length / 2);
  const d = Math.min(s, length - s);
  const inner =
    rf <= 0 || d >= rf
      ? port.throatRadius
      : port.throatRadius + rf - Math.sqrt(rf * rf - (rf - d) ** 2);
  return inner + port.wall;
}
