import { voltageForPower, type SimDriver } from './params.ts';
import type { Response } from './simulate.ts';

/**
 * Passband reference level: mean SPL between 3·Fs and 6·Fs, where a direct
 * radiator is flat in the T/S model whatever the loading.
 */
export function passbandLevel(r: Response, fs: number): number {
  let sum = 0;
  let n = 0;
  r.freq.forEach((f, i) => {
    if (f >= 3 * fs && f <= 6 * fs) {
      sum += r.spl[i]!;
      n++;
    }
  });
  if (n === 0) return Math.max(...r.spl);
  return sum / n;
}

/**
 * Frequency where the response first falls `drop` dB below the passband,
 * scanning downwards from 3·Fs. Linear interpolation on log frequency.
 * Undefined if the response never drops that far within the grid.
 */
export function cutoff(r: Response, fs: number, drop: number): number | undefined {
  const ref = passbandLevel(r, fs) - drop;
  let i = r.freq.findIndex((f) => f >= 3 * fs);
  if (i < 0) i = r.freq.length - 1;
  for (; i > 0; i--) {
    const a = r.spl[i - 1]!;
    const b = r.spl[i]!;
    if (a < ref && b >= ref) {
      const t = (ref - a) / (b - a);
      const la = Math.log(r.freq[i - 1]!);
      const lb = Math.log(r.freq[i]!);
      return Math.exp(la + t * (lb - la));
    }
  }
  return undefined;
}

export type Limit = 'power' | 'excursion' | 'port' | 'radiator';

export interface MaxSpl {
  freq: number[];
  spl: number[];
  limit: Limit[];
  /** Voltage allowed at each frequency. */
  voltage: number[];
}

export interface Limits {
  /** Amplifier power, W (capped by the driver rating if known). */
  power: number;
  /** Maximum peak port air speed, m/s. */
  portVelocity: number;
  /** Radiator Xmax, m, if known. */
  radiatorXmax?: number;
}

export const DEFAULT_PORT_VELOCITY = 17;

/**
 * Maximum SPL per frequency: the response scales linearly with the voltage, so
 * each limit gives a maximum voltage; the smallest one wins.
 */
export function maxSpl(d: SimDriver, r: Response, limits: Limits): MaxSpl {
  const power = d.powerRms ? Math.min(limits.power, d.powerRms) : limits.power;
  const vPower = voltageForPower(d, power);
  const out: MaxSpl = { freq: r.freq, spl: [], limit: [], voltage: [] };
  r.freq.forEach((_, i) => {
    const candidates: [number, Limit][] = [[vPower, 'power']];
    if (d.xmax) candidates.push([(d.xmax / r.excursion[i]!) * r.voltage, 'excursion']);
    if (r.portVelocity) {
      candidates.push([(limits.portVelocity / r.portVelocity[i]!) * r.voltage, 'port']);
    }
    if (r.radiatorExcursion && limits.radiatorXmax) {
      candidates.push([(limits.radiatorXmax / r.radiatorExcursion[i]!) * r.voltage, 'radiator']);
    }
    let best = candidates[0]!;
    for (const cnd of candidates) if (cnd[0] < best[0]) best = cnd;
    out.voltage.push(best[0]);
    out.limit.push(best[1]);
    out.spl.push(r.spl[i]! + 20 * Math.log10(best[0] / r.voltage));
  });
  return out;
}

/** Mean of `values` over frequencies in [f1, f2]. */
export function meanOver(freq: number[], values: number[], f1: number, f2: number): number {
  let s = 0;
  let n = 0;
  freq.forEach((f, i) => {
    if (f >= f1 && f <= f2) {
      s += values[i]!;
      n++;
    }
  });
  return n ? s / n : Number.NaN;
}

/** Interpolated value at frequency f (log-frequency, linear value). */
export function valueAt(freq: number[], values: number[], f: number): number {
  if (f <= freq[0]!) return values[0]!;
  for (let i = 1; i < freq.length; i++) {
    if (freq[i]! >= f) {
      const t = Math.log(f / freq[i - 1]!) / Math.log(freq[i]! / freq[i - 1]!);
      return values[i - 1]! + t * (values[i]! - values[i - 1]!);
    }
  }
  return values[values.length - 1]!;
}
