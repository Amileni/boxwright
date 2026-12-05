import { optimiseVentedTuning } from '@boxwright/engine';
import { analyseDriver, computeProject } from './compute.ts';
import { effectiveTargets } from './targets.ts';
import type { LoadChoice, Project } from './types.ts';

export interface PortOptimisation {
  /** What to store in the project load. */
  load: LoadChoice;
  vb: number;
  fb: number;
  f3: number;
  /** Bass bump above the passband, dB. */
  peak: number;
  /** Candidate rank that was buildable (0 = the best response). */
  rank: number;
}

export type PortOptimisationResult =
  { ok: true; best: PortOptimisation } | { ok: false; reason: string };

/**
 * Best vented design for the project (DESIGN.md, section 10.7): the deepest flat
 * response within the volume limit whose port can be built in this box (air
 * speed, length, route for printed ports). Candidates come from the tuning
 * optimiser; each is sized and checked with the full project calculation.
 */
export function optimisePort(
  project: Project,
  densityOf: (materialId: string) => number | undefined = () => undefined,
  opts: { maxPeak?: number; tries?: number } = {},
): PortOptimisationResult {
  if (!project.driver) return { ok: false, reason: 'Choose a driver first.' };
  const state = analyseDriver(project.driver);
  if (!state.sim) return { ok: false, reason: 'The driver data is incomplete.' };
  const targets = effectiveTargets(project.context, project.targets);
  const candidates = optimiseVentedTuning(state.sim, {
    ...(targets.maxVolume ? { maxVolume: targets.maxVolume } : {}),
    maxPeak: opts.maxPeak ?? 0.5,
  });
  if (!candidates.length)
    return { ok: false, reason: 'No flat vented alignment exists for this driver.' };

  const tries = Math.min(candidates.length, opts.tries ?? 40);
  for (let rank = 0; rank < tries; rank++) {
    const c = candidates[rank]!;
    const load: LoadChoice = {
      kind: 'vented',
      vb: c.vb,
      fb: c.fb,
      radiatorFace: project.load.radiatorFace,
      ...(project.load.portStyle ? { portStyle: project.load.portStyle } : {}),
      ...(project.load.portFlare !== undefined ? { portFlare: project.load.portFlare } : {}),
      ...(project.load.portWall !== undefined ? { portWall: project.load.portWall } : {}),
    };
    const trial = computeProject({ ...project, load }, densityOf);
    const sel = trial.selected;
    if (!sel || sel.load.kind !== 'vented' || sel.disqualified) continue;
    if (sel.notes.some((n) => n.message.startsWith('No port fits'))) continue;
    if (!trial.box || trial.box.portFit === 'too-long') continue;
    return {
      ok: true,
      best: {
        load: { ...load, portDiameter: sel.load.port.diameter, portCount: sel.load.port.count },
        vb: c.vb,
        fb: c.fb,
        f3: c.f3,
        peak: c.peak,
        rank,
      },
    };
  }
  return {
    ok: false,
    reason:
      'No buildable port for the best alignments: the port would be too long or too fast. Try a printed (folded) port, a larger box or a passive radiator.',
  };
}
