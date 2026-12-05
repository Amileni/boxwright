import {
  checkDriver,
  completeness,
  deriveMissing,
  estimateMechanical,
  type Driver,
  type DriverIssue,
} from '@boxwright/drivers';
import {
  designPassiveRadiator,
  designVented,
  evaluate,
  pistonLimit,
  portLengthFor,
  radiatorRms,
  recommend,
  sealedForVolume,
  toSimDriver,
  type Candidate,
  type LoadKind,
  type Recommendation,
  type SimDriver,
  type Targets,
} from '@boxwright/engine';
import { sizeRectangularBox, type BoxResult } from '@boxwright/geometry';
import { effectiveTargets } from './targets.ts';
import type { LoadChoice, Project } from './types.ts';

export interface DriverState {
  driver: Driver;
  issues: DriverIssue[];
  missing: string[];
  sim?: SimDriver;
  /** Upper limit of the piston model, Hz. */
  pistonLimit?: number;
}

export function analyseDriver(raw: Driver): DriverState {
  const driver = estimateMechanical(deriveMissing(raw));
  const missing = completeness(driver).missingForSimulation;
  const state: DriverState = { driver, issues: checkDriver(driver), missing };
  if (!missing.length) {
    state.sim = toSimDriver(driver);
    state.pistonLimit = pistonLimit(state.sim);
  }
  return state;
}

export function hasLoadOverrides(choice: LoadChoice): boolean {
  return (
    choice.vb !== undefined ||
    choice.fb !== undefined ||
    choice.portDiameter !== undefined ||
    choice.portCount !== undefined ||
    choice.radiator !== undefined ||
    (choice.radiatorCount ?? 1) !== 1
  );
}

/** Design for one loading, honouring the user's overrides. */
export function designFor(
  sim: SimDriver,
  kind: LoadKind,
  choice: LoadChoice,
  targets: Targets,
): Candidate {
  const maxVolume = targets.maxVolume;
  if (kind === 'sealed') {
    const vb = choice.vb;
    if (vb !== undefined) return evaluate(sim, 'sealed', sealedForVolume(sim, vb), targets);
  }
  const common = {
    ...(maxVolume ? { maxVolume } : {}),
    ...(choice.vb !== undefined ? { vb: choice.vb } : {}),
    ...(choice.fb !== undefined ? { fb: choice.fb } : {}),
  };
  if (kind === 'vented') {
    const design = designVented(sim, { ...common, power: targets.power });
    if (choice.portDiameter !== undefined || choice.portCount !== undefined) {
      const port = { ...design.load.port };
      if (choice.portDiameter !== undefined) port.diameter = choice.portDiameter;
      if (choice.portCount !== undefined) port.count = choice.portCount;
      port.length = portLengthFor(design.load.vb, design.fb, port);
      if (port.length < 0.005) {
        design.notes.push({
          level: 'error',
          message: 'This port is too wide for the box: its length would be negative.',
        });
        port.length = 0.005;
      }
      design.load = { ...design.load, port };
    }
    return evaluate(sim, 'vented', design, targets);
  }
  if (kind === 'passive-radiator') {
    const r = choice.radiator;
    const design = designPassiveRadiator(sim, {
      ...common,
      count: choice.radiatorCount ?? 1,
      ...(r
        ? {
            radiator: {
              sd: r.sd,
              mms: r.mms,
              cms: r.cms,
              rms: radiatorRms(r),
              ...(r.xmax !== undefined ? { xmax: r.xmax } : {}),
            },
          }
        : {}),
    });
    return evaluate(sim, 'passive-radiator', design, targets);
  }
  // Sealed without override.
  return recommend(sim, targets).candidates.find((c) => c.kind === 'sealed')!;
}

export interface ProjectResult {
  targets: Targets;
  driver?: DriverState;
  recommendation?: Recommendation;
  /** The design for the chosen loading (or the recommended one while none is chosen). */
  selected?: Candidate;
  box?: BoxResult;
}

export function computeProject(
  project: Project,
  densityOf: (materialId: string) => number | undefined = () => undefined,
): ProjectResult {
  const targets = effectiveTargets(project.context, project.targets);
  const result: ProjectResult = { targets };
  if (!project.driver) return result;
  const driver = analyseDriver(project.driver);
  result.driver = driver;
  if (!driver.sim) return result;

  const rec = recommend(driver.sim, targets);
  result.recommendation = rec;
  const kind = project.load.kind ?? rec.best;
  const selected = hasLoadOverrides(project.load)
    ? designFor(driver.sim, kind, project.load, targets)
    : rec.candidates.find((c) => c.kind === kind)!;
  result.selected = selected;

  const mech = driver.driver.mechanical;
  const thickness = project.enclosure.thickness ?? 0.018;
  const density = project.enclosure.materialId
    ? densityOf(project.enclosure.materialId)
    : undefined;
  const load = selected.load;
  result.box = sizeRectangularBox({
    netVolume: load.vb,
    thickness,
    driver: {
      outerDiameter: mech.outerDiameter?.value ?? 0.1,
      cutoutDiameter: mech.cutoutDiameter?.value ?? 0.09,
      depth: mech.depth?.value ?? 0.05,
      displacementVolume: mech.displacementVolume?.value ?? 0,
    },
    ...(load.kind === 'vented'
      ? { port: { diameter: load.port.diameter, length: load.port.length, count: load.port.count } }
      : {}),
    ...(load.kind === 'passive-radiator'
      ? {
          radiator: {
            sd: load.radiator.sd,
            count: load.radiator.count,
            ...(load.radiator.xmax !== undefined ? { xmax: load.radiator.xmax } : {}),
            face: project.load.radiatorFace,
          },
        }
      : {}),
    ratios: project.enclosure.ratios,
    locked: project.enclosure.locked,
    ...(density ? { density } : {}),
  });
  return result;
}
