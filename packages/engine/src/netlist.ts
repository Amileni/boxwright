import { add, c, div, inv, mul, sub, type Complex } from './complex.ts';
import { coilResistance, type CoilCore } from './filters.ts';
import type { ElementRole, Ladder, NetPart, PartKind } from './passive-crossover.ts';

/**
 * Passive crossover as a netlist (CUSTOM_CROSSOVER.md, sections 3 and 5): parts
 * joined at named nodes, one circuit per way between the amplifier and its
 * driver, solved by nodal analysis. Any network can be written this way, the
 * ladders of DESIGN.md section 10.11 included (`ladderToNetlist`).
 */

/** Amplifier +, held at 1 V. */
export const NODE_IN = 'in';
/** Amplifier −, the reference. */
export const NODE_GND = 'gnd';
/** Driver terminals: the driver's impedance sits between them. */
export const NODE_SPK_P = 'spk+';
export const NODE_SPK_N = 'spk-';
export const FIXED_NODES = [NODE_IN, NODE_GND, NODE_SPK_P, NODE_SPK_N] as const;

export interface NetlistPart {
  id: string;
  kind: PartKind;
  /** H, F or Ω. */
  value: number;
  /** The two nodes it joins. */
  nodes: [string, string];
  /** Coils: core, for the default resistance. */
  core?: CoilCore;
  /** Coil DCR or capacitor ESR, Ω, when not the default of its type. */
  loss?: number;
}

/** A named sub-circuit: a template, or a cell of a calculated network. */
export interface NetlistBlock {
  id: string;
  name: string;
  role?: ElementRole | 'high-pass' | 'low-pass';
  /** Its parts, by id. */
  parts: string[];
}

export interface WayNetlist {
  parts: NetlistPart[];
  blocks: NetlistBlock[];
  /** Zero-ohm connections (the driver's − to the amplifier's −, jumpers). */
  wires: [string, string][];
}

/** Series loss of a part, Ω. */
export function partLoss(p: NetlistPart): number {
  if (p.loss !== undefined) return p.loss;
  return p.kind === 'L' ? coilResistance(p.value, p.core ?? 'air') : 0;
}

/** Impedance of a part at ω, with its loss. */
export function netPartZ(p: NetlistPart, w: number): Complex {
  if (p.kind === 'R') return c(p.value);
  if (p.kind === 'C') return c(partLoss(p), -1 / (w * p.value));
  return c(partLoss(p), w * p.value);
}

/** A part that is a plain short whatever the frequency (0 Ω, 0 H without loss). */
const isShort = (p: NetlistPart) =>
  (p.kind === 'R' && p.value === 0) || (p.kind === 'L' && p.value === 0 && partLoss(p) === 0);
/** A part that is open whatever the frequency (0 F). */
const isOpen = (p: NetlistPart) => p.kind === 'C' && p.value === 0;

/** Nodes joined by wires and shorts, as one representative each. */
function merge(net: WayNetlist): (n: string) => string {
  const parent = new Map<string, string>();
  const find = (n: string): string => {
    const p = parent.get(n);
    if (p === undefined || p === n) return n;
    const r = find(p);
    parent.set(n, r);
    return r;
  };
  const join = (a: string, b: string) => {
    const ra = find(a);
    const rb = find(b);
    if (ra === rb) return;
    // The ground, then the amplifier input, stay the representatives.
    const rank = (n: string) => (n === NODE_GND ? 2 : n === NODE_IN ? 1 : 0);
    if (rank(ra) >= rank(rb)) parent.set(rb, ra);
    else parent.set(ra, rb);
  };
  for (const [a, b] of net.wires) join(a, b);
  for (const p of net.parts) if (isShort(p)) join(p.nodes[0], p.nodes[1]);
  return find;
}

export type NetlistIssue =
  | { kind: 'short'; message: string }
  | { kind: 'driver'; message: string }
  | { kind: 'floating'; node: string; message: string }
  | { kind: 'loop'; part: string; message: string };

/**
 * Wiring problems that stop the simulation of a way (CUSTOM_CROSSOVER.md,
 * section 5): amplifier shorted, driver shorted or not reached, a node that
 * leads nowhere, a part joining a node to itself.
 */
export function checkNetlist(net: WayNetlist): NetlistIssue[] {
  const issues: NetlistIssue[] = [];
  const find = merge(net);
  if (find(NODE_IN) === find(NODE_GND)) {
    issues.push({ kind: 'short', message: 'The amplifier output is shorted (in to gnd).' });
    return issues;
  }
  if (find(NODE_SPK_P) === find(NODE_SPK_N)) {
    issues.push({ kind: 'driver', message: 'The driver is shorted (spk+ to spk−).' });
  }
  for (const p of net.parts) {
    if (p.nodes[0] === p.nodes[1]) {
      issues.push({ kind: 'loop', part: p.id, message: `${p.id} joins a node to itself.` });
    }
  }
  // Connections per (merged) node: parts, the driver, the amplifier.
  const edges: [string, string][] = net.parts
    .filter((p) => !isOpen(p) && !isShort(p))
    .map((p) => [find(p.nodes[0]), find(p.nodes[1])]);
  edges.push([find(NODE_SPK_P), find(NODE_SPK_N)]);
  const nodes = new Set<string>([find(NODE_IN), find(NODE_GND)]);
  for (const [a, b] of edges) nodes.add(a).add(b);
  // Reachable from the amplifier through parts and the driver.
  const seen = new Set<string>([find(NODE_IN)]);
  for (let grew = true; grew;) {
    grew = false;
    for (const [a, b] of edges) {
      if (seen.has(a) !== seen.has(b)) {
        seen.add(a).add(b);
        grew = true;
      }
    }
  }
  if (!seen.has(find(NODE_SPK_P)) || !seen.has(find(NODE_GND))) {
    issues.push({
      kind: 'driver',
      message: 'The driver is not connected between the amplifier output and its ground.',
    });
  }
  const degree = new Map<string, number>();
  for (const [a, b] of edges) {
    if (a === b) continue;
    degree.set(a, (degree.get(a) ?? 0) + 1);
    degree.set(b, (degree.get(b) ?? 0) + 1);
  }
  for (const n of nodes) {
    // The driver's own terminals are covered by the driver check.
    if ([NODE_IN, NODE_GND, NODE_SPK_P, NODE_SPK_N].some((f) => find(f) === n)) continue;
    if ((degree.get(n) ?? 0) < 2 || !seen.has(n)) {
      issues.push({ kind: 'floating', node: n, message: `Node ${n} leads nowhere.` });
    }
  }
  return issues;
}

/** Solve A·x = b in place (Gaussian elimination, partial pivoting). */
function solveLinear(a: Complex[][], b: Complex[]): Complex[] | undefined {
  const n = b.length;
  const mag = (z: Complex) => Math.abs(z.re) + Math.abs(z.im);
  for (let k = 0; k < n; k++) {
    let piv = k;
    for (let i = k + 1; i < n; i++) if (mag(a[i]![k]!) > mag(a[piv]![k]!)) piv = i;
    if (mag(a[piv]![k]!) < 1e-300) return undefined;
    [a[k], a[piv]] = [a[piv]!, a[k]!];
    [b[k], b[piv]] = [b[piv]!, b[k]!];
    const rk = a[k]!;
    for (let i = k + 1; i < n; i++) {
      const ri = a[i]!;
      if (ri[k]!.re === 0 && ri[k]!.im === 0) continue;
      const f = div(ri[k]!, rk[k]!);
      for (let j = k; j < n; j++) ri[j] = sub(ri[j]!, mul(f, rk[j]!));
      b[i] = sub(b[i]!, mul(f, b[k]!));
    }
  }
  const x: Complex[] = new Array<Complex>(n);
  for (let i = n - 1; i >= 0; i--) {
    let s = b[i]!;
    for (let j = i + 1; j < n; j++) s = sub(s, mul(a[i]![j]!, x[j]!));
    x[i] = div(s, a[i]![i]!);
  }
  return x;
}

/**
 * Transfer (driver voltage / amplifier voltage) and input impedance of a way's
 * netlist loaded by its driver's complex impedance, at each frequency. Returns
 * undefined when the circuit cannot be solved (see `checkNetlist`).
 */
export function solveNetlist(
  net: WayNetlist,
  freqs: number[],
  load: Complex[],
): { h: Complex[]; zin: Complex[] } | undefined {
  if (checkNetlist(net).length) return undefined;
  const find = merge(net);
  const gnd = find(NODE_GND);
  const vin = find(NODE_IN);
  const parts = net.parts.filter((p) => !isOpen(p) && !isShort(p));
  const branches = parts
    .map((p) => ({ p, a: find(p.nodes[0]), b: find(p.nodes[1]) }))
    .filter((e) => e.a !== e.b);
  const spkP = find(NODE_SPK_P);
  const spkN = find(NODE_SPK_N);
  // Unknown node voltages: every node but the ground and the driven input.
  const index = new Map<string, number>();
  for (const n of [spkP, spkN, ...branches.flatMap((e) => [e.a, e.b])]) {
    if (n !== gnd && n !== vin && !index.has(n)) index.set(n, index.size);
  }
  const size = index.size;
  const volt = (n: string, x: Complex[]) =>
    n === gnd ? c(0) : n === vin ? c(1) : x[index.get(n)!]!;
  const h: Complex[] = [];
  const zin: Complex[] = [];
  for (let k = 0; k < freqs.length; k++) {
    const w = 2 * Math.PI * freqs[k]!;
    const a = Array.from({ length: size }, () => Array.from({ length: size }, () => c(0)));
    const b = Array.from({ length: size }, () => c(0));
    const ys = branches.map((e) => ({ ...e, y: inv(netPartZ(e.p, w)) }));
    ys.push({ p: undefined as never, a: spkP, b: spkN, y: inv(load[k]!) });
    for (const { a: na, b: nb, y } of ys) {
      const ia = index.get(na);
      const ib = index.get(nb);
      if (ia !== undefined) a[ia]![ia] = add(a[ia]![ia]!, y);
      if (ib !== undefined) a[ib]![ib] = add(a[ib]![ib]!, y);
      if (ia !== undefined && ib !== undefined) {
        a[ia]![ib] = sub(a[ia]![ib]!, y);
        a[ib]![ia] = sub(a[ib]![ia]!, y);
      }
      // The input is a known 1 V: its share goes to the right-hand side.
      if (na === vin && ib !== undefined) b[ib] = add(b[ib]!, y);
      if (nb === vin && ia !== undefined) b[ia] = add(b[ia]!, y);
    }
    const x = size ? solveLinear(a, b) : [];
    if (!x) return undefined;
    h.push(sub(volt(spkP, x), volt(spkN, x)));
    // Current leaving the amplifier.
    let i = c(0);
    for (const { a: na, b: nb, y } of ys) {
      if (na === vin) i = add(i, mul(y, sub(c(1), volt(nb, x))));
      else if (nb === vin) i = add(i, mul(y, sub(c(1), volt(na, x))));
    }
    zin.push(inv(i));
  }
  return { h, zin };
}

/** High-pass or low-pass cell of a ladder filter element. */
const filterSide = (place: 'series' | 'shunt', kind: PartKind) =>
  (place === 'series') === (kind === 'C') ? 'high-pass' : 'low-pass';

const BLOCK_NAMES = {
  'high-pass': 'High-pass',
  'low-pass': 'Low-pass',
  pad: 'L-pad',
  zobel: 'Zobel',
  baffle: 'Baffle step',
  filter: 'Filter',
} as const;

/**
 * The ladder of DESIGN.md section 10.11 as a netlist: series elements along the
 * line from `in` to `spk+`, shunt elements from the line to `gnd`, the driver's
 * − wired to `gnd`. Consecutive cells of the same kind form one block
 * (high-pass, low-pass, L-pad, Zobel, baffle step).
 */
export function ladderToNetlist(ladder: Ladder): WayNetlist {
  const parts: NetlistPart[] = [];
  const blocks: NetlistBlock[] = [];
  const wires: [string, string][] = [[NODE_SPK_N, NODE_GND]];
  const seriesCount = ladder.elements.filter((e) => e.place === 'series').length;
  let line: string = NODE_IN;
  let seen = 0;
  let inner = 0;
  const node = () => `n${++inner}`;
  const count: Record<PartKind, number> = { L: 0, C: 0, R: 0 };
  const add = (p: NetPart, a: string, b: string) => {
    const id = `${p.kind}${++count[p.kind]}`;
    parts.push({
      id,
      kind: p.kind,
      value: p.value,
      nodes: [a, b],
      ...(p.kind === 'L' ? { core: p.core ?? ladder.core } : {}),
    });
    return id;
  };
  /** Parts of an element between two nodes, joined in series or in parallel. */
  const place = (parts: NetPart[], join: 'series' | 'parallel', a: string, b: string) => {
    if (join === 'parallel') return parts.map((p) => add(p, a, b));
    return parts.map((p, k) => {
      const to = k === parts.length - 1 ? b : node();
      const id = add(p, a, to);
      a = to;
      return id;
    });
  };
  for (const e of ladder.elements) {
    const role = e.role === 'filter' && e.parts[0] ? filterSide(e.place, e.parts[0].kind) : e.role;
    let ids: string[];
    if (e.place === 'series') {
      const to = ++seen === seriesCount ? NODE_SPK_P : node();
      ids = place(e.parts, e.join ?? 'series', line, to);
      line = to;
    } else {
      ids = place(e.parts, e.join ?? 'series', line, NODE_GND);
    }
    const last = blocks.at(-1);
    if (last && last.role === role) last.parts.push(...ids);
    else blocks.push({ id: `b${blocks.length + 1}`, name: BLOCK_NAMES[role], role, parts: ids });
  }
  // No series element: the driver sits straight on the amplifier.
  if (line === NODE_IN) wires.push([NODE_IN, NODE_SPK_P]);
  return { parts, blocks, wires };
}
