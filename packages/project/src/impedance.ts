import type { ProjectResult } from './compute.ts';
import type { Project } from './types.ts';

/**
 * Impedance of the finished speaker (DESIGN.md, section 10.14). IEC 60268-5:
 * the impedance may not fall below 80 % of the rated (nominal) value.
 */
export const STANDARD_IMPEDANCES = [2, 4, 6, 8, 16];

/** Nominal impedance wanted for the speaker, Ω: the user's, else the main driver's. */
export function targetImpedance(project: Project): number | undefined {
  if (project.targets.impedance) return project.targets.impedance;
  const d = project.driver;
  if (!d) return undefined;
  return d.electrical.zNominal?.value ?? (d.ts.re ? nominalFromMinimum(d.ts.re.value) : undefined);
}

/** The largest standard rating a minimum impedance allows (minimum ≥ 80 % of it). */
export function nominalFromMinimum(min: number): number {
  // 0.05 Ω of tolerance: the model is not closer than that.
  return [...STANDARD_IMPEDANCES].reverse().find((n) => min >= 0.8 * n - 0.05) ?? 2;
}

export interface SpeakerImpedance {
  /** What the amplifier sees, Ω, on the response grid. */
  curve: number[];
  min: number;
  minFreq: number;
  /** Rating the speaker can carry. */
  nominal: number;
  /** Where it comes from. */
  source: 'passive crossover' | 'passive filter' | 'driver';
}

/**
 * The impedance the amplifier sees: through the passive crossover, through a
 * single-driver passive network, or the driver in its box. Undefined with an
 * active crossover (each driver has its own amplifier channel).
 */
export function speakerImpedance(
  project: Project,
  result: ProjectResult,
): SpeakerImpedance | undefined {
  const sel = result.selected;
  if (!sel) return undefined;
  const freq = sel.response.freq;
  let curve: number[] | undefined;
  let source: SpeakerImpedance['source'] = 'driver';
  const sys = result.system;
  if (sys && sys.ways.length > 1) {
    if (!sys.totalImpedance) return undefined;
    curve = sys.totalImpedance;
    source = 'passive crossover';
  } else if (result.filters?.impedance) {
    curve = result.filters.impedance;
    source = 'passive filter';
  } else {
    curve =
      sys?.ways[0]?.impedanceSource === 'zma' ? sys.ways[0].impedance : sel.response.impedance;
  }
  let at = -1;
  curve.forEach((z, i) => {
    if (freq[i]! < 20 || freq[i]! > 20000 || !Number.isFinite(z)) return;
    if (at < 0 || z < curve![at]!) at = i;
  });
  if (at < 0) return undefined;
  return {
    curve,
    min: curve[at]!,
    minFreq: freq[at]!,
    nominal: nominalFromMinimum(curve[at]!),
    source,
  };
}
