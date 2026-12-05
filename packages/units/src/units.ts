/**
 * Unit catalogue. Every quantity is stored in its SI base unit; other units are
 * defined by a linear factor (and an optional offset, for temperature).
 * value_SI = value * factor + offset
 */

export type Quantity =
  | 'length'
  | 'area'
  | 'volume'
  | 'mass'
  | 'frequency'
  | 'resistance'
  | 'inductance'
  | 'capacitance'
  | 'compliance'
  | 'forceFactor'
  | 'power'
  | 'speed'
  | 'temperature'
  | 'density'
  | 'level'
  | 'time'
  | 'ratio';

export interface UnitDef {
  quantity: Quantity;
  symbol: string;
  factor: number;
  offset?: number;
}

const INCH = 0.0254;
const FOOT = 0.3048;

export const UNITS = {
  // length (SI: m)
  m: { quantity: 'length', symbol: 'm', factor: 1 },
  cm: { quantity: 'length', symbol: 'cm', factor: 1e-2 },
  mm: { quantity: 'length', symbol: 'mm', factor: 1e-3 },
  in: { quantity: 'length', symbol: 'in', factor: INCH },
  ft: { quantity: 'length', symbol: 'ft', factor: FOOT },

  // area (SI: m²)
  m2: { quantity: 'area', symbol: 'm²', factor: 1 },
  cm2: { quantity: 'area', symbol: 'cm²', factor: 1e-4 },
  mm2: { quantity: 'area', symbol: 'mm²', factor: 1e-6 },
  in2: { quantity: 'area', symbol: 'in²', factor: INCH ** 2 },

  // volume (SI: m³)
  m3: { quantity: 'volume', symbol: 'm³', factor: 1 },
  L: { quantity: 'volume', symbol: 'L', factor: 1e-3 },
  cm3: { quantity: 'volume', symbol: 'cm³', factor: 1e-6 },
  ft3: { quantity: 'volume', symbol: 'ft³', factor: FOOT ** 3 },
  in3: { quantity: 'volume', symbol: 'in³', factor: INCH ** 3 },

  // mass (SI: kg)
  kg: { quantity: 'mass', symbol: 'kg', factor: 1 },
  g: { quantity: 'mass', symbol: 'g', factor: 1e-3 },
  lb: { quantity: 'mass', symbol: 'lb', factor: 0.45359237 },

  // frequency (SI: Hz)
  Hz: { quantity: 'frequency', symbol: 'Hz', factor: 1 },
  kHz: { quantity: 'frequency', symbol: 'kHz', factor: 1e3 },

  // electrical
  ohm: { quantity: 'resistance', symbol: 'Ω', factor: 1 },
  H: { quantity: 'inductance', symbol: 'H', factor: 1 },
  mH: { quantity: 'inductance', symbol: 'mH', factor: 1e-3 },
  uH: { quantity: 'inductance', symbol: 'µH', factor: 1e-6 },
  F: { quantity: 'capacitance', symbol: 'F', factor: 1 },
  uF: { quantity: 'capacitance', symbol: 'µF', factor: 1e-6 },
  W: { quantity: 'power', symbol: 'W', factor: 1 },

  // mechanical
  m_per_N: { quantity: 'compliance', symbol: 'm/N', factor: 1 },
  mm_per_N: { quantity: 'compliance', symbol: 'mm/N', factor: 1e-3 },
  um_per_N: { quantity: 'compliance', symbol: 'µm/N', factor: 1e-6 },
  Tm: { quantity: 'forceFactor', symbol: 'T·m', factor: 1 },
  m_per_s: { quantity: 'speed', symbol: 'm/s', factor: 1 },
  kg_per_m3: { quantity: 'density', symbol: 'kg/m³', factor: 1 },

  // time (SI: s)
  s: { quantity: 'time', symbol: 's', factor: 1 },
  ms: { quantity: 'time', symbol: 'ms', factor: 1e-3 },

  // level (dB, kept as is)
  dB: { quantity: 'level', symbol: 'dB', factor: 1 },
  ratio: { quantity: 'ratio', symbol: '', factor: 1 },

  // temperature (SI here: °C, the engine only uses it as an input)
  C: { quantity: 'temperature', symbol: '°C', factor: 1 },
  F_deg: { quantity: 'temperature', symbol: '°F', factor: 5 / 9, offset: -32 * (5 / 9) },
} as const satisfies Record<string, UnitDef>;

export type UnitId = keyof typeof UNITS;

/** Convert a value expressed in `unit` to SI. */
export function toSI(value: number, unit: UnitId): number {
  const u: UnitDef = UNITS[unit];
  return value * u.factor + (u.offset ?? 0);
}

/** Convert an SI value to `unit`. */
export function fromSI(value: number, unit: UnitId): number {
  const u: UnitDef = UNITS[unit];
  return (value - (u.offset ?? 0)) / u.factor;
}

/** Convert between two units of the same quantity. Throws if quantities differ. */
export function convert(value: number, from: UnitId, to: UnitId): number {
  if (UNITS[from].quantity !== UNITS[to].quantity) {
    throw new Error(
      `Cannot convert ${UNITS[from].quantity} (${from}) to ${UNITS[to].quantity} (${to})`,
    );
  }
  return fromSI(toSI(value, from), to);
}
