import {
  PART_TYPES,
  abs,
  biquad,
  biquadAt,
  c,
  mul,
  isStock,
  nearestStock,
  netPartType,
  parallelImpedance,
  solveNetlist,
  type Complex,
} from '@boxwright/engine';
import { computeProject } from './compute.ts';
import { adaptWays, blankCircuit, circuitsFromSystem, customBasis } from './custom-crossover.ts';
import { targetImpedance } from './impedance.ts';
import { complexZ, sumWithTransfers, type SystemResult } from './system.ts';
import type { CrossoverSnapshot, CustomCrossover, Project, WayCircuit } from './types.ts';

/**
 * Optimise and Recalculate for custom crossovers (CUSTOM_CROSSOVER.md,
 * section 8).
 */

/** Band of the fit and of the "no longer matches" warning, Hz. */
export const FIT_BAND: [number, number] = [200, 15000];
/** The Notes warning past this deviation of the sum from its target, dB. */
export const MATCH_LIMIT = 2;

/** Largest deviation of the sum from its target in the fit band, dB. */
export function customMismatch(sys: SystemResult): number {
  let m = 0;
  sys.sum.db.forEach((v, i) => {
    const f = sys.sum.freq[i]!;
    if (f >= FIT_BAND[0] && f <= FIT_BAND[1] && Number.isFinite(v)) {
      m = Math.max(m, Math.abs(v - sys.target[i]!));
    }
  });
  return m;
}

export interface OptimiseOptions {
  /** Parts changed by hand are kept too ("Keep my edits, recalculate the rest"). */
  keepEdited?: boolean;
}

export interface OptimiseResult {
  ways: WayCircuit[];
  /** RMS deviation of the sum from its target, 200 Hz – 15 kHz, dB. */
  before: number;
  after: number;
  /** Parts whose value moved. */
  moved: number;
}

/**
 * Fit the values of the unlocked parts to the target: log-scale coordinate
 * descent, then each value snapped to the stock of its type, then each part
 * tried on its neighbouring stock values. The circuit (branches, types,
 * locks) is kept. The speaker's impedance stays above its floor.
 */
export function optimiseCustom(
  project: Project,
  sys: SystemResult,
  custom: CustomCrossover,
  opts: OptimiseOptions = {},
): OptimiseResult {
  const freq = sys.sum.freq;
  // Every other point: twice as fast, the curves are smooth.
  const idx = freq.flatMap((_, i) => (i % 2 === 0 ? [i] : []));
  const f = idx.map((i) => freq[i]!);
  const loads = sys.ways.map((w) => {
    const z = complexZ(w.impedance, w.impedancePhase);
    return idx.map((i) => z[i]!);
  });
  // A DSP in front: its EQ stays as it is while the network moves.
  const eq = (sys.inputEq ?? []).map((b) => biquad(b));
  const inputH = eq.length
    ? f.map((x) => eq.reduce((h, q) => mul(h, biquadAt(q, x)), c(1)))
    : undefined;
  const target = idx.map((i) => sys.target[i]!);
  const inBand = f.map((x) => x >= FIT_BAND[0] && x <= FIT_BAND[1]);
  // Each way near its own slope too, so the crossover points hold.
  const wayTargets = sys.ways.map((w) => idx.map((i) => w.targetDb?.[i] ?? NaN));
  const wayBand = sys.ways.map((_, k) =>
    f.map((x, j) => {
      const t = wayTargets[k]![j]!;
      const top = Math.max(...wayTargets[k]!.filter(Number.isFinite));
      return x >= 100 && x <= 18000 && Number.isFinite(t) && t > top - 12;
    }),
  );
  const rated = targetImpedance(project);
  const floor = rated ? 0.8 * rated : undefined;

  const nets: WayCircuit[] = sys.ways.map((_, k) =>
    structuredClone(custom.ways[k] ?? blankCircuit()),
  );
  type Solved = { h: Complex[]; zin: Complex[] } | undefined;
  const solve = (k: number): Solved => {
    const r = solveNetlist(nets[k]!, f, loads[k]!);
    if (!r) return undefined;
    return { h: inputH ? r.h.map((x, j) => mul(x, inputH[j]!)) : r.h, zin: r.zin };
  };
  const solved: Solved[] = nets.map((_, k) => solve(k));

  const deviation = (s: Solved[]) => {
    if (s.some((x) => !x)) return Infinity;
    const sum = sumWithTransfers(
      sys,
      s.map((x) => x!.h),
      idx,
    );
    let e = 0;
    let n = 0;
    sum.db.forEach((v, j) => {
      if (!inBand[j]) return;
      e += (v - target[j]!) ** 2;
      n++;
    });
    return Math.sqrt(e / (n || 1));
  };
  const cost = (s: Solved[]) => {
    const dev = deviation(s);
    if (!Number.isFinite(dev)) return Infinity;
    let e = dev * dev;
    // Each way on its own slope, lightly.
    s.forEach((x, k) => {
      const w = sys.ways[k]!;
      let ew = 0;
      let n = 0;
      x!.h.forEach((h, j) => {
        if (!wayBand[k]![j]) return;
        const db = w.db[idx[j]!]! + 20 * Math.log10(abs(h) || 1e-12) + w.gain;
        ew += (db - wayTargets[k]![j]!) ** 2;
        n++;
      });
      e += (0.3 * ew) / (n || 1);
    });
    if (floor) {
      const zt = parallelImpedance(s.map((x) => x!.zin));
      const low = Math.min(...zt.filter((_, j) => f[j]! >= 20).map((z) => abs(z)));
      if (low < floor) e += 4 * (floor - low) ** 2;
    }
    return e;
  };

  const free = nets.flatMap((net, k) =>
    net.parts
      .filter((p) => !p.locked && !(opts.keepEdited && p.edited) && p.value > 0)
      .map((p) => ({ way: k, part: p, range: PART_TYPES[netPartType(p)].values })),
  );
  const before = deviation(solved);
  const start = free.map((x) => x.part.value);
  let best = cost(solved);
  const tryValue = (i: number, v: number) => {
    const { way, part } = free[i]!;
    const old = part.value;
    part.value = v;
    const s = solve(way);
    const trial = solved.map((x, k) => (k === way ? s : x));
    const e = cost(trial);
    if (e < best - 1e-9) {
      best = e;
      solved[way] = s;
      return true;
    }
    part.value = old;
    return false;
  };

  // 1. Coordinate descent on a log scale, within the type's stock range.
  for (let step = 1.3; step > 1.01; step = Math.sqrt(step)) {
    for (let pass = 0; pass < 6; pass++) {
      let moved = false;
      free.forEach((x, i) => {
        const lo = x.range[0]! / 1.5;
        const hi = x.range.at(-1)! * 1.5;
        for (const k of [step, 1 / step]) {
          const v = Math.min(hi, Math.max(lo, x.part.value * k));
          if (v !== x.part.value && tryValue(i, v)) {
            moved = true;
            break;
          }
        }
      });
      if (!moved) break;
    }
  }
  // 2. Stock values: the nearest of each part's type, then its neighbours.
  free.forEach((x) => (x.part.value = nearestStock(netPartType(x.part), x.part.value)));
  nets.forEach((_, k) => (solved[k] = solve(k)));
  best = cost(solved);
  for (let pass = 0; pass < 3; pass++) {
    let moved = false;
    free.forEach((x, i) => {
      const values = PART_TYPES[netPartType(x.part)].values;
      const at = values.findIndex((v) => Math.abs(v / x.part.value - 1) < 1e-6);
      for (const j of [at - 1, at + 1]) {
        const v = values[j];
        if (v !== undefined && tryValue(i, v)) {
          moved = true;
          break;
        }
      }
    });
    if (!moved) break;
  }
  const after = deviation(solved);
  const moved = free.filter((x, i) => Math.abs(x.part.value / start[i]! - 1) > 1e-6).length;
  // Never worse than what the user had, when it was all stock already.
  const wasStock = free.every((x, i) => isStock(netPartType(x.part), start[i]!));
  if (!(after < before - 1e-3) && wasStock) {
    return { ways: custom.ways, before, after: before, moved: 0 };
  }
  // A value Boxwright chose is no longer the user's.
  free.forEach((x, i) => {
    if (Math.abs(x.part.value / start[i]! - 1) > 1e-6) delete x.part.edited;
  });
  return { ways: nets, before, after, moved };
}

// ---- Recalculate ---------------------------------------------------------------

/** The network Boxwright calculates for this project, with the custom target. */
export function recalculatedWays(
  project: Project,
  custom: CustomCrossover,
  density?: (materialId: string) => number | undefined,
): WayCircuit[] {
  const p = structuredClone(project);
  p.crossover = { ...p.crossover!, custom: { ...custom, ways: [] } };
  const sys = computeProject(p, density).system;
  return sys ? circuitsFromSystem(sys) : custom.ways;
}

/** Snapshots kept by a project (section 9). */
export const MAX_SNAPSHOTS = 5;

/**
 * The custom crossover with a snapshot of its current state added. When the
 * list is full, the oldest automatic snapshot makes room; undefined when every
 * snapshot is the user's (they choose which to delete).
 */
export function withSnapshot(
  custom: CustomCrossover,
  name: string,
  automatic = false,
  now = new Date(),
): CustomCrossover | undefined {
  const snaps = [...custom.snapshots];
  if (snaps.length >= MAX_SNAPSHOTS) {
    const auto = snaps.findIndex((s) => s.automatic);
    if (auto < 0) return undefined;
    snaps.splice(auto, 1);
  }
  let k = 1;
  while (snaps.some((s) => s.id === `s${k}`) || custom.snapshots.some((s) => s.id === `s${k}`)) k++;
  const snap: CrossoverSnapshot = {
    id: `s${k}`,
    name,
    createdAt: now.toISOString(),
    ...(automatic ? { automatic: true } : {}),
    ways: structuredClone(custom.ways),
    target: structuredClone(custom.target),
  };
  return { ...custom, snapshots: [...snaps, snap] };
}

/**
 * Recalculate: an automatic "Before recalculation" snapshot, then the
 * calculated network in place of the circuit. Undefined when the snapshots
 * are full of the user's own.
 */
export function recalculateCustom(
  project: Project,
  custom: CustomCrossover,
  density?: (materialId: string) => number | undefined,
): CustomCrossover | undefined {
  const saved = withSnapshot(custom, 'Before recalculation', true);
  if (!saved) return undefined;
  return { ...saved, basedOn: 'calculated', ways: recalculatedWays(project, custom, density) };
}

// ---- Changes upstream ------------------------------------------------------------

export type ChangeChoice = 'nothing' | 'keep-edits' | 'everything';

/**
 * The custom crossover after the user's answer to a change upstream
 * (section 8). `sys` is the system of the project as it is now. "Everything"
 * snapshots first; with the snapshots full of the user's own, it goes ahead
 * without one only when `withoutSnapshot` is set (undefined otherwise).
 */
export function resolveChange(
  project: Project,
  sys: SystemResult,
  answer: ChangeChoice,
  opts: {
    density?: (materialId: string) => number | undefined;
    withoutSnapshot?: boolean;
  } = {},
): CustomCrossover | undefined {
  const custom = project.crossover?.custom;
  if (!custom) return undefined;
  const basis = customBasis(project);
  if (answer === 'nothing') return { ...custom, basis };
  if (answer === 'everything') {
    const next =
      recalculateCustom(project, custom, opts.density) ??
      (opts.withoutSnapshot
        ? {
            ...custom,
            basedOn: 'calculated',
            ways: recalculatedWays(project, custom, opts.density),
          }
        : undefined);
    return next && { ...next, basis };
  }
  // Keep the edits: the circuits fitted to the ways, then Optimise around
  // every part changed by hand.
  const fresh =
    custom.ways.length === sys.ways.length
      ? custom.ways
      : adaptWays(custom.ways, recalculatedWays(project, custom, opts.density));
  const adapted = { ...custom, ways: fresh };
  const r = optimiseCustom(project, sys, adapted, { keepEdited: true });
  return { ...adapted, ways: r.ways, basis };
}

/** True when the circuit was made for other drivers, points, load or target. */
export const customOutdated = (project: Project): boolean => {
  const custom = project.crossover?.custom;
  return !!custom && custom.basis !== undefined && custom.basis !== customBasis(project);
};
