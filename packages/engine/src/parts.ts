/**
 * Part catalogue of passive crossovers (CUSTOM_CROSSOVER.md, section 4): each
 * part has a type, with its stock values, its losses (coil DCR, capacitor ESR),
 * its rating and an indicative price.
 *
 * Coil DCR: k · (L / 1 mH)^a, fitted on Jantzen retail tables (HifiCollective,
 * Parts Express). 18 AWG air core: 0.10 mH 0.13 Ω, 0.95 mH 0.48 Ω, 12 mH
 * 2.05 Ω, 16 mH 2.7 Ω → k 0.50, a 0.59 (within 5 %). Iron core, 21 AWG
 * (14 values) k 0.40, a 0.60; 24 AWG (16 values) k 0.72, a 0.57. Across gauges
 * the DCR goes as the wire diameter^−1.7 (26 → 18 AWG air, 24 → 21 AWG iron),
 * which gives 15 AWG air (1.4 mm) k 0.28 and 18 AWG iron k 0.22. Laminated
 * cores need fewer turns again: k 0.15, an estimate.
 */

export type PartKind = 'L' | 'C' | 'R';

export type PartTypeId =
  | 'air-18'
  | 'air-15'
  | 'iron'
  | 'laminated'
  | 'mkp'
  | 'mkt'
  | 'elco'
  | 'cement-5'
  | 'cement-10'
  | 'film';

export interface PartType {
  id: PartTypeId;
  kind: PartKind;
  /** "Air-core coil, 18 AWG" … */
  label: string;
  /** Stock values, H, F or Ω, ascending. */
  values: number[];
  /** Coils: DCR = k · (L / 1 mH)^a, Ω. */
  dcr?: { k: number; a: number };
  /** Capacitors: equivalent series resistance, Ω. */
  esr?: number;
  /** Capacitors: rated voltage, V. */
  volts?: number;
  /** Resistors: rated power, W. */
  watts?: number;
  /** Indicative retail price for a value, €. */
  price: (value: number) => number;
  /** Losses estimated, not fitted on retail data. */
  estimate?: boolean;
}

const E12 = [1, 1.2, 1.5, 1.8, 2.2, 2.7, 3.3, 3.9, 4.7, 5.6, 6.8, 8.2];
const E24 = [
  1, 1.1, 1.2, 1.3, 1.5, 1.6, 1.8, 2, 2.2, 2.4, 2.7, 3, 3.3, 3.6, 3.9, 4.3, 4.7, 5.1, 5.6, 6.2, 6.8,
  7.5, 8.2, 9.1,
];
const round = (x: number) => Number(x.toPrecision(3));
/** A series over decades, from `lo` to `hi` included, times `unit`. */
function series(base: number[], lo: number, hi: number, unit: number): number[] {
  const out: number[] = [];
  for (let d = -3; d <= 4; d++) {
    for (const b of base) {
      const v = round(b * 10 ** d);
      if (v >= lo * 0.999 && v <= hi * 1.001) out.push(v * unit);
    }
  }
  return out;
}
const sorted = (xs: number[]) =>
  [...new Set(xs.map((x) => Number(x.toPrecision(6))))].sort((a, b) => a - b);

/** Coils as sold: E12, plus the round steps most makers wind (0.2, 0.25, 0.3… mH). */
const COILS = sorted([
  ...series(E12, 0.1, 10, 1e-3),
  ...[0.2, 0.25, 0.3, 0.35, 0.4, 0.5, 0.6, 0.7, 0.8, 2, 2.5, 3].map((x) => x * 1e-3),
]);

export const PART_TYPES: Record<PartTypeId, PartType> = {
  'air-18': {
    id: 'air-18',
    kind: 'L',
    label: 'Air-core coil, 18 AWG',
    values: COILS,
    dcr: { k: 0.5, a: 0.59 },
    price: (l) => 3 + 3.5 * l * 1e3,
  },
  'air-15': {
    id: 'air-15',
    kind: 'L',
    label: 'Air-core coil, 15 AWG',
    values: COILS,
    dcr: { k: 0.28, a: 0.59 },
    price: (l) => 5 + 6 * l * 1e3,
  },
  iron: {
    id: 'iron',
    kind: 'L',
    label: 'Iron-core coil, 18 AWG',
    values: COILS.filter((l) => l >= 0.47e-3 * 0.999),
    dcr: { k: 0.22, a: 0.6 },
    price: (l) => 3 + 1.2 * l * 1e3,
  },
  laminated: {
    id: 'laminated',
    kind: 'L',
    label: 'Laminated-core coil, 18 AWG',
    values: COILS.filter((l) => l >= 0.47e-3 * 0.999),
    dcr: { k: 0.15, a: 0.6 },
    price: (l) => 5 + 2 * l * 1e3,
    estimate: true,
  },
  mkp: {
    id: 'mkp',
    kind: 'C',
    label: 'Polypropylene capacitor (MKP)',
    values: series(E12, 1, 47, 1e-6),
    esr: 0.01,
    volts: 100,
    price: (c) => 0.8 + 0.15 * c * 1e6,
    estimate: true,
  },
  mkt: {
    id: 'mkt',
    kind: 'C',
    label: 'Polyester capacitor (MKT)',
    values: series(E12, 0.1, 10, 1e-6),
    esr: 0.05,
    volts: 100,
    price: (c) => 0.4 + 0.1 * c * 1e6,
    estimate: true,
  },
  elco: {
    id: 'elco',
    kind: 'C',
    label: 'Bipolar electrolytic capacitor',
    values: series(E12, 10, 330, 1e-6),
    esr: 0.3,
    volts: 63,
    price: (c) => 1 + 0.01 * c * 1e6,
    estimate: true,
  },
  'cement-5': {
    id: 'cement-5',
    kind: 'R',
    label: '5 W cement resistor',
    values: series(E24, 0.47, 100, 1),
    watts: 5,
    price: () => 0.6,
  },
  'cement-10': {
    id: 'cement-10',
    kind: 'R',
    label: '10 W cement resistor',
    values: series(E24, 0.47, 100, 1),
    watts: 10,
    price: () => 1,
  },
  film: {
    id: 'film',
    kind: 'R',
    label: 'Metal film resistor, 0.6 W',
    values: series(E24, 1, 1000, 1),
    watts: 0.6,
    price: () => 0.3,
  },
};

export const partType = (id: PartTypeId): PartType => PART_TYPES[id];
export const typesOf = (kind: PartKind): PartType[] =>
  Object.values(PART_TYPES).filter((t) => t.kind === kind);

/**
 * The type a part gets when none was chosen: the coil core asked for (air
 * below 0.47 mH, where iron cores are not sold), MKT under 1 µF, MKP up to
 * 33 µF, electrolytic above; 10 W cement resistors (metal film above 100 Ω).
 */
export function defaultPartType(
  kind: PartKind,
  value: number,
  core: 'air' | 'iron' = 'air',
): PartTypeId {
  if (kind === 'L') return core === 'iron' && value >= 0.47e-3 * 0.999 ? 'iron' : 'air-18';
  if (kind === 'C') return value < 1e-6 * 0.999 ? 'mkt' : value <= 33e-6 * 1.001 ? 'mkp' : 'elco';
  return value > 100 ? 'film' : 'cement-10';
}

/** Series loss of a part of this type, Ω: coil DCR, capacitor ESR, 0 for a resistor. */
export function typeLoss(id: PartTypeId, value: number): number {
  const t = PART_TYPES[id];
  if (t.dcr) return value > 0 ? t.dcr.k * (value / 1e-3) ** t.dcr.a : 0;
  return t.esr ?? 0;
}

const near = (a: number, b: number) => Math.abs(a / b - 1) < 0.005;

/** The stock value of this type closest to `value` (log distance). */
export function nearestStock(id: PartTypeId, value: number): number {
  const vs = PART_TYPES[id].values;
  return vs.reduce((a, b) =>
    Math.abs(Math.log(b / value)) < Math.abs(Math.log(a / value)) ? b : a,
  );
}

/** The value is sold in this type (within 0.5 %). */
export const isStock = (id: PartTypeId, value: number) =>
  value > 0 && PART_TYPES[id].values.some((v) => near(v, value));

export interface StockPair {
  values: [number, number];
  /** Capacitors in parallel, coils and resistors in series. */
  join: 'series' | 'parallel';
  value: number;
}

/**
 * Two stock values that make `value` more closely than the nearest single one:
 * capacitors in parallel, coils and resistors in series (sums either way).
 * Undefined when no pair beats the single value.
 */
export function stockPair(id: PartTypeId, value: number): StockPair | undefined {
  const t = PART_TYPES[id];
  const vs = t.values;
  const single = Math.abs(nearestStock(id, value) / value - 1);
  let best: StockPair | undefined;
  let err = single;
  for (const a of vs) {
    if (a >= value) break;
    const b = vs.reduce((x, y) => (Math.abs(a + y - value) < Math.abs(a + x - value) ? y : x));
    const e = Math.abs((a + b) / value - 1);
    if (e < err - 1e-9) {
      err = e;
      best = {
        values: [Math.max(a, b), Math.min(a, b)],
        join: t.kind === 'C' ? 'parallel' : 'series',
        value: a + b,
      };
    }
  }
  return best;
}
