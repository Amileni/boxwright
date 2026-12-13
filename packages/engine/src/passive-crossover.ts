import { abs, add, c, div, inv, mul, type Complex } from './complex.ts';
import { filterAt, type CrossoverFilter } from './crossover.ts';
import { PART_TYPES, defaultPartType, typeLoss, type PartKind, type PartTypeId } from './parts.ts';
import {
  STANDARD_CAPACITORS,
  STANDARD_INDUCTORS,
  STANDARD_RESISTORS,
  nearestStandard,
  type CoilCore,
} from './filters.ts';

/**
 * Passive crossovers (DESIGN.md, section 7.5): a ladder network between the
 * amplifier and each driver, solved with the driver's complex impedance (ZMA or
 * model). Values are fitted so that the ACOUSTIC response of the way (driver ×
 * network) follows the target slope, then snapped to stock parts.
 */

export type { PartKind } from './parts.ts';

export interface NetPart {
  kind: PartKind;
  /** H, F or Ω. */
  value: number;
  /** Coils: core of this coil (default: the ladder's). */
  core?: CoilCore;
  /** Catalogue type (default: `defaultPartType` for its value and core). */
  type?: PartTypeId;
  /** Tolerance the part needs, as a fraction (0.05 = ±5 %), once checked. */
  tolerance?: number;
}

/** Tolerances parts are sold in, loosest first. */
export const TOLERANCES = [0.1, 0.05, 0.02, 0.01];

/** Fit as closely as stock parts allow, or trade a little accuracy for fewer, cheaper parts. */
export type CrossoverGoal = 'precision' | 'cost';

export type ElementRole = 'filter' | 'pad' | 'zobel' | 'baffle';

/** One rung of the ladder, placed in series or across the line. */
export interface NetElement {
  place: 'series' | 'shunt';
  parts: NetPart[];
  /** How its parts are joined. Default series. */
  join?: 'series' | 'parallel';
  role: ElementRole;
}

export interface Ladder {
  elements: NetElement[];
  core: CoilCore;
}

/** Catalogue type of a part: its own, or the default for its value and core. */
export const typeOfPart = (p: NetPart, core: CoilCore = 'air'): PartTypeId =>
  p.type ?? defaultPartType(p.kind, p.value, p.core ?? core);

function partZ(p: NetPart, w: number, core: CoilCore): Complex {
  if (p.kind === 'R') return c(p.value);
  const loss = typeLoss(typeOfPart(p, core), p.value);
  if (p.kind === 'C') return c(loss, -1 / (w * p.value));
  return c(loss, w * p.value);
}

/**
 * Typical retail price of a part, € (indicative, to rank designs): 10 W cement
 * resistor; film capacitor by µF; 18 AWG coil by mH, air core dearer than iron.
 */
export function partCost(p: NetPart, core: CoilCore = 'air'): number {
  return PART_TYPES[typeOfPart(p, core)].price(p.value);
}

export const ladderCost = (l: Ladder): number =>
  l.elements.reduce((s, e) => s + e.parts.reduce((a, p) => a + partCost(p, l.core), 0), 0);

/** Values every shop has (E6), for the cost-optimised goal. */
export const CHEAP_STOCK: Record<PartKind, number[]> = {
  L: [0.1, 0.15, 0.22, 0.33, 0.47, 0.68, 1, 1.5, 2.2, 3.3, 4.7, 6.8].map((x) => x * 1e-3),
  C: [0.47, 0.68, 1, 1.5, 2.2, 3.3, 4.7, 6.8, 10, 15, 22, 33, 47, 68, 100].map((x) => x * 1e-6),
  R: [0.47, 0.68, 1, 1.5, 2.2, 3.3, 4.7, 6.8, 10, 15, 22, 33, 47],
};

/** Cost goal: coils of 1 mH and more on an iron core (cheaper, smaller, less resistance). */
export const coilCoreFor = (goal: CrossoverGoal, value: number, core: CoilCore): CoilCore =>
  goal === 'cost' && value >= 1e-3 ? 'iron' : core;

/** dB of fit traded for one euro of parts in the cost goal. */
export const COST_WEIGHT = 0.08;
/**
 * In the precision goal the price weighs a little, only to choose between
 * equally good designs (a 10 mH coil doing the work of a resistor never wins).
 */
export const PRECISION_COST_WEIGHT = 0.01;
export const costWeight = (goal: CrossoverGoal) =>
  goal === 'cost' ? COST_WEIGHT : PRECISION_COST_WEIGHT;

const elementZ = (e: NetElement, w: number, core: CoilCore) =>
  e.join === 'parallel'
    ? inv(e.parts.reduce((y, p) => add(y, inv(partZ(p, w, core))), c(0)))
    : e.parts.reduce((z, p) => add(z, partZ(p, w, core)), c(0));

/**
 * Transfer (driver voltage / amplifier voltage) and input impedance of the
 * ladder loaded by the driver, from the load back to the amplifier.
 */
export function ladderResponse(
  net: Ladder,
  freqs: number[],
  load: Complex[],
): { h: Complex[]; zin: Complex[] } {
  const h: Complex[] = [];
  const zin: Complex[] = [];
  freqs.forEach((f, i) => {
    const w = 2 * Math.PI * f;
    let v = c(1);
    let cur = inv(load[i]!);
    for (let k = net.elements.length - 1; k >= 0; k--) {
      const e = net.elements[k]!;
      const z = elementZ(e, w, net.core);
      if (e.place === 'shunt') cur = add(cur, div(v, z));
      else v = add(v, mul(cur, z));
    }
    h.push(inv(v));
    zin.push(div(v, cur));
  });
  return { h, zin };
}

export interface PassiveWayInput {
  freqs: number[];
  /** Driver alone on the baffle, dB at 2.83 V. */
  driverDb: number[];
  /** Driver impedance, complex. */
  load: Complex[];
  highPass?: CrossoverFilter;
  lowPass?: CrossoverFilter;
  /** Level the way should reach in its band, dB. */
  targetLevel: number;
  core: CoilCore;
  /** Zobel across the driver (woofer). */
  zobel?: { r: number; c: number };
  /** The amplifier load of this way should not fall below this, Ω. */
  minImpedance?: number;
  /** Add a baffle step cell (coil ∥ resistor in series) to the way (woofer). */
  baffleStep?: boolean;
  /** Lowest frequency the way's fit looks at, Hz (default 60). */
  bandLow?: number;
  /** Shape added to the target, dB (the share of the baffle step left in). */
  targetShape?: number[];
  /** Allow an L-pad (not on a woofer: it would only waste power). Default true. */
  allowPad?: boolean;
  /** Default precision. */
  goal?: CrossoverGoal;
}

export interface PassiveWay {
  ladder: Ladder;
  /** Weighted RMS error to the target, dB, after snapping to stock parts. */
  error: number;
  /** Indicative price of the parts, €. */
  cost: number;
  h: Complex[];
  zin: Complex[];
}

/** Target acoustic response of the way, dB. */
export function wayTarget(input: PassiveWayInput): number[] {
  return input.freqs.map((f, i) => {
    let t = c(1);
    if (input.highPass) t = mul(t, filterAt('hp', input.highPass, f));
    if (input.lowPass) t = mul(t, filterAt('lp', input.lowPass, f));
    return input.targetLevel + 20 * Math.log10(abs(t)) + (input.targetShape?.[i] ?? 0);
  });
}

/** Ladder template for the way: high-pass, low-pass, L-pad, Zobel. */
function template(
  input: PassiveWayInput,
  pad: boolean,
  orders: { hp: number; lp: number } = {
    hp: input.highPass?.order ?? 0,
    lp: input.lowPass?.order ?? 0,
  },
): NetElement[] {
  const els: NetElement[] = [];
  if (input.baffleStep) {
    els.push({
      place: 'series',
      join: 'parallel',
      parts: [
        { kind: 'L', value: 0 },
        { kind: 'R', value: 0 },
      ],
      role: 'baffle',
    });
  }
  const hpOrder = orders.hp;
  const lpOrder = orders.lp;
  for (let k = 0; k < hpOrder; k++) {
    els.push({
      place: k % 2 === 0 ? 'series' : 'shunt',
      parts: [{ kind: k % 2 === 0 ? 'C' : 'L', value: 0 }],
      role: 'filter',
    });
  }
  for (let k = 0; k < lpOrder; k++) {
    els.push({
      place: k % 2 === 0 ? 'series' : 'shunt',
      parts: [{ kind: k % 2 === 0 ? 'L' : 'C', value: 0 }],
      role: 'filter',
    });
  }
  if (pad) {
    els.push({ place: 'series', parts: [{ kind: 'R', value: 0 }], role: 'pad' });
    els.push({ place: 'shunt', parts: [{ kind: 'R', value: 0 }], role: 'pad' });
  }
  if (input.zobel) {
    els.push({
      place: 'shunt',
      parts: [
        { kind: 'R', value: input.zobel.r },
        { kind: 'C', value: input.zobel.c },
      ],
      role: 'zobel',
    });
  }
  return els;
}

/**
 * Starting values: Butterworth ladder prototypes (g_k = 2·sin((2k−1)π/2n)) for
 * a load R0, scaled by `scale`; the L-pad from the level to lose.
 */
function initialValues(
  els: NetElement[],
  input: PassiveWayInput,
  r0: number,
  padDb: number,
  scale: number,
) {
  const g = (k: number, n: number) => 2 * Math.sin(((2 * k - 1) * Math.PI) / (2 * n));
  // Orders as built (the template may be simpler than the target).
  let hpN = 0;
  for (const e of els) {
    if (e.role !== 'filter') continue;
    const k = e.parts[0]!.kind;
    if ((e.place === 'series' && k === 'C') || (e.place === 'shunt' && k === 'L')) hpN++;
    else break;
  }
  const lpN = els.filter((e) => e.role === 'filter').length - hpN;
  const wHp = 2 * Math.PI * (input.highPass?.freq ?? 1000);
  const wLp = 2 * Math.PI * (input.lowPass?.freq ?? 1000);
  const k = 10 ** (-Math.max(padDb, 0.5) / 20);
  let n = 0;
  for (const e of els) {
    const p = e.parts[0]!;
    if (e.role === 'zobel') continue;
    if (e.role === 'baffle') {
      // A 3–6 dB shelf around 400 Hz to start from.
      e.parts[0]!.value = r0 / (2 * Math.PI * 400);
      e.parts[1]!.value = r0 * 0.7;
      continue;
    }
    if (e.role === 'pad') {
      p.value = e.place === 'series' ? r0 * (1 - k) : (r0 * k) / (1 - k);
      continue;
    }
    n++;
    if (n <= hpN) {
      const gk = g(n, hpN);
      p.value = p.kind === 'C' ? scale / (gk * r0 * wHp) : (scale * r0) / (gk * wHp);
    } else {
      const gk = g(n - hpN, lpN);
      p.value = p.kind === 'L' ? (scale * gk * r0) / wLp : (scale * gk) / (r0 * wLp);
    }
  }
}

/** Stock values per part kind. */
export const STOCK: Record<PartKind, number[]> = {
  L: STANDARD_INDUCTORS,
  C: STANDARD_CAPACITORS,
  R: [0.47, 0.56, 0.68, 0.82, ...STANDARD_RESISTORS],
};

/**
 * Fit one way: continuous optimisation of the part values (log scale,
 * coordinate descent) on the acoustic target, then snapping to stock values and
 * a search among the neighbouring stock values.
 */
export function designPassiveWay(input: PassiveWayInput): PassiveWay {
  const { freqs } = input;
  const target = wayTarget(input);
  // Band where the way plays, plus an octave of stop band each side.
  const lo = input.highPass ? input.highPass.freq / 4 : (input.bandLow ?? 60);
  const hi = input.lowPass ? input.lowPass.freq * 4 : 16000;
  const idx = freqs.flatMap((f, i) => (f >= lo && f <= hi ? [i] : []));
  const sub = idx.map((i) => freqs[i]!);
  const subLoad = idx.map((i) => input.load[i]!);
  const floor = input.targetLevel - 30;
  // The slope around the crossover points matters most.
  const points = [input.highPass?.freq, input.lowPass?.freq].filter((f): f is number => !!f);
  const weight = sub.map((f) => (points.some((p) => f > p / 2 && f < p * 2) ? 3 : 1));
  const wsum = weight.reduce((a, b) => a + b, 0) || 1;
  // An L-pad must not drop the load much below the driver's own impedance.
  // Never below the speaker's floor (80 % of its rating), nor much below the
  // driver's own minimum (an L-pad must not load the amplifier more).
  const zMin = Math.max(input.minImpedance ?? 0, 0.9 * Math.min(...subLoad.map((z) => abs(z))));

  const error = (els: NetElement[]) => {
    const { h, zin } = ladderResponse({ elements: els, core: input.core }, sub, subLoad);
    let s = 0;
    let lowest = Infinity;
    idx.forEach((i, k) => {
      const got = input.driverDb[i]! + 20 * Math.log10(abs(h[k]!) || 1e-12);
      const e = Math.max(got, floor) - Math.max(target[i]!, floor);
      s += weight[k]! * e * e;
      lowest = Math.min(lowest, abs(zin[k]!));
    });
    const dip = Math.max(0, zMin - lowest);
    // An amplifier load under the limit is a hard fault, not a trade-off.
    return Math.sqrt(s / wsum) + 20 * dip * dip;
  };

  // Level the driver has above the target in its band: what a pad must take off.
  const band = idx.filter((i) => {
    const f = freqs[i]!;
    return (
      (!input.highPass || f > input.highPass.freq * 1.5) &&
      (!input.lowPass || f < input.lowPass.freq / 1.5)
    );
  });
  const excess =
    band.reduce((s, i) => s + input.driverDb[i]! - input.targetLevel, 0) / (band.length || 1);
  const fRef = input.highPass?.freq ?? input.lowPass?.freq ?? 1000;
  const iRef = freqs.findIndex((f) => f >= fRef);
  const r0 = Math.max(2, abs(input.load[Math.max(0, iRef)]!));

  const goal = input.goal ?? 'precision';
  const stock = goal === 'cost' ? CHEAP_STOCK : STOCK;
  const cost = (els: NetElement[]) => ladderCost({ elements: els, core: input.core });
  // What is minimised: the fit, plus the price in the cost goal.
  const score = (els: NetElement[]) => error(els) + costWeight(goal) * cost(els);
  const snap = (p: NetPart, value: number) => {
    p.value = value;
    if (p.kind === 'L') p.core = coilCoreFor(goal, value, input.core);
  };

  // Templates: the target's order; in the cost goal also one order less on each
  // side (the driver's own roll-off may do the rest).
  const hp0 = input.highPass?.order ?? 0;
  const lp0 = input.lowPass?.order ?? 0;
  const orders: { hp: number; lp: number }[] = [{ hp: hp0, lp: lp0 }];
  if (goal === 'cost') {
    if (hp0 > 1) orders.push({ hp: hp0 - 1, lp: lp0 });
    if (lp0 > 1) orders.push({ hp: hp0, lp: lp0 - 1 });
  }
  const candidates: NetElement[][] = [];
  for (const o of orders) {
    for (const pad of excess > 1 && input.allowPad !== false ? [true, false] : [false]) {
      for (const scale of goal === 'cost' ? [1, 0.7] : [1, 0.7, 1.4]) {
        const els = template(input, pad, o);
        initialValues(els, input, r0, excess, scale);
        candidates.push(els);
      }
    }
  }

  let best: { els: NetElement[]; e: number } | undefined;
  for (const els of candidates) {
    const tunable = els.flatMap((e) => (e.role === 'zobel' ? [] : e.parts));
    let e = error(els);
    let step = 0.4;
    for (let round = 0; round < 80 && step > 0.004; round++) {
      let improved = false;
      for (const p of tunable) {
        for (const dir of [1, -1]) {
          const old = p.value;
          p.value = old * Math.exp(dir * step);
          const ne = error(els);
          if (ne < e - 1e-6) {
            e = ne;
            improved = true;
          } else p.value = old;
        }
      }
      if (!improved) step /= 2;
    }
    // Stock values, then the neighbours of each.
    for (const p of tunable) snap(p, nearestStandard(p.value, stock[p.kind]));
    e = score(els);
    for (let pass = 0; pass < 3; pass++) {
      let changed = false;
      for (const p of tunable) {
        const list = stock[p.kind];
        const at = list.indexOf(p.value);
        for (const j of [at - 1, at + 1]) {
          if (j < 0 || j >= list.length) continue;
          const old = p.value;
          snap(p, list[j]!);
          const ne = score(els);
          if (ne < e - 1e-6) {
            e = ne;
            changed = true;
          } else snap(p, old);
        }
      }
      if (!changed) break;
    }
    if (!best || e < best.e - 0.05) best = { els, e };
  }

  // Parts that barely help go: a series part is shorted, a shunt part left out.
  // Precision: when the fit worsens by 0.15 dB at most. Cost: whenever the
  // trade-off improves, the fit never worsening by more than 1 dB.
  const fit0 = error(best!.els);
  for (;;) {
    let pick: { els: NetElement[]; s: number } | undefined;
    for (let k = 0; k < best!.els.length; k++) {
      const without = best!.els.filter((_, i) => i !== k);
      const fit = error(without);
      const s = score(without);
      const ok =
        goal === 'cost' ? s <= best!.e + 1e-6 && fit <= fit0 + 1 : fit <= error(best!.els) + 0.15;
      if (ok && (!pick || s < pick.s)) pick = { els: without, s };
    }
    if (!pick) break;
    best = { els: pick.els, e: Math.min(pick.s, best!.e) };
  }
  const ladder: Ladder = { elements: best!.els, core: input.core };
  const full = ladderResponse(ladder, freqs, input.load);
  return { ladder, error: error(best!.els), cost: ladderCost(ladder), ...full };
}

/** Parallel ways as the amplifier sees them, Ω (complex). */
export function parallelImpedance(zs: Complex[][]): Complex[] {
  return zs[0]!.map((_, i) => inv(zs.reduce((y, z) => add(y, inv(z[i]!)), c(0))));
}
