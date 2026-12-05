import {
  boxCompliance,
  portLengthFor,
  portPipeResonance,
  radiatorResonance,
  radiatorTuning,
} from './acoustics.ts';
import type { PassiveRadiator, PassiveRadiatorLoad, Port, SealedLoad, VentedLoad } from './load.ts';
import { DEFAULT_PORT_VELOCITY } from './metrics.ts';
import { voltageForPower, type SimDriver } from './params.ts';
import { simulate } from './simulate.ts';

export interface DesignNote {
  level: 'error' | 'warning' | 'info';
  message: string;
}

export interface SealedDesign {
  load: SealedLoad;
  qtc: number;
  fc: number;
  notes: DesignNote[];
}

export interface VentedDesign {
  load: VentedLoad;
  fb: number;
  notes: DesignNote[];
}

export interface RadiatorDesign {
  load: PassiveRadiatorLoad;
  fb: number;
  /** Free-air resonance of the radiator (response notch). */
  fp: number;
  /** True when the radiator is computed, not picked from the bank. */
  generic: boolean;
  /** Mass to add to a real radiator to reach Fb, kg. */
  addedMass?: number;
  /** Excursion each radiator needs (Sd·Xmax rule), m. */
  requiredXmax?: number;
  notes: DesignNote[];
}

/** Sealed alignment, spec section 3: α = (Qtc/Qts)² − 1, Vb = Vas/α, Fc = Fs·Qtc/Qts. */
export function designSealed(
  d: SimDriver,
  opts: { qtc?: number; maxVolume?: number } = {},
): SealedDesign {
  const notes: DesignNote[] = [];
  let qtc = opts.qtc ?? 0.707;
  if (qtc <= d.qts * 1.05) {
    qtc = Math.max(0.707, d.qts * 1.15);
    notes.push({
      level: 'warning',
      message: `Qts (${d.qts.toFixed(2)}) is high: a sealed box cannot reach a lower Qtc. Using Qtc ${qtc.toFixed(2)}.`,
    });
  }
  let vb = d.vas / ((qtc / d.qts) ** 2 - 1);
  if (opts.maxVolume && vb > opts.maxVolume) {
    vb = opts.maxVolume;
    qtc = d.qts * Math.sqrt(1 + d.vas / vb);
    notes.push({
      level: 'info',
      message: `Volume limited to ${(vb * 1000).toFixed(1)} L, which raises Qtc to ${qtc.toFixed(2)}.`,
    });
  }
  if (qtc > 1.0) {
    notes.push({ level: 'warning', message: `Qtc ${qtc.toFixed(2)} gives a peaky, boomy bass.` });
  }
  const fc = d.fs * Math.sqrt(1 + d.vas / vb);
  return { load: { kind: 'sealed', vb }, qtc, fc, notes };
}

/** Sealed box of a given net volume: Qtc = Qts·√(1 + Vas/Vb), Fc = Fs·√(1 + Vas/Vb). */
export function sealedForVolume(d: SimDriver, vb: number): SealedDesign {
  const k = Math.sqrt(1 + d.vas / vb);
  const qtc = d.qts * k;
  const notes: DesignNote[] = [];
  if (qtc > 1.0)
    notes.push({ level: 'warning', message: `Qtc ${qtc.toFixed(2)} gives a peaky, boomy bass.` });
  if (qtc < 0.55)
    notes.push({ level: 'info', message: `Qtc ${qtc.toFixed(2)}: very damped, early roll-off.` });
  return { load: { kind: 'sealed', vb }, qtc, fc: d.fs * k, notes };
}

/** Passive radiator rms from its Qms: Rms = 2π·fp·Mms / Qms. */
export function radiatorRms(r: { mms: number; cms: number; qms: number }): number {
  const fp = 1 / (2 * Math.PI * Math.sqrt(r.mms * r.cms));
  return (2 * Math.PI * fp * r.mms) / r.qms;
}

/**
 * Box volume and tuning for vented and passive-radiator boxes. Empirical
 * QB3-type approximations (Keele): Vb = 15·Qts^2.87·Vas, Fb = Fs·(Vas/Vb)^0.31.
 */
function ventedBox(d: SimDriver, maxVolume?: number): { vb: number; fb: number; limited: boolean } {
  let vb = 15 * d.qts ** 2.87 * d.vas;
  let limited = false;
  if (maxVolume && vb > maxVolume) {
    vb = maxVolume;
    limited = true;
  }
  return { vb, fb: d.fs * (d.vas / vb) ** 0.31, limited };
}

/** Common inner diameters of round ports (PVC pipes and port kits), m. */
export const PORT_DIAMETERS = [
  0.025, 0.032, 0.04, 0.05, 0.063, 0.075, 0.09, 0.1, 0.11, 0.125, 0.16, 0.2,
];

export interface VentedOptions {
  maxVolume?: number;
  /** Amplifier power used to size the port, W. */
  power: number;
  maxPortVelocity?: number;
  endCorrection?: number;
  /** Force a tuning instead of the automatic one. */
  fb?: number;
  vb?: number;
  /** Flared mouths: round-over radius as a fraction of the bore radius. */
  flareRatio?: number;
  /** Bore diameters to try, m. Default: common tube sizes. */
  diameters?: number[];
  /** Longest acceptable port, m. Default 2.5·∛Vb (a straight tube). */
  maxLength?: number;
}

/** Bores a 3D-printed port can have: 20 to 120 mm in 5 mm steps. */
export const PRINTED_PORT_DIAMETERS = Array.from({ length: 21 }, (_, i) => 0.02 + i * 0.005);

/**
 * Air speed limit at the bore of a flared port, m/s. Flared mouths make far less
 * turbulence noise than square-cut tubes (rule of thumb, 17 m/s for tubes).
 */
export const FLARED_PORT_VELOCITY = 20;

/** Vented alignment + smallest port that keeps the air speed under the limit. */
export function designVented(d: SimDriver, opts: VentedOptions): VentedDesign {
  const notes: DesignNote[] = [];
  const auto = ventedBox(d, opts.maxVolume);
  const vb = opts.vb ?? auto.vb;
  const fb = opts.fb ?? (opts.vb ? d.fs * (d.vas / vb) ** 0.31 : auto.fb);
  if (auto.limited && !opts.vb) {
    notes.push({ level: 'info', message: `Volume limited to ${(vb * 1000).toFixed(1)} L.` });
  }
  if (d.qts > 0.6) {
    notes.push({
      level: 'warning',
      message: `Qts ${d.qts.toFixed(2)} is high for a vented box: expect a hump in the bass.`,
    });
  }
  const vMax = opts.maxPortVelocity ?? DEFAULT_PORT_VELOCITY;
  const endCorrection = opts.endCorrection ?? 1.46;
  const power = d.powerRms ? Math.min(opts.power, d.powerRms) : opts.power;
  const voltage = voltageForPower(d, power);
  const maxLength = opts.maxLength ?? 2.5 * Math.cbrt(vb);

  let chosen: Port | undefined;
  let fallback: Port | undefined;
  for (const count of [1, 2]) {
    for (const diameter of opts.diameters ?? PORT_DIAMETERS) {
      const base = {
        diameter,
        count,
        endCorrection,
        ...(opts.flareRatio ? { flare: (opts.flareRatio * diameter) / 2 } : {}),
      };
      const length = portLengthFor(vb, fb, base);
      if (length < 0.01) continue;
      const port: Port = { ...base, length };
      fallback = port;
      if (length > maxLength) continue;
      const r = simulate(d, { kind: 'vented', vb, port, ql: 7 }, { voltage });
      const peak = Math.max(...(r.portVelocity ?? [0]));
      if (peak <= vMax) {
        chosen = port;
        break;
      }
    }
    if (chosen) break;
  }
  if (!chosen) {
    chosen = fallback ?? { diameter: PORT_DIAMETERS[0]!, count: 1, endCorrection, length: 0.01 };
    notes.push({
      level: 'warning',
      message: `No port fits: either too long for the box or air speed above ${vMax} m/s at ${Math.round(power)} W. Consider a passive radiator.`,
    });
  }
  const pipe = portPipeResonance(chosen);
  notes.push({
    level: 'info',
    message: `Port pipe resonance near ${pipe.toFixed(0)} Hz: damping material in the box, away from the inner mouth, keeps it quiet.`,
  });
  return { load: { kind: 'vented', vb, port: chosen, ql: 7 }, fb, notes };
}

export interface RadiatorOptions {
  maxVolume?: number;
  /** A real radiator from the bank (one unit). Omit for a computed one. */
  radiator?: Omit<PassiveRadiator, 'count'>;
  count?: number;
  /** Radiator Qms used for computed radiators. */
  qmp?: number;
  fb?: number;
  vb?: number;
}

/** Ratio of the radiator's own resonance to Fb for computed radiators. */
const GENERIC_FP_RATIO = 0.6;

/**
 * Passive-radiator alignment, same box and tuning as the vented one.
 * Displacement rule (spec 3): the radiators together should move about twice
 * the air volume of the driver, Sd·Xmax.
 */
export function designPassiveRadiator(d: SimDriver, opts: RadiatorOptions = {}): RadiatorDesign {
  const notes: DesignNote[] = [];
  const auto = ventedBox(d, opts.maxVolume);
  const vb = opts.vb ?? auto.vb;
  const fb = opts.fb ?? (opts.vb ? d.fs * (d.vas / vb) ** 0.31 : auto.fb);
  const count = opts.count ?? 1;
  const cab = boxCompliance(vb);
  const wb = 2 * Math.PI * fb;

  if (!opts.radiator) {
    // Same area as the driver; compliance so that fp = 0.6·Fb, mass to reach Fb.
    const sd = d.sd;
    const r2 = GENERIC_FP_RATIO ** 2;
    const capTotal = (cab * (1 - r2)) / r2;
    const wp = GENERIC_FP_RATIO * wb;
    const mapTotal = 1 / (wp ** 2 * capTotal);
    const cms = capTotal / count / sd ** 2;
    const mms = mapTotal * count * sd ** 2;
    const qmp = opts.qmp ?? 6;
    const rms = (wp * mms) / qmp;
    const requiredXmax = d.xmax ? (2 * d.sd * d.xmax) / (count * sd) : undefined;
    const radiator: PassiveRadiator = { sd, mms, cms, rms, count };
    if (requiredXmax) radiator.xmax = requiredXmax;
    notes.push({
      level: 'info',
      message: `Computed radiator: pick a real one with about ${(sd * 1e4).toFixed(0)} cm² and ${requiredXmax ? `${(requiredXmax * 1000).toFixed(1)} mm Xmax` : 'twice the driver displacement'}, then add mass to reach ${fb.toFixed(0)} Hz.`,
    });
    const design: RadiatorDesign = {
      load: { kind: 'passive-radiator', vb, radiator, ql: 7 },
      fb: radiatorTuning(vb, radiator),
      fp: radiatorResonance(radiator),
      generic: true,
      notes,
    };
    if (requiredXmax) design.requiredXmax = requiredXmax;
    return design;
  }

  const real = opts.radiator;
  const capTotal = real.cms * real.sd ** 2 * count;
  const ceff = (cab * capTotal) / (cab + capTotal);
  const mapTotal = 1 / (wb ** 2 * ceff);
  const neededMms = mapTotal * count * real.sd ** 2;
  let addedMass = neededMms - real.mms;
  if (addedMass < 0) {
    addedMass = 0;
    notes.push({
      level: 'warning',
      message: `This radiator is too heavy to tune as low as ${fb.toFixed(0)} Hz: the box tunes higher.`,
    });
  }
  const radiator: PassiveRadiator = { ...real, mms: real.mms + addedMass, count };
  const displacement = real.xmax ? real.sd * real.xmax * count : undefined;
  if (displacement && d.xmax && displacement < 2 * d.sd * d.xmax) {
    notes.push({
      level: 'warning',
      message: `Radiator displacement is ${(displacement / (d.sd * d.xmax)).toFixed(1)}× the driver's; about 2× is recommended.`,
    });
  }
  const design: RadiatorDesign = {
    load: { kind: 'passive-radiator', vb, radiator, ql: 7 },
    fb: radiatorTuning(vb, radiator),
    fp: radiatorResonance(radiator),
    generic: false,
    addedMass,
    notes,
  };
  if (d.xmax) design.requiredXmax = (2 * d.sd * d.xmax) / (count * real.sd);
  return design;
}
