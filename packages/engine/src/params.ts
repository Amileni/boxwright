import { completeness, deriveMissing, type Driver } from '@boxwright/drivers';
import { AIR_DENSITY, SPEED_OF_SOUND } from '@boxwright/units';

/** Electro-mechanical parameters used by the solver, SI units. */
export interface SimDriver {
  re: number;
  le: number;
  /** Classic pure-inductor coil instead of the semi-inductance. Default false. */
  pureInductance?: boolean;
  bl: number;
  mms: number;
  cms: number;
  rms: number;
  sd: number;
  fs: number;
  qts: number;
  qes: number;
  qms: number;
  vas: number;
  xmax?: number;
  powerRms?: number;
  /** Nominal impedance, used to convert power to voltage. Falls back to Re. */
  zNominal: number;
}

export class MissingParametersError extends Error {
  readonly missing: string[];
  constructor(missing: string[]) {
    super(`Missing driver parameters: ${missing.join(', ')}`);
    this.missing = missing;
  }
}

/**
 * Convert datasheet T/S values into the mechanical parameters of the circuit.
 * Mms and Cms are recomputed from Fs and Vas so that the model reproduces the
 * datasheet's Fs, Q and Vas exactly, even when published Mms/Bl disagree.
 */
export function toSimDriver(driver: Driver): SimDriver {
  const d = deriveMissing(driver);
  const missing = completeness(d).missingForSimulation;
  if (missing.length) throw new MissingParametersError(missing);

  const ts = d.ts;
  const fs = ts.fs!.value;
  const qes = ts.qes!.value;
  const qms = ts.qms!.value;
  const vas = ts.vas!.value;
  const re = ts.re!.value;
  const sd = ts.sd!.value;
  const ws = 2 * Math.PI * fs;
  const cms = vas / (AIR_DENSITY * SPEED_OF_SOUND ** 2 * sd ** 2);
  const mms = 1 / (ws ** 2 * cms);
  const rms = (ws * mms) / qms;
  const bl = Math.sqrt((ws * mms * re) / qes);

  const sim: SimDriver = {
    re,
    le: ts.le?.value ?? 0,
    bl,
    mms,
    cms,
    rms,
    sd,
    fs,
    qes,
    qms,
    qts: 1 / (1 / qes + 1 / qms),
    vas,
    zNominal: d.electrical.zNominal?.value ?? re,
  };
  if (ts.xmax) sim.xmax = ts.xmax.value;
  if (d.electrical.powerRms) sim.powerRms = d.electrical.powerRms.value;
  return sim;
}

/** RMS voltage that delivers `watts` into the nominal impedance. */
/**
 * Voice-coil inductance (DESIGN.md, section 7.1). Datasheets give Le at 1 kHz.
 * Eddy currents in the pole make a real coil rise far slower than a pure
 * inductor above that: as a semi-inductance (Leach, Wright) Z = K·(jω)^n, the
 * pure model losing 12 dB of treble at 8 kHz on a full-range driver whose
 * datasheet curve is flat. Below 200 Hz the coil is a plain inductor (n = 1);
 * n falls smoothly to 0.6 at 2 kHz; |Z| = ω·Le at 1 kHz in every case.
 * `pure` keeps n = 1 everywhere (the classic T/S model).
 */
export const SEMI_INDUCTANCE_EXPONENT = 0.6;

export function coilImpedance(le: number, f: number, pure = false): [number, number] {
  if (le <= 0) return [0, 0];
  let n = 1;
  if (!pure) {
    const s = Math.min(1, Math.max(0, Math.log10(f / 200)));
    n = 1 - (1 - SEMI_INDUCTANCE_EXPONENT) * s;
  }
  const mag = 2 * Math.PI * 1000 * le * (f / 1000) ** n;
  const phase = (n * Math.PI) / 2;
  return [mag * Math.cos(phase), mag * Math.sin(phase)];
}

export function voltageForPower(d: Pick<SimDriver, 'zNominal'>, watts: number): number {
  return Math.sqrt(watts * d.zNominal);
}

/**
 * Upper frequency limit of the piston model: ka = 1, where the cone starts to
 * beam and breakup modes appear. Above it, T/S-based curves are indicative only.
 */
export function pistonLimit(d: Pick<SimDriver, 'sd'>): number {
  const a = Math.sqrt(d.sd / Math.PI);
  return SPEED_OF_SOUND / (2 * Math.PI * a);
}
