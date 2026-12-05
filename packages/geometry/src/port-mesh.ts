import {
  flaredOuter,
  sampleRoute,
  type PortGeometry,
  type PortRoute,
  type Vec3,
} from './port-route.ts';

/**
 * Printable mesh of a port (DESIGN.md, section 10.7): a tube swept along the
 * route, flared at both mouths, with a flange on the outside of the baffle.
 * Watertight; box coordinates in metres.
 */
export interface Mesh {
  positions: number[];
  /** Triangles as vertex indices, counter-clockwise seen from outside. */
  indices: number[];
}

const cross = (a: Vec3, b: Vec3): Vec3 => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
];
const norm = (a: Vec3): Vec3 => {
  const l = Math.hypot(a[0], a[1], a[2]);
  return [a[0] / l, a[1] / l, a[2] / l];
};
const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

/** Rotate v about a unit axis by angle (Rodrigues). */
function rotate(v: Vec3, axis: Vec3, angle: number): Vec3 {
  const c = Math.cos(angle);
  const s = Math.sin(angle);
  const k = cross(axis, v);
  const d = dot(axis, v) * (1 - c);
  return [
    v[0] * c + k[0] * s + axis[0] * d,
    v[1] * c + k[1] * s + axis[1] * d,
    v[2] * c + k[2] * s + axis[2] * d,
  ];
}

export interface PortMeshOptions {
  segments?: number;
  /** Part of the centreline to mesh, m (for ports printed in several parts). */
  from?: number;
  to?: number;
  /** Socket at the end of the part: the next part slides in. */
  socket?: { length: number; clearance: number };
}

export function portMesh(
  route: Pick<PortRoute, 'legs' | 'bendRadius' | 'start'>,
  port: PortGeometry,
  options: PortMeshOptions | number = {},
): Mesh {
  const opts = typeof options === 'number' ? { segments: options } : options;
  const segments = opts.segments ?? 48;
  const samples = sampleRoute(route, 0.002);
  const length = samples.at(-1)!.s;
  const from = opts.from ?? 0;
  const to = opts.to ?? length;
  const flangeR = port.throatRadius + port.flare + port.wall + port.flangeWidth;
  const outerTube = port.throatRadius + port.wall;

  // Stations along the tube: (sample, inner radius, outer radius). The flange and
  // the socket are steps in the radii.
  interface Station {
    p: Vec3;
    t: Vec3;
    ri: number;
    ro: number;
  }
  const stations: Station[] = [];
  const innerAt = (x: number) => flaredOuter(port, x, length) - port.wall;
  const flanged = from <= 1e-9;
  for (const smp of samples) {
    if (smp.s < from - 1e-9 || smp.s > to + 1e-9) continue;
    const ri = innerAt(smp.s);
    const inFlange = flanged && smp.s < port.flangeThickness - 1e-9;
    stations.push({ p: smp.p, t: norm(smp.t), ri, ro: inFlange ? flangeR : ri + port.wall });
  }
  if (flanged) {
    // Exact flange end: one station with the flange radius, one with the tube radius.
    const fi = stations.findIndex((st) => st.ro !== flangeR);
    if (fi > 0) {
      const s0 = stations[fi]!;
      stations.splice(fi, 0, { ...s0, ro: flangeR });
    }
  }
  if (opts.socket) {
    // A sleeve around the start of the next part: bore widens to its outside
    // diameter plus a clearance, over the socket length.
    const ri = outerTube + opts.socket.clearance;
    const ro = ri + port.wall;
    const last = stations.at(-1)!;
    stations.push({ ...last, ri, ro });
    for (const smp of samples) {
      if (smp.s > to + 1e-9 && smp.s <= to + opts.socket.length + 1e-9) {
        stations.push({ p: smp.p, t: norm(smp.t), ri, ro });
      }
    }
  }

  // Rotation-minimising frames.
  let n: Vec3 = Math.abs(stations[0]!.t[0]) < 0.9 ? [1, 0, 0] : [0, 1, 0];
  n = norm(cross(cross(stations[0]!.t, n), stations[0]!.t));
  const frames: { n: Vec3; b: Vec3 }[] = [];
  stations.forEach((st, i) => {
    if (i > 0) {
      const prev = stations[i - 1]!.t;
      const axis = cross(prev, st.t);
      const sin = Math.hypot(...axis);
      if (sin > 1e-9) n = rotate(n, norm(axis), Math.atan2(sin, dot(prev, st.t)));
    }
    frames.push({ n, b: cross(st.t, n) });
  });

  const positions: number[] = [];
  const indices: number[] = [];
  const ring = (st: Station, f: { n: Vec3; b: Vec3 }, r: number) => {
    const first = positions.length / 3;
    for (let k = 0; k < segments; k++) {
      const a = (2 * Math.PI * k) / segments;
      const c = Math.cos(a) * r;
      const s = Math.sin(a) * r;
      positions.push(
        st.p[0] + f.n[0] * c + f.b[0] * s,
        st.p[1] + f.n[1] * c + f.b[1] * s,
        st.p[2] + f.n[2] * c + f.b[2] * s,
      );
    }
    return first;
  };
  const inner = stations.map((st, i) => ring(st, frames[i]!, st.ri));
  const outer = stations.map((st, i) => ring(st, frames[i]!, st.ro));

  const quad = (a: number, b: number, c: number, d: number) => indices.push(a, b, c, a, c, d);
  for (let i = 0; i + 1 < stations.length; i++) {
    for (let k = 0; k < segments; k++) {
      const k2 = (k + 1) % segments;
      // Outer surface faces outwards, inner surface faces the bore.
      quad(outer[i]! + k, outer[i]! + k2, outer[i + 1]! + k2, outer[i + 1]! + k);
      quad(inner[i]! + k, inner[i + 1]! + k, inner[i + 1]! + k2, inner[i]! + k2);
    }
  }
  // End caps (annuli) at both mouths.
  const last = stations.length - 1;
  for (let k = 0; k < segments; k++) {
    const k2 = (k + 1) % segments;
    quad(inner[0]! + k, inner[0]! + k2, outer[0]! + k2, outer[0]! + k);
    quad(inner[last]! + k, outer[last]! + k, outer[last]! + k2, inner[last]! + k2);
  }
  return { positions, indices };
}

/** Signed volume of a closed mesh, m³ (positive when faces point outwards). */
export function meshVolume(mesh: Mesh): number {
  const p = mesh.positions;
  let v = 0;
  for (let i = 0; i < mesh.indices.length; i += 3) {
    const [a, b, c] = [mesh.indices[i]! * 3, mesh.indices[i + 1]! * 3, mesh.indices[i + 2]! * 3];
    v +=
      (p[a]! * (p[b + 1]! * p[c + 2]! - p[b + 2]! * p[c + 1]!) -
        p[a + 1]! * (p[b]! * p[c + 2]! - p[b + 2]! * p[c]!) +
        p[a + 2]! * (p[b]! * p[c + 1]! - p[b + 1]! * p[c]!)) /
      6;
  }
  return v;
}

/** Edges used by exactly two triangles in opposite directions: the mesh is closed. */
export function isWatertight(mesh: Mesh): boolean {
  const edges = new Map<string, number>();
  for (let i = 0; i < mesh.indices.length; i += 3) {
    for (let e = 0; e < 3; e++) {
      const a = mesh.indices[i + e]!;
      const b = mesh.indices[i + ((e + 1) % 3)]!;
      edges.set(`${a}>${b}`, (edges.get(`${a}>${b}`) ?? 0) + 1);
    }
  }
  for (const [key, n] of edges) {
    const [a, b] = key.split('>');
    if (n !== 1 || edges.get(`${b}>${a}`) !== 1) return false;
  }
  return true;
}

export function meshBounds(mesh: Mesh): { min: Vec3; max: Vec3 } {
  const min: Vec3 = [Infinity, Infinity, Infinity];
  const max: Vec3 = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < mesh.positions.length; i += 3) {
    for (let a = 0; a < 3; a++) {
      min[a] = Math.min(min[a]!, mesh.positions[i + a]!);
      max[a] = Math.max(max[a]!, mesh.positions[i + a]!);
    }
  }
  return { min, max };
}

/**
 * Binary STL in millimetres, moved so the part sits at the origin with the
 * flange face on the build plate (z = 0).
 */
export function toStl(mesh: Mesh, name = 'boxwright-port'): ArrayBuffer {
  const { min } = meshBounds(mesh);
  const tris = mesh.indices.length / 3;
  const buf = new ArrayBuffer(84 + tris * 50);
  const view = new DataView(buf);
  const header = new Uint8Array(buf, 0, 80);
  for (let i = 0; i < Math.min(79, name.length); i++) header[i] = name.charCodeAt(i) & 0x7f;
  view.setUint32(80, tris, true);
  const P = (i: number): Vec3 => [
    (mesh.positions[i * 3]! - min[0]) * 1000,
    (mesh.positions[i * 3 + 1]! - min[1]) * 1000,
    (mesh.positions[i * 3 + 2]! - min[2]) * 1000,
  ];
  let o = 84;
  for (let t = 0; t < tris; t++) {
    const a = P(mesh.indices[t * 3]!);
    const b = P(mesh.indices[t * 3 + 1]!);
    const c = P(mesh.indices[t * 3 + 2]!);
    const n = cross(
      [b[0] - a[0], b[1] - a[1], b[2] - a[2]],
      [c[0] - a[0], c[1] - a[1], c[2] - a[2]],
    );
    const l = Math.hypot(...n) || 1;
    for (const v of [[n[0] / l, n[1] / l, n[2] / l], a, b, c] as Vec3[]) {
      view.setFloat32(o, v[0], true);
      view.setFloat32(o + 4, v[1], true);
      view.setFloat32(o + 8, v[2], true);
      o += 12;
    }
    view.setUint16(o, 0, true);
    o += 2;
  }
  return buf;
}

/**
 * Turn a mesh so that `dir` (the port's first leg, flange first) points up: the
 * flange lies on the build plate whatever face the port opens on.
 */
export function orientUp(mesh: Mesh, dir: Vec3): Mesh {
  const r = (x: number, y: number, z: number): Vec3 => {
    if (dir[2] === -1) return [x, -y, -z];
    if (dir[0] === 1) return [-z, y, x];
    if (dir[0] === -1) return [z, y, -x];
    if (dir[1] === 1) return [x, -z, y];
    if (dir[1] === -1) return [x, z, -y];
    return [x, y, z];
  };
  const positions: number[] = [];
  for (let i = 0; i < mesh.positions.length; i += 3) {
    positions.push(...r(mesh.positions[i]!, mesh.positions[i + 1]!, mesh.positions[i + 2]!));
  }
  return { positions, indices: mesh.indices };
}

export interface PrintPart {
  name: string;
  mesh: Mesh;
  /** Size with the part standing on its first face, m. */
  size: Vec3;
}

/**
 * Split a port into parts that fit a printer of the given build height: one cut
 * on the first straight leg, the first part ending in a socket the second slides
 * into (0.2 mm clearance, 12 mm long).
 */
export function printParts(
  route: PortRoute,
  port: PortGeometry,
  buildHeight: number,
  segments = 96,
): PrintPart[] {
  const size = (m: Mesh): Vec3 => {
    const b = meshBounds(m);
    return [b.max[0] - b.min[0], b.max[1] - b.min[1], b.max[2] - b.min[2]];
  };
  const up = route.legs[0]!.dir;
  const whole = orientUp(portMesh(route, port, { segments }), up);
  const wholeSize = size(whole);
  const firstLeg = route.legs[0]!.length;
  const socket = { length: 0.012, clearance: 0.0002 };
  const cut = firstLeg - socket.length - 0.005;
  if (wholeSize[2] <= buildHeight || route.legs.length < 2 || cut < port.flangeThickness + 0.02) {
    return [{ name: 'port', mesh: whole, size: wholeSize }];
  }
  const a = orientUp(portMesh(route, port, { segments, to: cut, socket }), up);
  const b = orientUp(portMesh(route, port, { segments, from: cut }), up);
  return [
    { name: 'port-part-1', mesh: a, size: size(a) },
    { name: 'port-part-2', mesh: b, size: size(b) },
  ];
}
