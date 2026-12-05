import { UNITS, fromSI, type UnitId } from './units.ts';

export interface FormatOptions {
  /** Significant digits, default 3. */
  digits?: number;
  locale?: string;
}

/** Format an SI value in the given display unit, e.g. formatSI(0.0266, 'L') → "26.6 L". */
export function formatSI(valueSI: number, unit: UnitId, options: FormatOptions = {}): string {
  const { digits = 3, locale = 'en' } = options;
  if (!Number.isFinite(valueSI)) return `— ${UNITS[unit].symbol}`;
  const v = fromSI(valueSI, unit);
  const text = new Intl.NumberFormat(locale, {
    maximumSignificantDigits: digits,
  }).format(v);
  return `${text} ${UNITS[unit].symbol}`;
}
