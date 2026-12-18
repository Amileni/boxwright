import {
  NODE_GND,
  abs,
  biquad,
  biquadAt,
  NODE_IN,
  NODE_SPK_N,
  NODE_SPK_P,
  STOCK,
  c,
  designPassiveWay,
  designZobel,
  ladderToNetlist,
  logspace,
  nearestStandard,
  type CoilCore,
  type CrossoverFilter,
  type FilterFamily,
  type PartKind,
} from '@boxwright/engine';
import { orderedWays, type SystemResult } from './system.ts';
import type {
  CircuitBlock,
  CircuitPart,
  CrossoverChoice,
  CustomCrossover,
  Project,
  TargetProfile,
  WayCircuit,
} from './types.ts';

/**
 * Hand-edited passive crossovers (CUSTOM_CROSSOVER.md): starting points,
 * templates, and the edits of the list editor. Every function returns a new
 * object; nothing is changed in place.
 */

/** A way with only its driver, wired straight to the amplifier. */
export const blankCircuit = (): WayCircuit => ({
  parts: [],
  blocks: [],
  wires: [
    [NODE_IN, NODE_SPK_P],
    [NODE_SPK_N, NODE_GND],
  ],
});

/** Names shown for the fixed nodes. */
export const FIXED_NODE_LABELS: Record<string, string> = {
  [NODE_IN]: 'Amp +',
  [NODE_GND]: 'Amp −',
  [NODE_SPK_P]: 'Driver +',
  [NODE_SPK_N]: 'Driver −',
};

/** Every node of a circuit: the fixed ones first, then the inner ones in order. */
export function circuitNodes(c: WayCircuit): string[] {
  const inner = new Set<string>();
  for (const p of c.parts) for (const n of p.nodes) inner.add(n);
  for (const w of c.wires) for (const n of w) inner.add(n);
  for (const n of Object.keys(c.nodeNames ?? {})) inner.add(n);
  for (const n of Object.keys(FIXED_NODE_LABELS)) inner.delete(n);
  const num = (n: string) => Number(/^n(\d+)$/.exec(n)?.[1] ?? 1e9);
  return [
    ...Object.keys(FIXED_NODE_LABELS),
    ...[...inner].sort((a, b) => num(a) - num(b) || a.localeCompare(b)),
  ];
}

export const nodeLabel = (c: WayCircuit, n: string) =>
  FIXED_NODE_LABELS[n] ?? c.nodeNames?.[n] ?? n;

/** A node name not used in the circuit yet. */
export function freshNode(c: WayCircuit): string {
  const used = new Set(circuitNodes(c));
  let k = 1;
  while (used.has(`n${k}`)) k++;
  return `n${k}`;
}

/** The next free label of a kind across the whole speaker (L1, L2…). */
export function nextLabel(ways: WayCircuit[], kind: PartKind): string {
  let max = 0;
  for (const w of ways) {
    for (const p of w.parts) {
      const m = new RegExp(`^${kind}(\\d+)$`).exec(p.label);
      if (m) max = Math.max(max, Number(m[1]));
    }
  }
  return `${kind}${max + 1}`;
}

/** The ways' networks as Boxwright computed them, numbered across the speaker. */
export function circuitsFromSystem(sys: SystemResult): WayCircuit[] {
  const count: Record<PartKind, number> = { L: 0, C: 0, R: 0 };
  return sys.ways.map((w) => {
    if (!w.netlist) return blankCircuit();
    const ids = new Map<string, string>();
    const parts: CircuitPart[] = w.netlist.parts.map((p) => {
      const label = `${p.kind}${++count[p.kind]}`;
      ids.set(p.id, label);
      const { tolerance: _t, ...rest } = p;
      return { ...rest, id: label, label };
    });
    const blocks: CircuitBlock[] = w.netlist.blocks.map((b) => ({
      ...b,
      parts: b.parts.map((id) => ids.get(id) ?? id),
      folded: true,
    }));
    return { parts, blocks, wires: w.netlist.wires.map(([a, b]) => [a, b]) };
  });
}

// ---- Templates ---------------------------------------------------------------

export type TemplateId =
  'high-pass' | 'low-pass' | 'l-pad' | 'zobel' | 'notch' | 'notch-series' | 'baffle-step';

export const TEMPLATES: { id: TemplateId; label: string }[] = [
  { id: 'high-pass', label: 'High-pass' },
  { id: 'low-pass', label: 'Low-pass' },
  { id: 'l-pad', label: 'L-pad (level)' },
  { id: 'zobel', label: 'Zobel (impedance flattening)' },
  { id: 'notch', label: 'Notch (series LCR across the driver)' },
  { id: 'notch-series', label: 'Notch (parallel LCR in series)' },
  { id: 'baffle-step', label: 'Baffle step (coil ∥ resistor)' },
];

export interface TemplateOptions {
  /** Load the template is sized for, Ω (the driver's impedance near `freq`). */
  r0: number;
  /** Corner, notch or shelf frequency, Hz. */
  freq: number;
  family?: FilterFamily;
  order?: number;
  /** L-pad: level to lose, dB. */
  padDb?: number;
  /** Zobel: the driver's Re and Le. */
  re?: number;
  le?: number;
  core?: CoilCore;
}

/** A template's parts between its input A, its output B and the ground. */
interface TemplateCircuit {
  name: string;
  role: CircuitBlock['role'];
  /** Parts with nodes among 'A', 'B', 'gnd' and inner names. */
  parts: { kind: PartKind; value: number; nodes: [string, string] }[];
  /** A shunt-only block sits across the driver: no series path from A to B. */
  shuntOnly?: boolean;
}

const stock = (kind: PartKind, v: number) => nearestStandard(v, STOCK[kind]);

function templateCircuit(id: TemplateId, o: TemplateOptions): TemplateCircuit {
  const w = 2 * Math.PI * o.freq;
  if (id === 'high-pass' || id === 'low-pass') {
    // Sized by the crossover fit on a flat driver of resistance r0: the
    // electrical slope asked, from stock parts.
    const freqs = logspace(20, 20000, 120);
    const f: CrossoverFilter = { family: o.family ?? 'LR', order: o.order ?? 2, freq: o.freq };
    const way = designPassiveWay({
      freqs,
      driverDb: freqs.map(() => 0),
      load: freqs.map(() => c(o.r0)),
      ...(id === 'high-pass' ? { highPass: f } : { lowPass: f }),
      targetLevel: 0,
      allowPad: false,
      core: o.core ?? 'air',
    });
    const net = ladderToNetlist(way.ladder);
    const rename = (n: string) => (n === NODE_IN ? 'A' : n === NODE_SPK_P ? 'B' : n);
    return {
      name: `${id === 'high-pass' ? 'High-pass' : 'Low-pass'} ${f.order * 6} dB/oct, ${Math.round(f.freq)} Hz`,
      role: id,
      parts: net.parts.map((p) => ({
        kind: p.kind,
        value: p.value,
        nodes: [rename(p.nodes[0]), rename(p.nodes[1])],
      })),
    };
  }
  if (id === 'l-pad') {
    const k = 10 ** (-(o.padDb ?? 3) / 20);
    return {
      name: `L-pad, ${(o.padDb ?? 3).toFixed(1)} dB`,
      role: 'pad',
      parts: [
        { kind: 'R', value: stock('R', o.r0 * (1 - k)), nodes: ['A', 'B'] },
        { kind: 'R', value: stock('R', (o.r0 * k) / (1 - k)), nodes: ['B', 'gnd'] },
      ],
    };
  }
  if (id === 'zobel') {
    const z = designZobel(o.re ?? o.r0 * 0.8, o.le ?? 0.5e-3);
    return {
      name: 'Zobel',
      role: 'zobel',
      shuntOnly: true,
      parts: [
        { kind: 'R', value: z.r, nodes: ['B', 'x'] },
        { kind: 'C', value: z.c, nodes: ['x', 'gnd'] },
      ],
    };
  }
  if (id === 'notch') {
    // Q about 2 on the driver's resistance.
    const l = stock('L', o.r0 / (2 * w));
    return {
      name: `Notch, ${Math.round(o.freq)} Hz`,
      role: 'filter',
      shuntOnly: true,
      parts: [
        { kind: 'L', value: l, nodes: ['B', 'x'] },
        { kind: 'C', value: stock('C', 1 / (w * w * l)), nodes: ['x', 'y'] },
        { kind: 'R', value: stock('R', o.r0), nodes: ['y', 'gnd'] },
      ],
    };
  }
  if (id === 'notch-series') {
    // Q about 2 on the driver's resistance, about 6 dB deep.
    const l = stock('L', o.r0 / (2 * w));
    return {
      name: `Notch, ${Math.round(o.freq)} Hz`,
      role: 'filter',
      parts: [
        { kind: 'L', value: l, nodes: ['A', 'B'] },
        { kind: 'C', value: stock('C', 1 / (w * w * l)), nodes: ['A', 'B'] },
        { kind: 'R', value: stock('R', o.r0), nodes: ['A', 'B'] },
      ],
    };
  }
  // Baffle step: a 3–6 dB shelf around `freq` (400 Hz by default).
  return {
    name: 'Baffle step',
    role: 'baffle',
    parts: [
      { kind: 'L', value: stock('L', o.r0 / w), nodes: ['A', 'B'] },
      { kind: 'R', value: stock('R', o.r0 * 0.7), nodes: ['A', 'B'] },
    ],
  };
}

/**
 * Insert a template into a way, right before its driver: what fed the driver's
 * + now feeds the block, whose output is the driver's +. Shunt-only blocks
 * (Zobel, notch) go across the driver.
 */
export function insertTemplate(
  ways: WayCircuit[],
  way: number,
  id: TemplateId,
  o: TemplateOptions,
): WayCircuit[] {
  const t = templateCircuit(id, o);
  const circuit = structuredClone(ways[way]!);
  let a = NODE_SPK_P;
  if (!t.shuntOnly) a = openBeforeDriver(circuit);
  // Inner nodes of the template get fresh names.
  const names = new Map<string, string>([
    ['A', a],
    ['B', NODE_SPK_P],
    ['gnd', NODE_GND],
  ]);
  const used = new Set(circuitNodes(circuit));
  const node = (n: string) => {
    if (!names.has(n)) {
      let k = 1;
      while (used.has(`n${k}`)) k++;
      used.add(`n${k}`);
      names.set(n, `n${k}`);
    }
    return names.get(n)!;
  };
  const all = ways.map((w, i) => (i === way ? circuit : w));
  const added: CircuitPart[] = [];
  for (const p of t.parts) {
    const nodes: [string, string] = [node(p.nodes[0]), node(p.nodes[1])];
    const label = nextLabel([...all, { ...blankCircuit(), parts: added }], p.kind);
    added.push({
      id: label,
      label,
      kind: p.kind,
      value: p.value,
      nodes,
      ...(p.kind === 'L' && o.core ? { core: o.core } : {}),
    });
  }
  circuit.parts.push(...added);
  circuit.blocks.push({
    id: freshBlockId(circuit),
    name: t.name,
    ...(t.role ? { role: t.role } : {}),
    template: id,
    parts: added.map((p) => p.id),
    terminals: t.shuntOnly ? [NODE_SPK_P, NODE_GND] : [a, NODE_SPK_P, NODE_GND],
    folded: false,
  });
  return all;
}

/**
 * Make room right before the driver's +: what reached it from the line (parts
 * and wires not to the ground) now reaches a new node, returned. Parts across
 * the driver stay across it. Changes `circuit` in place.
 */
function openBeforeDriver(circuit: WayCircuit): string {
  const a = freshNode(circuit);
  const move = (n: string, other: string) =>
    n === NODE_SPK_P && other !== NODE_GND && other !== NODE_SPK_N ? a : n;
  for (const p of circuit.parts) {
    const [x, y] = p.nodes;
    p.nodes = [move(x, y), move(y, x)];
  }
  circuit.wires = circuit.wires.map(([x, y]) => [move(x, y), move(y, x)]);
  return a;
}

function freshBlockId(c: WayCircuit): string {
  let k = 1;
  while (c.blocks.some((b) => b.id === `b${k}`)) k++;
  return `b${k}`;
}

// ---- Starting points ------------------------------------------------------------

/** Textbook networks for each way: its high-pass and low-pass at the crossover points. */
export function circuitsFromTemplates(sys: SystemResult): WayCircuit[] {
  let ways: WayCircuit[] = sys.ways.map(() => blankCircuit());
  sys.ways.forEach((w, k) => {
    for (const [id, f] of [
      ['low-pass', w.lowPass],
      ['high-pass', w.highPass],
    ] as const) {
      if (!f) continue;
      ways = insertTemplate(ways, k, id, {
        r0: wayImpedanceAt(sys, k, f.freq),
        freq: f.freq,
        family: f.family,
        order: f.order,
      });
    }
  });
  return ways;
}

export type CustomStart = 'current' | 'template' | 'blank';

/** A custom crossover from one of the three starting points (section 2). */
export function startCustom(sys: SystemResult, start: CustomStart): CustomCrossover {
  const basedOn =
    start === 'blank'
      ? 'blank'
      : start === 'template'
        ? 'template:textbook'
        : sys.kit
          ? `board:${sys.kit.id}`
          : 'calculated';
  const ways =
    start === 'current'
      ? circuitsFromSystem(sys)
      : start === 'template'
        ? circuitsFromTemplates(sys)
        : sys.ways.map(() => blankCircuit());
  return { basedOn, ways, target: { kind: 'flat' }, snapshots: [] };
}

// ---- Edits of the list editor --------------------------------------------------

/** A change to a part; `undefined` puts a field back to its default. */
export type PartChange = {
  [K in keyof Omit<CircuitPart, 'id' | 'label' | 'kind'>]?: CircuitPart[K] | undefined;
};

const withWay = (ways: WayCircuit[], way: number, f: (c: WayCircuit) => void) =>
  ways.map((w, i) => {
    if (i !== way) return w;
    const c = structuredClone(w);
    f(c);
    return c;
  });

/**
 * A new part, in series right before the driver's +, or across the driver.
 * Its nodes can be changed afterwards.
 */
export function addPart(
  ways: WayCircuit[],
  way: number,
  kind: PartKind,
  place: 'series' | 'shunt' = 'shunt',
  value: number = kind === 'L' ? 1e-3 : kind === 'C' ? 10e-6 : 8,
): WayCircuit[] {
  const label = nextLabel(ways, kind);
  return withWay(ways, way, (c) => {
    const from = place === 'series' ? openBeforeDriver(c) : NODE_SPK_P;
    const to = place === 'series' ? NODE_SPK_P : NODE_GND;
    c.parts.push({ id: label, label, kind, value, nodes: [from, to], edited: true });
  });
}

/** Zero-ohm connections between two nodes. */
export function addWire(ways: WayCircuit[], way: number, a: string, b: string): WayCircuit[] {
  return withWay(ways, way, (c) => {
    c.wires.push([a, b]);
  });
}

export function updateWire(
  ways: WayCircuit[],
  way: number,
  index: number,
  nodes: [string, string],
): WayCircuit[] {
  return withWay(ways, way, (c) => {
    if (c.wires[index]) c.wires[index] = nodes;
  });
}

export function removeWire(ways: WayCircuit[], way: number, index: number): WayCircuit[] {
  return withWay(ways, way, (c) => {
    c.wires.splice(index, 1);
  });
}

export function updatePart(
  ways: WayCircuit[],
  way: number,
  id: string,
  change: PartChange,
): WayCircuit[] {
  return withWay(ways, way, (c) => {
    const p = c.parts.find((x) => x.id === id);
    if (!p) return;
    Object.assign(p, change);
    for (const k of Object.keys(change) as (keyof typeof change)[]) {
      if (change[k] === undefined) delete p[k];
    }
    if ('value' in change || 'type' in change || 'loss' in change) p.edited = true;
  });
}

export function removePart(ways: WayCircuit[], way: number, id: string): WayCircuit[] {
  return withWay(ways, way, (c) => {
    c.parts = c.parts.filter((p) => p.id !== id);
    for (const b of c.blocks) b.parts = b.parts.filter((x) => x !== id);
    c.blocks = c.blocks.filter((b) => b.parts.length);
  });
}

/**
 * Remove a block. A block in series (it had an input node) is replaced by a
 * wire from its input to the driver's +, so the way still plays.
 */
export function removeBlock(ways: WayCircuit[], way: number, blockId: string): WayCircuit[] {
  return withWay(ways, way, (c) => {
    const b = c.blocks.find((x) => x.id === blockId);
    if (!b) return;
    c.parts = c.parts.filter((p) => !b.parts.includes(p.id));
    c.blocks = c.blocks.filter((x) => x !== b);
    const input = b.terminals?.[0];
    if (b.terminals?.length === 3 && input) {
      c.wires.push([input, NODE_SPK_P]);
    }
  });
}

/** Free the parts of a block. */
export function ungroupBlock(ways: WayCircuit[], way: number, blockId: string): WayCircuit[] {
  return withWay(ways, way, (c) => {
    c.blocks = c.blocks.filter((b) => b.id !== blockId);
  });
}

export function toggleBlock(ways: WayCircuit[], way: number, blockId: string): WayCircuit[] {
  return withWay(ways, way, (c) => {
    const b = c.blocks.find((x) => x.id === blockId);
    if (b) b.folded = !b.folded;
  });
}

/** The impedance of a way's driver near a frequency, from the system (for templates). */
export function wayImpedanceAt(sys: SystemResult, way: number, f: number): number {
  const w = sys.ways[way]!;
  const freq = sys.sum.freq;
  let i = 0;
  freq.forEach((x, k) => {
    if (Math.abs(Math.log(x / f)) < Math.abs(Math.log(freq[i]! / f))) i = k;
  });
  const z = w.impedance[i];
  return z && Number.isFinite(z) ? z : (w.driver?.driver.electrical.zNominal?.value ?? 8);
}

/** A new inner node, listed in the node menus until a part uses it. */
export function addNode(ways: WayCircuit[], way: number, name?: string): WayCircuit[] {
  return withWay(ways, way, (c) => {
    const n = freshNode(c);
    c.nodeNames = { ...c.nodeNames, [n]: name || n };
  });
}

export function renameNode(
  ways: WayCircuit[],
  way: number,
  node: string,
  name: string,
): WayCircuit[] {
  return withWay(ways, way, (c) => {
    c.nodeNames = { ...c.nodeNames, [node]: name || node };
  });
}

/** Driver data a Zobel template needs, from the system. */
export function wayDriverRe(sys: SystemResult, way: number): { re?: number; le?: number } {
  const d = sys.ways[way]?.driver;
  const re = d?.sim?.re ?? d?.driver.ts.re?.value;
  const le = d?.sim?.le ?? d?.driver.ts.le?.value;
  return { ...(re ? { re } : {}), ...(le ? { le } : {}) };
}

/**
 * Switch a crossover choice to custom. The polarities Boxwright chose are kept
 * as the user's (CUSTOM_CROSSOVER.md, section 3.2): a custom circuit is never
 * flipped silently.
 */
export function customise(
  project: Project,
  sys: SystemResult,
  start: CustomStart,
): CrossoverChoice {
  const choice = project.crossover ?? { mode: 'passive', points: [] };
  const custom = startCustom(sys, start);
  const next: CrossoverChoice = {
    ...choice,
    custom,
    inverted: sys.ways.map((w, i) => choice.inverted?.[i] ?? w.inverted),
  };
  custom.basis = customBasis({ ...project, crossover: next });
  return next;
}

/**
 * What a custom circuit was made for: the discrete choices upstream (drivers,
 * ways, crossover points and slopes, load type, target profile). When it
 * changes, the user is asked what to do with the circuit (section 8).
 */
export function customBasis(project: Project): string {
  const name = (d: { brand: string; model: string } | undefined) =>
    d ? `${d.brand} ${d.model}` : '';
  const c = project.crossover;
  return JSON.stringify({
    drivers: [
      name(project.driver),
      ...orderedWays(project).map((w) => `${w.role}:${name(w.driver)}`),
    ],
    points: c?.points ?? [],
    load: project.load?.kind ?? '',
    target: c?.custom?.target ?? { kind: 'flat' },
  });
}

/**
 * The circuits fitted to the project's ways when one was added or removed:
 * the woofer keeps its circuit, the tweeter keeps the last one, a new way gets
 * the calculated one.
 */
export function adaptWays(ways: WayCircuit[], fresh: WayCircuit[]): WayCircuit[] {
  if (ways.length === fresh.length) return ways;
  if (fresh.length < ways.length) {
    // 3 → 2: the midrange's circuit goes.
    return [ways[0]!, ...(fresh.length > 1 ? [ways.at(-1)!] : [])];
  }
  // 2 → 3 (or 1 → more): keep woofer and tweeter, the new ways calculated.
  return fresh.map((f, i) =>
    i === 0 ? ways[0]! : i === fresh.length - 1 && ways.length > 1 ? ways.at(-1)! : f,
  );
}

// ---- Target profiles (section 7) ------------------------------------------------

export const PROFILE_DEFAULTS: {
  [K in TargetProfile['kind']]: Extract<TargetProfile, { kind: K }>;
} = {
  flat: { kind: 'flat' },
  tilt: { kind: 'tilt', slope: -0.5, pivot: 1000 },
  'presence-dip': { kind: 'presence-dip', depth: -1.5 },
  'soft-treble': { kind: 'soft-treble', corner: 8000, cut: -1.5 },
};

export const PROFILE_LABELS: Record<TargetProfile['kind'], string> = {
  flat: 'Flat',
  tilt: 'Gentle tilt',
  'presence-dip': 'Presence dip (BBC style)',
  'soft-treble': 'Softened treble',
};

/** The profile's curve relative to the level reference, dB, offset included. */
export function targetProfileDb(p: TargetProfile, freq: number[]): number[] {
  const offset = p.offset ?? 0;
  if (p.kind === 'tilt') {
    return freq.map((f) => offset + (f > p.pivot ? p.slope * Math.log2(f / p.pivot) : 0));
  }
  if (p.kind === 'presence-dip' || p.kind === 'soft-treble') {
    const q = biquad(
      p.kind === 'presence-dip'
        ? { type: 'peak', freq: 3000, gain: p.depth, q: 1 }
        : { type: 'highShelf', freq: p.corner, gain: p.cut, q: Math.SQRT1_2 },
      192000,
    );
    return freq.map((f) => offset + 20 * Math.log10(abs(biquadAt(q, f, 192000))));
  }
  return freq.map(() => offset);
}
