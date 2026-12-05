import { SPEED_OF_SOUND } from '@boxwright/units';
import { abs, add, arg, c, div, mul, scale, type Complex } from './complex.ts';

/**
 * Active crossovers and the sum of the ways (DESIGN.md, section 7.5).
 *
 * Filters are the analog prototypes (what a DSP crossover block reproduces
 * closely below a quarter of its sample rate): Butterworth orders 1–4,
 * Linkwitz-Riley 2 and 4, Bessel 2–4 normalised to −3 dB at the corner.
 */

export type FilterFamily = 'BW' | 'LR' | 'BE';

export interface CrossoverFilter {
  family: FilterFamily;
  order: number;
  /** Corner frequency, Hz. */
  freq: number;
}

/** Orders each family offers. */
export const FAMILY_ORDERS: Record<FilterFamily, number[]> = {
  BW: [1, 2, 3, 4],
  LR: [2, 4],
  BE: [2, 3, 4],
};

export const FAMILY_LABELS: Record<FilterFamily, string> = {
  BW: 'Butterworth',
  LR: 'Linkwitz-Riley',
  BE: 'Bessel',
};

/** Low-pass denominators, ascending powers of s, corner at ω = 1. */
function denominator(family: FilterFamily, order: number): number[] {
  const mulPoly = (a: number[], b: number[]) => {
    const out = new Array<number>(a.length + b.length - 1).fill(0);
    a.forEach((x, i) => b.forEach((y, j) => (out[i + j]! += x * y)));
    return out;
  };
  const bw: Record<number, number[]> = {
    1: [1, 1],
    2: [1, Math.SQRT2, 1],
    3: mulPoly([1, 1], [1, 1, 1]),
    4: mulPoly([1, 0.765367, 1], [1, 1.847759, 1]),
  };
  if (family === 'BW') return bw[order] ?? bw[2]!;
  if (family === 'LR') {
    const half = bw[order / 2] ?? bw[2]!;
    return mulPoly(half, half);
  }
  // Bessel, delay-normalised, then scaled to −3 dB at ω = 1.
  const raw: Record<number, number[]> = {
    2: [3, 3, 1],
    3: [15, 15, 6, 1],
    4: [105, 105, 45, 10, 1],
  };
  const p = raw[order] ?? raw[2]!;
  const mag = (w: number) => {
    const h = evalPoly(
      p.map((x) => x / p[0]!),
      c(0, w),
    );
    return 1 / abs(h);
  };
  let lo = 0.1;
  let hi = 10;
  for (let i = 0; i < 60; i++) {
    const mid = Math.sqrt(lo * hi);
    if (mag(mid) > Math.SQRT1_2) lo = mid;
    else hi = mid;
  }
  const k = Math.sqrt(lo * hi);
  // H(s) = 1 / P(s·k), normalised so P(0) = 1.
  return p.map((x, i) => (x / p[0]!) * k ** i);
}

function evalPoly(coef: number[], s: Complex): Complex {
  let out = c(0);
  for (let i = coef.length - 1; i >= 0; i--) out = add(mul(out, s), c(coef[i]!));
  return out;
}

/** Complex response of a low-pass or high-pass filter at f. */
export function filterAt(kind: 'lp' | 'hp', f: CrossoverFilter, freq: number): Complex {
  const den = denominator(f.family, f.order);
  const x = freq / f.freq;
  // High-pass: substitute s → 1/s.
  const s = kind === 'lp' ? c(0, x) : div(c(1), c(0, x));
  return div(c(den[0]!), evalPoly(den, s));
}

export interface WaySignal {
  /** Driver response on the grid: magnitude dB and phase, radians. */
  db: number[];
  phase: number[];
  highPass?: CrossoverFilter;
  lowPass?: CrossoverFilter;
  /** Passive network transfer on the same grid (replaces the filters). */
  transfer?: Complex[];
  /** dB. */
  gain: number;
  inverted: boolean;
  /** Electrical delay, s. */
  delay: number;
  /** Driver centre on the baffle from the listening axis (x right, y up), and the depth of its acoustic centre behind the baffle, m. */
  position: { x: number; y: number; z: number };
}

export interface SystemResponse {
  freq: number[];
  /** Sum at the listening point, dB and degrees. */
  db: number[];
  phase: number[];
  /** Each way as it reaches the listening point, dB. */
  ways: number[][];
}

/**
 * Complex sum of the ways at a listening point on the axis, `distance` in front
 * of the baffle. Path differences turn into delays and level differences
 * relative to the axis, so the result keeps the 1 m sensitivity scale.
 */
export function sumWays(freq: number[], ways: WaySignal[], distance = 2): SystemResponse {
  const out: SystemResponse = { freq, db: [], phase: [], ways: ways.map(() => []) };
  const paths = ways.map((w) => Math.hypot(w.position.x, w.position.y, distance + w.position.z));
  freq.forEach((f, i) => {
    const omega = 2 * Math.PI * f;
    let total = c(0);
    ways.forEach((w, k) => {
      let h = scale(
        c(Math.cos(w.phase[i]!), Math.sin(w.phase[i]!)),
        10 ** ((w.db[i]! + w.gain) / 20),
      );
      if (w.highPass) h = mul(h, filterAt('hp', w.highPass, f));
      if (w.lowPass) h = mul(h, filterAt('lp', w.lowPass, f));
      if (w.transfer) h = mul(h, w.transfer[i]!);
      if (w.inverted) h = scale(h, -1);
      const t = w.delay + (paths[k]! - distance) / SPEED_OF_SOUND;
      h = mul(h, c(Math.cos(-omega * t), Math.sin(-omega * t)));
      h = scale(h, distance / paths[k]!);
      out.ways[k]!.push(20 * Math.log10(abs(h) || 1e-12));
      total = add(total, h);
    });
    out.db.push(20 * Math.log10(abs(total) || 1e-12));
    out.phase.push((arg(total) * 180) / Math.PI);
  });
  return out;
}
