import {
  checkDriver,
  completeness,
  deriveMissing,
  estimateMechanical,
  type Driver,
  type DriverIssue,
} from '@boxwright/drivers';
import {
  baffleCorrection,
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
  type Load,
  type LoadKind,
  type Recommendation,
  type SimDriver,
  type Targets,
} from '@boxwright/engine';
import {
  baffleLayout,
  boxPanels,
  sizeRectangularBox,
  type BaffleLayout,
  type Panel,
  type BoxResult,
  type Dimensions,
  type RadiatorFace,
} from '@boxwright/geometry';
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
  /** Panels with their holes, for the 3D view and the cutting plan. */
  panels?: Panel[];
  layout?: BaffleLayout;
  /** Baffle step and edge diffraction, dB, on the frequencies of the response. */
  baffle?: number[];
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

  const density = project.enclosure.materialId
    ? densityOf(project.enclosure.materialId)
    : undefined;
  result.box = sizeBox(driver.driver, selected.load, {
    thickness: project.enclosure.thickness ?? 0.018,
    ratios: project.enclosure.ratios,
    locked: project.enclosure.locked,
    face: project.load.radiatorFace,
    ...(density ? { density } : {}),
  });

  const box = result.box;
  const thickness = project.enclosure.thickness ?? 0.018;
  const mech = estimateMechanical(driver.driver).mechanical;
  const load = selected.load;
  const layoutInput = {
    box,
    thickness,
    driverOuter: mech.outerDiameter?.value ?? 0.1,
    ...(project.enclosure.driverOffset ? { driverOffset: project.enclosure.driverOffset } : {}),
    ...(load.kind === 'vented'
      ? { port: { diameter: load.port.diameter, count: load.port.count } }
      : {}),
    ...(load.kind === 'passive-radiator' && box.radiatorOuterDiameter
      ? {
          radiator: {
            outerDiameter: box.radiatorOuterDiameter,
            count: load.radiator.count,
            face: project.load.radiatorFace,
          },
        }
      : {}),
  };
  result.layout = baffleLayout(layoutInput);
  result.panels = boxPanels({
    ...layoutInput,
    joinery: project.enclosure.joinery ?? 'butt',
    driverCutout: mech.cutoutDiameter?.value ?? 0.09,
  });
  result.baffle = baffleCorrection(selected.response.freq, {
    width: box.external.width,
    height: box.external.height,
    x: result.layout.driver.x,
    y: result.layout.driver.y,
    edgeRadius: project.enclosure.edgeRadius ?? 0,
  });
  return result;
}

export interface BoxOptions {
  thickness: number;
  ratios: Dimensions;
  locked?: Partial<Dimensions>;
  face: RadiatorFace;
  density?: number;
}

/** Rectangular box for a driver and a load (mechanical data estimated if missing). */
export function sizeBox(driver: Driver, load: Load, opts: BoxOptions): BoxResult {
  const mech = estimateMechanical(driver).mechanical;
  return sizeRectangularBox({
    netVolume: load.vb,
    thickness: opts.thickness,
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
            face: opts.face,
          },
        }
      : {}),
    ratios: opts.ratios,
    locked: opts.locked ?? {},
    ...(opts.density ? { density: opts.density } : {}),
  });
}
