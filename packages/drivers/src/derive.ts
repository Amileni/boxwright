import { AIR_DENSITY, SPEED_OF_SOUND } from '@boxwright/units';
import { PARAM_UNITS, type Driver, type Sourced, type TsParam } from './types.ts';

const RHO_C2 = AIR_DENSITY * SPEED_OF_SOUND ** 2;
const TWO_PI = 2 * Math.PI;

export const CALC_SOURCE = 'calc';

export interface DriverIssue {
  level: 'error' | 'warning' | 'info';
  params: string[];
  message: string;
}

type Values = Partial<Record<TsParam, number>>;

/**
 * Exact relations between Thiele-Small parameters. Each rule computes one
 * parameter from others. Sources: Small, "Direct-radiator loudspeaker system
 * analysis", JAES 1972; standard textbook relations.
 */
interface Rule {
  out: TsParam;
  from: TsParam[];
  calc: (v: Required<Values>) => number;
}

const RULES: Rule[] = [
  { out: 'qts', from: ['qes', 'qms'], calc: (v) => 1 / (1 / v.qes + 1 / v.qms) },
  { out: 'qes', from: ['qts', 'qms'], calc: (v) => 1 / (1 / v.qts - 1 / v.qms) },
  { out: 'qms', from: ['qts', 'qes'], calc: (v) => 1 / (1 / v.qts - 1 / v.qes) },
  // Vas = rho c^2 Sd^2 Cms
  { out: 'cms', from: ['vas', 'sd'], calc: (v) => v.vas / (RHO_C2 * v.sd ** 2) },
  { out: 'vas', from: ['cms', 'sd'], calc: (v) => RHO_C2 * v.sd ** 2 * v.cms },
  { out: 'sd', from: ['vas', 'cms'], calc: (v) => Math.sqrt(v.vas / (RHO_C2 * v.cms)) },
  // Fs = 1 / (2 pi sqrt(Mms Cms))
  { out: 'mms', from: ['fs', 'cms'], calc: (v) => 1 / ((TWO_PI * v.fs) ** 2 * v.cms) },
  { out: 'cms', from: ['fs', 'mms'], calc: (v) => 1 / ((TWO_PI * v.fs) ** 2 * v.mms) },
  { out: 'fs', from: ['mms', 'cms'], calc: (v) => 1 / (TWO_PI * Math.sqrt(v.mms * v.cms)) },
  // Qes = 2 pi Fs Mms Re / Bl^2
  {
    out: 'bl',
    from: ['fs', 'mms', 're', 'qes'],
    calc: (v) => Math.sqrt((TWO_PI * v.fs * v.mms * v.re) / v.qes),
  },
  {
    out: 'qes',
    from: ['fs', 'mms', 're', 'bl'],
    calc: (v) => (TWO_PI * v.fs * v.mms * v.re) / v.bl ** 2,
  },
];

/** Tolerances used to compare a published value with the value implied by the others. */
const CONSISTENCY: { out: TsParam; from: TsParam[]; tolerance: number; label: string }[] = [
  { out: 'qts', from: ['qes', 'qms'], tolerance: 0.03, label: '1/Qts = 1/Qes + 1/Qms' },
  { out: 'vas', from: ['cms', 'sd'], tolerance: 0.1, label: 'Vas = ρc²·Sd²·Cms' },
  { out: 'fs', from: ['mms', 'cms'], tolerance: 0.05, label: 'Fs = 1/(2π√(Mms·Cms))' },
  { out: 'qes', from: ['fs', 'mms', 're', 'bl'], tolerance: 0.1, label: 'Qes = 2π·Fs·Mms·Re/Bl²' },
];

function values(driver: Driver): Values {
  const out: Values = {};
  for (const [k, s] of Object.entries(driver.ts)) {
    if (s && Number.isFinite(s.value)) out[k as TsParam] = s.value;
  }
  return out;
}

function has(v: Values, keys: TsParam[]): v is Values & Required<Pick<Values, TsParam>> {
  return keys.every((k) => v[k] !== undefined && Number.isFinite(v[k]) && v[k] > 0);
}

/**
 * Return a copy of the driver where every missing T/S parameter that can be
 * computed exactly from the others is filled in, with status "derived".
 * Never overwrites an existing value. Never guesses.
 */
export function deriveMissing(driver: Driver): Driver {
  const v = values(driver);
  const added: Partial<Record<TsParam, Sourced>> = {};
  let changed = true;
  while (changed) {
    changed = false;
    for (const rule of RULES) {
      if (v[rule.out] !== undefined) continue;
      if (!has(v, rule.from)) continue;
      const result = rule.calc(v as Required<Values>);
      if (!Number.isFinite(result) || result <= 0) continue;
      v[rule.out] = result;
      added[rule.out] = {
        value: result,
        unit: PARAM_UNITS[rule.out],
        source: CALC_SOURCE,
        status: 'derived',
      };
      changed = true;
    }
  }
  if (Object.keys(added).length === 0) return driver;
  return {
    ...driver,
    sources: {
      ...driver.sources,
      [CALC_SOURCE]: driver.sources[CALC_SOURCE] ?? {
        type: 'calculation',
        label: 'Derived from the other parameters',
      },
    },
    ts: { ...driver.ts, ...added },
  };
}

/** Plausible ranges (SI) for a direct-radiator driver; outside → warning. */
const RANGES: Partial<Record<TsParam, [number, number]>> = {
  fs: [5, 5000],
  qts: [0.1, 3],
  qes: [0.1, 5],
  qms: [0.5, 50],
  vas: [1e-6, 3],
  re: [0.5, 100],
  le: [0, 0.01],
  sd: [1e-4, 0.5],
  xmax: [0, 0.06],
  bl: [0.5, 60],
  mms: [1e-4, 1.5],
  cms: [1e-6, 0.01],
};

/** Consistency and plausibility checks on published values. */
export function checkDriver(driver: Driver): DriverIssue[] {
  const issues: DriverIssue[] = [];
  const published: Values = {};
  for (const [k, s] of Object.entries(driver.ts)) {
    if (s && s.status !== 'derived') published[k as TsParam] = s.value;
  }

  for (const c of CONSISTENCY) {
    if (published[c.out] === undefined || !has(published, c.from)) continue;
    const rule = RULES.find((r) => r.out === c.out && r.from.join() === c.from.join());
    if (!rule) continue;
    const implied = rule.calc(published as Required<Values>);
    const given = published[c.out]!;
    const diff = Math.abs(implied - given) / given;
    if (diff > c.tolerance) {
      issues.push({
        level: 'warning',
        params: [c.out, ...c.from],
        message: `Inconsistent values: ${c.label} gives ${c.out} = ${fmt(implied)}, datasheet says ${fmt(given)} (${Math.round(diff * 100)} % apart).`,
      });
    }
  }

  for (const [k, range] of Object.entries(RANGES)) {
    const s = driver.ts[k as TsParam];
    if (!s) continue;
    if (s.value < range[0] || s.value > range[1]) {
      issues.push({
        level: 'warning',
        params: [k],
        message: `${k} = ${fmt(s.value)} ${s.unit} is outside the usual range (${fmt(range[0])} – ${fmt(range[1])}). Check the unit.`,
      });
    }
  }

  for (const [k, s] of Object.entries({ ...driver.ts, ...driver.mechanical })) {
    if (s?.status === 'estimated') {
      issues.push({
        level: 'info',
        params: [k],
        message: `${k} is an estimate: confirm it from the datasheet.`,
      });
    }
    if (s?.status === 'conflict') {
      issues.push({ level: 'warning', params: [k], message: `Sources disagree on ${k}.` });
    }
  }

  return issues;
}

/** Parameters the low-frequency simulation cannot run without (after derivation). */
export const REQUIRED_FOR_SIMULATION: TsParam[] = ['fs', 'qes', 'qms', 'vas', 're', 'sd'];

export interface Completeness {
  /** Missing parameters needed by the simulation. Empty → simulation possible. */
  missingForSimulation: TsParam[];
  /** Useful but optional: excursion limit, inductance, power. */
  missingOptional: string[];
  /** Mechanical data needed for the enclosure geometry. */
  missingMechanical: string[];
  hasCurves: boolean;
}

export function completeness(driver: Driver): Completeness {
  const d = deriveMissing(driver);
  const missingForSimulation = REQUIRED_FOR_SIMULATION.filter((p) => !d.ts[p]);
  const missingOptional: string[] = [];
  if (!d.ts.xmax) missingOptional.push('xmax');
  if (!d.ts.le) missingOptional.push('le');
  if (!d.electrical.powerRms) missingOptional.push('powerRms');
  const missingMechanical = (['outerDiameter', 'cutoutDiameter', 'depth'] as const).filter(
    (p) => !d.mechanical[p],
  );
  return {
    missingForSimulation,
    missingOptional,
    missingMechanical,
    hasCurves: Boolean(d.curves?.frd || d.curves?.zma),
  };
}

function fmt(x: number): string {
  return Number(x.toPrecision(3)).toString();
}
