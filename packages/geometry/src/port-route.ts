import {
  faceAxes,
  faceNormal,
  facePoint,
  freeDistance,
  isClear,
  type FaceId,
  type InnerSpace,
  type Obstacle,
  type Vec3,
} from './faces.ts';
import type { BoxResult } from './rectangular.ts';

/**
 * Route of a round port inside a rectangular box (DESIGN.md, sections 10.7 and
 * 10.13). The port starts on the outside of its face (flange, if any) and runs
 * inwards; when it is longer than the room in front of it, it bends: once (L),
 * twice back towards its face (U), or twice sideways and on (Z). Every route is
 * checked against the walls and the obstacles (drivers, midrange chamber), and
 * the inner mouth must keep free air in front of it.
 */
export type { Vec3 } from './faces.ts';
export type RouteKind = 'straight' | 'L' | 'U' | 'Z';
export type BendDirection = 'up' | 'down' | 'left' | 'right' | 'u+' | 'u-' | 'v+' | 'v-';

export interface PortGeometry {
  /** Bore radius, m. */
  throatRadius: number;
  /** Round-over radius of both mouths, m (0 = straight tube). */
  flare: number;
  /** Wall thickness of the tube, m. */
  wall: number;
  /** Flange on the outside of the panel: radial width and thickness, m (0 for a plain tube). */
  flangeWidth: number;
  flangeThickness: number;
}

export interface RouteInput {
  box: BoxResult;
  thickness: number;
  /** Face the port opens on. Default front. */
  face?: FaceId;
  /** Port centre on its face, face coordinates (see faces.ts), m. */
  entry: { u: number; v: number };
  /** Centreline length, flange included, m. */
  length: number;
  port: PortGeometry;
  obstacles?: Obstacle[];
}

export interface Leg {
  dir: Vec3;
  length: number;
}

export interface PortRoute {
  kind: RouteKind;
  /** Number of 90° bends. */
  bends: number;
  fits: boolean;
  face: FaceId;
  direction?: BendDirection;
  /** Straight legs; consecutive legs are joined by 90° bends of `bendRadius`. */
  legs: Leg[];
  bendRadius: number;
  start: Vec3;
  mouth: Vec3;
  mouthDir: Vec3;
  /** Free space in front of the inner mouth, m. */
  clearance: number;
  /** Diameter of the hole to cut in the panel, m. */
  baffleHole: number;
  reason?: string;
}

const add = (a: Vec3, b: Vec3, k = 1): Vec3 => [a[0] + b[0] * k, a[1] + b[1] * k, a[2] + b[2] * k];
const neg = (a: Vec3): Vec3 => [-a[0], -a[1], -a[2]];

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

/** Bend directions in the plane of a face, with the names shown to the user. */
function bendDirections(face: FaceId): { dir: Vec3; name: BendDirection }[] {
  const [a, b] = faceAxes(face);
  const named = (d: Vec3, fallback: BendDirection): BendDirection => {
    if (d[1] === 1) return 'up';
    if (d[1] === -1) return 'down';
    if (d[0] === -1) return 'left';
    if (d[0] === 1) return 'right';
    return fallback;
  };
  return [
    { dir: neg(b), name: named(neg(b), 'v-') },
    { dir: b, name: named(b, 'v+') },
    { dir: a, name: named(a, 'u+') },
    { dir: neg(a), name: named(neg(a), 'u-') },
  ];
}

/**
 * Plan the route with the fewest bends that fits: straight, then one bend (L),
 * then two (U back towards the face, or Z sideways and on); among routes with
 * as many bends, the one with the most free air in front of the inner mouth.
 */
export function planPortRoute(input: RouteInput): PortRoute {
  const { box, thickness: t, port } = input;
  const face = input.face ?? 'front';
  const n = faceNormal(face);
  const ro = port.throatRadius + port.wall;
  const mouthR = port.throatRadius + port.flare;
  const clearanceNeeded = Math.max(2 * mouthR, 0.02);
  const R = 2 * ro; // centreline bend radius: one outer diameter
  const z0 = -port.flangeThickness;
  const start = facePoint(face, box, input.entry.u, input.entry.v, z0);
  const L = input.length;
  const baffleHole = 2 * (flaredOuter(port, port.flangeThickness, L) + 0.0005);
  const space: InnerSpace = { box, thickness: t, obstacles: input.obstacles ?? [] };
  // Room straight in from the face, for the tube body.
  const inward = freeDistance(space, facePoint(face, box, input.entry.u, input.entry.v, t), n) + t;

  const collides = (route: Pick<PortRoute, 'legs' | 'bendRadius' | 'start'>) => {
    for (const { p, s } of sampleRoute(route, 0.005)) {
      // Inside the panel the port is in the hole; check from the inner face on.
      if (s < t - z0 + 0.002) continue;
      // Near its own face the tube is in its hole; it may not touch that wall
      // anywhere else (a U coming back), which the mouth clearance checks.
      if (!isClear(space, p, ro, s < t - z0 + ro + R ? face : undefined)) return true;
    }
    return false;
  };

  const make = (kind: RouteKind, legs: Leg[], direction?: BendDirection): PortRoute => {
    const samples = sampleRoute({ legs, bendRadius: R, start });
    const last = samples.at(-1)!;
    const mouthDir = legs.at(-1)!.dir;
    // Only whether there is enough room matters: stop looking a bit beyond.
    const clearance = freeDistance(space, last.p, mouthDir, 0.002, clearanceNeeded + 0.2);
    const route: PortRoute = {
      kind,
      bends: legs.length - 1,
      fits: true,
      face,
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
      route.reason = 'The port would hit a wall, a driver or the midrange chamber.';
    }
    return route;
  };
  const best = (routes: PortRoute[]) =>
    routes.reduce((a, b) => (b.clearance > a.clearance ? b : a));

  // 1. Straight.
  const straight = make('straight', [{ dir: n, length: L }]);
  if (straight.fits) return straight;

  // First leg: as long as the room allows before a bend, else shorter.
  const aMax = inward - z0 - R - ro - 0.003;
  const firsts = (need: number) =>
    [aMax, Math.min(aMax, need), ...[0.85, 0.7, 0.55, 0.4, 0.25].map((k) => aMax * k)].filter(
      (a, i, all) => a > t - z0 + 0.01 && all.indexOf(a) === i,
    );
  const dirs = bendDirections(face);

  // 2. One bend.
  const ls: PortRoute[] = [];
  for (const { dir, name } of dirs) {
    for (const a of firsts(L - (Math.PI / 2) * R)) {
      const b = L - a - (Math.PI / 2) * R;
      if (b < -1e-9) continue;
      const r = make(
        'L',
        [
          { dir: n, length: a },
          { dir, length: Math.max(0, b) },
        ],
        name,
      );
      if (r.fits) ls.push(r);
    }
  }
  if (ls.length) return best(ls);

  // 3. Two bends: back towards the face (U), or sideways then on inwards (Z).
  const twos: PortRoute[] = [];
  for (const { dir, name } of dirs) {
    for (const a of firsts(L)) {
      const rest = L - a - Math.PI * R;
      if (rest < 0) continue;
      // U: the middle leg takes what the last one cannot without blocking the mouth.
      const eMax = Math.max(0, a + z0 - t - clearanceNeeded);
      for (const share of [0, 0.5, 1]) {
        const e = Math.min(eMax, rest * (1 - share));
        const c = rest - e;
        if (c < 0) continue;
        const u = make(
          'U',
          [
            { dir: n, length: a },
            { dir, length: c },
            { dir: neg(n), length: e },
          ],
          name,
        );
        if (u.fits) twos.push(u);
      }
      // Z: a short side step, then on inwards.
      for (const c of [0, rest / 3, rest / 2]) {
        const e = rest - c;
        const z = make(
          'Z',
          [
            { dir: n, length: a },
            { dir, length: c },
            { dir: n, length: e },
          ],
          name,
        );
        if (z.fits) twos.push(z);
      }
    }
  }
  if (twos.length) return best(twos);

  return {
    ...straight,
    fits: false,
    reason:
      'The port is too long for this box, even folded. Use a larger box, a wider port with a lower air speed limit, or a passive radiator.',
  };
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
