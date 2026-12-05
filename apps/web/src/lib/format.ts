import { formatSI, type UnitId } from '@boxwright/units';

export const fmt = (valueSI: number | undefined, unit: UnitId, digits = 3): string =>
  valueSI === undefined ? '—' : formatSI(valueSI, unit, { digits });

export const hz = (f: number | undefined) =>
  f === undefined ? '—' : `${f < 100 ? f.toFixed(1) : f.toFixed(0)} Hz`;
export const litres = (m3: number | undefined) => fmt(m3, 'L');
export const mm = (m: number | undefined) => (m === undefined ? '—' : `${Math.round(m * 1000)} mm`);
export const db = (x: number | undefined) =>
  x === undefined || !Number.isFinite(x) ? '—' : `${x.toFixed(0)} dB`;
