import { completeness, deriveMissing, type Driver } from '@boxwright/drivers';
import { AIR_DENSITY, SPEED_OF_SOUND } from '@boxwright/units';

/** Electro-mechanical parameters used by the solver, SI units. */
export interface SimDriver {
  re: number;
  le: number;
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
  constructor(readonly missing: string[]) {
    super(`Missing driver parameters: ${missing.join(', ')}`);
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
