import { AIR_DENSITY, P_REF } from '@boxwright/units';
import {
  boxCompliance,
  portArea,
  portMass,
  radiatorAcoustics,
  radiatorTuning,
  ventedTuning,
} from './acoustics.ts';
import { abs, add, arg, c, div, inv, mul, scale, type Complex } from './complex.ts';
import { DEFAULT_FREQUENCIES } from './frequencies.ts';
import { apparentVolume, type Load } from './load.ts';
import { coilImpedance, type SimDriver } from './params.ts';

export interface SimulationOptions {
  freqs?: number[];
  /** RMS drive voltage. Default 2.83 V. */
  voltage?: number;
  /** Listening distance, m. Default 1 m. */
  distance?: number;
}

export interface Response {
  freq: number[];
  /** SPL in half-space (2π), dB. */
  spl: number[];
  /** Phase of the pressure, degrees. */
  phase: number[];
  /** Group delay, s. */
  groupDelay: number[];
  /** Electrical input impedance magnitude, Ω, and phase, degrees. */
  impedance: number[];
  impedancePhase: number[];
  /** Peak cone excursion, m. */
  excursion: number[];
  /** Peak air speed in the ports, m/s (vented only). */
  portVelocity?: number[];
  /** Peak radiator excursion, m (passive radiator only). */
  radiatorExcursion?: number[];
  voltage: number;
  /** Tuning frequency for vented / passive-radiator loads, Hz. */
  fb?: number;
}

/** Sound pressure model: half-space radiation from a small source at the distance. */
const HALF_SPACE = 2 * Math.PI;

/**
 * Lumped-element simulation (DESIGN.md, section 7.1).
 *
 *   Electrical:  V = Ze·i + Bl·u,           Ze = Re + jωLe
 *   Mechanical:  Bl·i = Zm·u − Sd·p,         Zm = Rms + jωMms + 1/(jωCms)
 *   Box node:    p·Y = −Sd·u,                Y = 1/(Rab + 1/jωCab) + 1/Ral + 1/Zvent
 *
 * With fibre fill, Cab is taken on the apparent volume and Rab (absorption, from
 * Qa) is in series with it; without, Rab = 0.
 * u is the cone velocity (positive outwards), p the box pressure. Zvent is the
 * port (jωMap) or the radiator branch (Rap + jωMap + 1/(jωCap)). The radiated
 * volume velocity is the cone plus everything leaving the box (port, radiator,
 * leaks); the far-field pressure is p_far = jωρ·U / (2π·r).
 */
export function simulate(d: SimDriver, load: Load, options: SimulationOptions = {}): Response {
  const freqs = options.freqs ?? DEFAULT_FREQUENCIES;
  const voltage = options.voltage ?? 2.83;
  const r = options.distance ?? 1;

  const vb = apparentVolume(load);
  const cab = boxCompliance(vb);
  let fb: number | undefined;
  let map = 0;
  let cap = 0;
  let rap = 0;
  if (load.kind === 'vented') {
    map = portMass(load.port);
    fb = ventedTuning(vb, load.port);
  } else if (load.kind === 'passive-radiator') {
    ({ map, cap, rap } = radiatorAcoustics(load.radiator));
    fb = radiatorTuning(vb, load.radiator);
  }
  // Leakage resistance from Ql at the reference frequency (Fb, or Fc for sealed boxes).
  let ral = Infinity;
  if (load.ql !== undefined && Number.isFinite(load.ql)) {
    ral = load.ql / (2 * Math.PI * fref(d, vb, fb) * cab);
  }
  // Absorption of the fill, from Qa at the same reference frequency.
  const rab = load.fill ? 1 / (load.fill.qa * 2 * Math.PI * fref(d, vb, fb) * cab) : 0;

  const out: Response = {
    freq: freqs,
    spl: [],
    phase: [],
    groupDelay: [],
    impedance: [],
    impedancePhase: [],
    excursion: [],
    voltage,
  };
  if (fb !== undefined) out.fb = fb;
  if (load.kind === 'vented') out.portVelocity = [];
  if (load.kind === 'passive-radiator') out.radiatorExcursion = [];
  const pressures: Complex[] = [];

  for (const f of freqs) {
    const w = 2 * Math.PI * f;
    const [lr, lx] = coilImpedance(d.le, f, d.pureInductance);
    const ze = c(d.re + lr, lx);
    const zm = c(d.rms, w * d.mms - 1 / (w * d.cms));

    let y = rab > 0 ? inv(c(rab, -1 / (w * cab))) : c(0, w * cab);
    if (Number.isFinite(ral)) y = add(y, c(1 / ral));
    let zvent: Complex | undefined;
    if (load.kind === 'vented') zvent = c(0, w * map);
    else if (load.kind === 'passive-radiator') zvent = c(rap, w * map - 1 / (w * cap));
    if (zvent) y = add(y, inv(zvent));

    // Mechanical load seen by the cone, including the box: Zm + Sd²/Y
    const zmTotal = add(zm, scale(inv(y), d.sd ** 2));
    // Electrical input impedance: Ze + Bl²/(Zm + Sd²/Y)
    const zin = add(ze, scale(inv(zmTotal), d.bl ** 2));
    const i = div(c(voltage), zin);
    const u = div(scale(i, d.bl), zmTotal);

    const uCone = scale(u, d.sd);
    const pBox = scale(div(uCone, y), -1);
    let uOut = uCone;
    if (Number.isFinite(ral)) uOut = add(uOut, scale(pBox, 1 / ral));
    if (zvent) {
      const uVent = div(pBox, zvent);
      uOut = add(uOut, uVent);
      if (load.kind === 'vented') {
        out.portVelocity!.push((Math.SQRT2 * abs(uVent)) / portArea(load.port));
      } else if (load.kind === 'passive-radiator') {
        const area = load.radiator.sd * load.radiator.count;
        out.radiatorExcursion!.push((Math.SQRT2 * abs(uVent)) / (area * w));
      }
    }

    const pFar = mul(c(0, (w * AIR_DENSITY) / (HALF_SPACE * r)), uOut);
    pressures.push(pFar);
    out.spl.push(20 * Math.log10(abs(pFar) / P_REF));
    out.phase.push((arg(pFar) * 180) / Math.PI);
    out.impedance.push(abs(zin));
    out.impedancePhase.push((arg(zin) * 180) / Math.PI);
    out.excursion.push((Math.SQRT2 * abs(u)) / w);
  }

  out.groupDelay = groupDelay(freqs, pressures);
  return out;
}

/** Reference frequency of the box losses: Fb, or Fc for a sealed box, Hz. */
const fref = (d: SimDriver, vb: number, fb: number | undefined): number =>
  fb ?? d.fs * Math.sqrt(1 + d.vas / vb);

/** −dφ/dω from the unwrapped phase, central differences. */
function groupDelay(freqs: number[], p: Complex[]): number[] {
  const phase: number[] = [];
  let offset = 0;
  for (let i = 0; i < p.length; i++) {
    let ph = arg(p[i]!) + offset;
    if (i > 0) {
      const prev = phase[i - 1]!;
      while (ph - prev > Math.PI) {
        ph -= 2 * Math.PI;
        offset -= 2 * Math.PI;
      }
      while (ph - prev < -Math.PI) {
        ph += 2 * Math.PI;
        offset += 2 * Math.PI;
      }
    }
    phase.push(ph);
  }
  return freqs.map((_, i) => {
    const a = Math.max(0, i - 1);
    const b = Math.min(freqs.length - 1, i + 1);
    const dw = 2 * Math.PI * (freqs[b]! - freqs[a]!);
    return dw > 0 ? -(phase[b]! - phase[a]!) / dw : 0;
  });
}
