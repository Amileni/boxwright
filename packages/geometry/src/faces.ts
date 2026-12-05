import type { BoxResult } from './rectangular.ts';

/**
 * Faces of a rectangular box and what sits behind them (DESIGN.md, section 10.13).
 *
 * Box coordinates, metres: x across the front from the left, y up from the
 * bottom, z from the front face (0) to the back (D). Face coordinates (u, v)
 * are those of the panel holes:
 *
 * - front, rear: u = x, v from the top (H − y);
 * - left, right: u = z, v from the top;
 * - bottom: u = x, v = z.
 */
export type Vec3 = [number, number, number];
export type FaceId = 'front' | 'rear' | 'bottom' | 'left' | 'right';

/** Face size (u, v), m. */
export function faceSize(face: FaceId, box: BoxResult): [number, number] {
  const { width: W, height: H, depth: D } = box.external;
  if (face === 'front' || face === 'rear') return [W, H];
  if (face === 'bottom') return [W, D];
  return [D, H];
}

/** Inward normal of a face. */
export function faceNormal(face: FaceId): Vec3 {
  switch (face) {
    case 'front':
      return [0, 0, 1];
    case 'rear':
      return [0, 0, -1];
    case 'bottom':
      return [0, 1, 0];
    case 'left':
      return [1, 0, 0];
    case 'right':
      return [-1, 0, 0];
  }
}

/** The two in-face directions of u and v, in box coordinates. */
export function faceAxes(face: FaceId): [Vec3, Vec3] {
  if (face === 'bottom')
    return [
      [1, 0, 0],
      [0, 0, 1],
    ];
  if (face === 'left' || face === 'right')
    return [
      [0, 0, 1],
      [0, -1, 0],
    ];
  return [
    [1, 0, 0],
    [0, -1, 0],
  ];
}

/** Point on a face (outer surface) at (u, v), moved `depth` inwards. */
export function facePoint(face: FaceId, box: BoxResult, u: number, v: number, depth = 0): Vec3 {
  const { width: W, height: H, depth: D } = box.external;
  const n = faceNormal(face);
  let p: Vec3;
  switch (face) {
    case 'front':
      p = [u, H - v, 0];
      break;
    case 'rear':
      p = [u, H - v, D];
      break;
    case 'bottom':
      p = [u, 0, v];
      break;
    case 'left':
      p = [0, H - v, u];
      break;
    case 'right':
      p = [W, H - v, u];
      break;
  }
  return [p[0] + n[0] * depth, p[1] + n[1] * depth, p[2] + n[2] * depth];
}

/** Something inside the box a port must not cross. */
export type Obstacle =
  | {
      kind: 'cylinder';
      /** Centre of one end, axis direction (unit), length and radius, m. */
      from: Vec3;
      axis: Vec3;
      length: number;
      radius: number;
      label: string;
    }
  | { kind: 'box'; min: Vec3; max: Vec3; label: string };

/** Distance from p to an obstacle's surface (negative inside). */
export function obstacleDistance(p: Vec3, o: Obstacle): number {
  if (o.kind === 'box') {
    const d = [0, 1, 2].map((a) => Math.max(o.min[a]! - p[a]!, p[a]! - o.max[a]!));
    const outside = Math.hypot(...d.map((x) => Math.max(0, x)));
    return outside > 0 ? outside : Math.max(...d);
  }
  const rel: Vec3 = [p[0] - o.from[0], p[1] - o.from[1], p[2] - o.from[2]];
  const along = rel[0] * o.axis[0] + rel[1] * o.axis[1] + rel[2] * o.axis[2];
  const radial = Math.hypot(
    rel[0] - along * o.axis[0],
    rel[1] - along * o.axis[1],
    rel[2] - along * o.axis[2],
  );
  const dr = radial - o.radius;
  const da = Math.max(-along, along - o.length);
  if (dr <= 0 && da <= 0) return Math.max(dr, da);
  return Math.hypot(Math.max(dr, 0), Math.max(da, 0));
}

/** Inner space of the box: walls of thickness t, optional ceiling (shelf) height. */
export interface InnerSpace {
  box: BoxResult;
  thickness: number;
  obstacles: Obstacle[];
}

/**
 * Is a sphere of radius r at p clear of the inner walls and every obstacle?
 * `through` is a wall the part goes through (a port's own face): not checked.
 */
export function isClear(space: InnerSpace, p: Vec3, r: number, through?: FaceId): boolean {
  const { width: W, height: H, depth: D } = space.box.external;
  const t = space.thickness;
  const e = 1e-9;
  if (through !== 'left' && p[0] - r < t - e) return false;
  if (through !== 'right' && p[0] + r > W - t + e) return false;
  if (through !== 'bottom' && p[1] - r < t - e) return false;
  if (p[1] + r > H - t + e) return false;
  if (through !== 'front' && p[2] - r < t - e) return false;
  if (through !== 'rear' && p[2] + r > D - t + e) return false;
  return space.obstacles.every((o) => obstacleDistance(p, o) >= r - e);
}

/** Free distance from p along dir before a wall or an obstacle, m. */
export function freeDistance(space: InnerSpace, p: Vec3, dir: Vec3, step = 0.002, max = 2): number {
  let d = 0;
  while (d < max) {
    const q: Vec3 = [
      p[0] + dir[0] * (d + step),
      p[1] + dir[1] * (d + step),
      p[2] + dir[2] * (d + step),
    ];
    if (!isClear(space, q, 0)) break;
    d += step;
  }
  return d;
}

export interface PlaceInput {
  box: BoxResult;
  thickness: number;
  face: FaceId;
  /** Outer diameter of one item (port mouth with its flange, radiator frame), m. */
  diameter: number;
  count: number;
  /** Discs already on this face (other drivers), in face coordinates. */
  avoid?: { u: number; v: number; r: number }[];
  /** Inside the box: the item's back must not open into these. */
  obstacles?: Obstacle[];
  /** Where on the face to aim, as fractions of its size. Default the centre. */
  prefer?: [number, number];
  margin?: number;
}

/**
 * Centres for `count` round items on a face: inside its inner area, clear of the
 * other discs on it, with their back opening into free space (not into a
 * midrange chamber). Items line up along the face's longer side, as close as
 * possible to the preferred point. Undefined when they do not fit.
 */
export function placeOnFace(input: PlaceInput): { u: number; v: number }[] | undefined {
  const { box, thickness: t, face, diameter, count } = input;
  const [U, V] = faceSize(face, box);
  const r = diameter / 2;
  const margin = input.margin ?? 0.012;
  const along: 'u' | 'v' = U >= V ? 'u' : 'v';
  const pitch = diameter + margin;
  const [pu, pv] = input.prefer ?? [0.5, 0.5];
  const target = { u: U * pu, v: V * pv };
  const space: InnerSpace = { box, thickness: t, obstacles: input.obstacles ?? [] };

  const ok = (u: number, v: number) => {
    if (u - r < t + margin - 1e-9 || u + r > U - t - margin + 1e-9) return false;
    if (v - r < t + margin - 1e-9 || v + r > V - t - margin + 1e-9) return false;
    if ((input.avoid ?? []).some((d) => Math.hypot(d.u - u, d.v - v) < d.r + r + margin)) {
      return false;
    }
    // Just behind the panel, the item's back must be in free air.
    const depth = t + 0.01;
    for (const [du, dv] of [
      [0, 0],
      [r, 0],
      [-r, 0],
      [0, r],
      [0, -r],
    ] as const) {
      if (!isClear(space, facePoint(face, box, u + du, v + dv, depth), 0)) return false;
    }
    return true;
  };

  const step = 0.01;
  // Along the longer side first; across it if they do not fit that way.
  const orders: ('u' | 'v')[] = count > 1 ? [along, along === 'u' ? 'v' : 'u'] : [along];
  for (const axis of orders) {
    const line = (u: number, v: number) =>
      Array.from({ length: count }, (_, i) => {
        const o = (i - (count - 1) / 2) * pitch;
        return axis === 'u' ? { u: u + o, v } : { u, v: v + o };
      });
    let best: { u: number; v: number; d: number } | undefined;
    for (let u = r + t; u <= U - r - t + 1e-9; u += step) {
      for (let v = r + t; v <= V - r - t + 1e-9; v += step) {
        if (!line(u, v).every((p) => ok(p.u, p.v))) continue;
        const d = Math.hypot(u - target.u, v - target.v);
        if (!best || d < best.d) best = { u, v, d };
      }
    }
    if (best) return line(best.u, best.v);
  }
  return undefined;
}
