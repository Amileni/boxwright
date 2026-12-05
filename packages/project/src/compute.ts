import {
  checkDriver,
  completeness,
  deriveMissing,
  estimateMechanical,
  type Driver,
  type DriverIssue,
} from '@boxwright/drivers';
import {
  DEFAULT_PORT_VELOCITY,
  FLARED_PORT_VELOCITY,
  PRINTED_PORT_DIAMETERS,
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
  type Port,
  type Recommendation,
  type SimDriver,
  type Targets,
} from '@boxwright/engine';
import {
  baffleLayout,
  boxPanels,
  planChamber,
  type Chamber,
  planPortRoute,
  type LayoutInput,
  type PortGeometry,
  type PortRoute,
  sizeRectangularBox,
  type BaffleLayout,
  type Panel,
  type BoxInput,
  type BoxResult,
  type Dimensions,
  type RadiatorFace,
} from '@boxwright/geometry';
import { ELECTRONICS_VOLUME, designFilters, type FilterResult } from './filters.ts';
import { computeSystem, midChamber, orderedWays, type SystemResult } from './system.ts';
import { effectiveTargets } from './targets.ts';
import type { LoadChoice, Project, WayChoice } from './types.ts';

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
    choice.portStyle === 'printed' ||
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
    const design = designVented(sim, {
      ...common,
      power: targets.power,
      ...portStyleOptions(choice, common.vb ?? targets.maxVolume),
    });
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
  /** Printed ports: tube geometry and one route per port. */
  portGeometry?: PortGeometry;
  portRoutes?: PortRoute[];
  /** Filters applied to the selected design. */
  filters?: FilterResult;
  /** Volume taken by electronics inside the box, m³. */
  electronicsVolume?: number;
  /** Several ways, or one with its FRD: per-way responses and their sum. */
  system?: SystemResult;
  /** Closed chamber of the midrange (partition or pipe). */
  chamber?: Chamber;
  /** Other front drivers, top first, matching `layout.fronts` (for the 3D view). */
  fronts?: { outer: number; depth: number }[];
}

/** Does this midrange need a closed chamber in the box? (open back: a cone basket) */
export const needsChamber = (w: WayChoice | undefined): w is WayChoice =>
  !!w && w.role === 'mid' && !!w.driver && w.driver.back !== 'closed';

/**
 * Footprint on the front of the other ways, top first (tweeter, then midrange).
 * With a midrange chamber, the chamber's displacement replaces the bodies inside
 * it (partition: midrange and tweeter; pipe: the midrange).
 */
function frontWays(
  project: Project,
  chamber?: { displacement: number; partition: boolean; gap?: number },
) {
  return [...orderedWays(project)]
    .reverse()
    .filter((w) => w.driver)
    .map((w) => {
      const mech = estimateMechanical(w.driver!).mechanical;
      const outer = mech.outerDiameter?.value ?? (w.role === 'tweeter' ? 0.1 : 0.12);
      const body = mech.displacementVolume?.value ?? 0;
      let displacementVolume = body;
      if (chamber && w.role === 'mid') displacementVolume = chamber.displacement;
      else if (chamber?.partition && w.role === 'tweeter') displacementVolume = 0;
      return {
        outerDiameter: outer,
        cutoutDiameter: mech.cutoutDiameter?.value ?? outer * 0.8,
        depth: mech.depth?.value ?? (w.role === 'tweeter' ? 0.03 : 0.06),
        displacementVolume,
        body,
        ...(w.role === 'mid' && chamber?.gap ? { gapBelow: chamber.gap } : {}),
      };
    });
}

/** Printed tube for a vented design: flange 8 mm wide, 3 mm thick. */
export function printedPortGeometry(port: Port, choice: LoadChoice): PortGeometry {
  return {
    throatRadius: port.diameter / 2,
    flare: port.flare ?? 0,
    wall: choice.portWall ?? 0.0024,
    flangeWidth: 0.008,
    flangeThickness: 0.003,
  };
}

/** Sizing options for printed ports: any bore, flared mouths, folds allowed. */
function portStyleOptions(choice: LoadChoice, vb: number | undefined) {
  if (choice.portStyle !== 'printed') return {};
  const flareRatio = choice.portFlare ?? 0.5;
  return {
    diameters: PRINTED_PORT_DIAMETERS,
    flareRatio,
    maxPortVelocity: flareRatio > 0 ? FLARED_PORT_VELOCITY : DEFAULT_PORT_VELOCITY,
    // Folded ports can be longer than the box; the route check decides.
    ...(vb ? { maxLength: 5 * Math.cbrt(vb) } : {}),
  };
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
  const f = project.filters;
  if (f?.electronics === 'inside') {
    // Several ways: a DSP with one amplifier per way, or a passive crossover.
    const kind = project.ways?.length
      ? project.crossover?.mode === 'passive'
        ? 'passive'
        : 'digital'
      : f.mode;
    result.electronicsVolume = f.electronicsVolume ?? ELECTRONICS_VOLUME[kind];
  }
  const thickness = project.enclosure.thickness ?? 0.018;
  const mech = estimateMechanical(driver.driver).mechanical;
  const load = selected.load;

  // Midrange chamber (DESIGN.md, section 10.12): sized from the box, which it
  // enlarges, so plan it twice when its real size differs from the guess.
  const midWay = project.ways?.find((w) => w.role === 'mid');
  const chambered = needsChamber(midWay) ? midWay : undefined;
  const partition = (chambered?.chamberStyle ?? 'partition') === 'partition';
  const shelfGap = chambered && partition ? thickness + 0.015 : undefined;
  const wanted = chambered ? (chambered.chamber ?? midChamber(chambered)) : 0;
  let chamberDisp = wanted * 1.15;
  let fronts = frontWays(project);
  let box!: BoxResult;
  let layoutInput!: LayoutInput;
  for (let pass = 0; pass < 3; pass++) {
    fronts = frontWays(
      project,
      chambered
        ? { displacement: chamberDisp, partition, ...(shelfGap ? { gap: shelfGap } : {}) }
        : undefined,
    );
    box = sizeBox(driver.driver, selected.load, {
      ...(fronts.length ? { frontDrivers: fronts } : {}),
      ...(shelfGap ? { extraHeight: shelfGap - 0.012 } : {}),
      ...(result.electronicsVolume ? { extraVolume: result.electronicsVolume } : {}),
      thickness,
      ratios: project.enclosure.ratios,
      locked: project.enclosure.locked,
      face: project.load.radiatorFace,
      ...(density ? { density } : {}),
    });
    layoutInput = {
      box,
      thickness,
      driverOuter: mech.outerDiameter?.value ?? 0.1,
      ...(fronts.length
        ? {
            fronts: fronts.map((f) => ({
              outer: f.outerDiameter,
              cutout: f.cutoutDiameter,
              ...(f.gapBelow ? { gapBelow: f.gapBelow } : {}),
            })),
          }
        : {}),
      ...(project.enclosure.driverOffset ? { driverOffset: project.enclosure.driverOffset } : {}),
    };
    if (!chambered) break;
    const lay = baffleLayout(layoutInput);
    const midFront = fronts.at(-1)!;
    const tw = fronts.length > 1 ? fronts[0] : undefined;
    result.chamber = planChamber({
      box,
      thickness,
      mid: {
        y: lay.fronts.at(-1)!.y,
        outer: midFront.outerDiameter,
        cutout: midFront.cutoutDiameter,
        depth: midFront.depth,
      },
      wooferTop: lay.driver.y - (mech.outerDiameter?.value ?? 0.1) / 2,
      deepest: Math.max(midFront.depth, partition && tw ? tw.depth : 0),
      volume: wanted,
      bodies: midFront.body + (partition && tw ? tw.body : 0),
      style: partition ? 'partition' : 'tube',
    });
    if (Math.abs(result.chamber.displacement - chamberDisp) < 0.02 * selected.load.vb) break;
    chamberDisp = result.chamber.displacement;
  }
  result.box = box;
  if (fronts.length)
    result.fronts = fronts.map((f) => ({ outer: f.outerDiameter, depth: f.depth }));
  layoutInput = {
    ...layoutInput,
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

  // Printed ports: route each one inside the box (DESIGN.md, section 10.7).
  if (load.kind === 'vented' && project.load.portStyle === 'printed') {
    const geometry = printedPortGeometry(load.port, project.load);
    const routes = result.layout.ports.map((entry) =>
      planPortRoute({
        box,
        thickness,
        entry,
        length: load.port.length,
        port: geometry,
        ...(result.chamber?.style === 'partition' ? { ceiling: result.chamber.ceiling } : {}),
        driver: {
          x: result.layout!.driver.x,
          y: result.layout!.driver.y,
          radius: (mech.cutoutDiameter?.value ?? 0.09) / 2,
          depth: mech.depth?.value ?? 0.05,
        },
      }),
    );
    result.portGeometry = geometry;
    result.portRoutes = routes;
    const fits = routes.every((r) => r.fits);
    box.portFit = fits ? 'straight' : 'too-long';
    box.warnings = box.warnings.filter((w) => !w.startsWith('The port'));
    if (!fits) box.warnings.push(routes.find((r) => !r.fits)!.reason ?? 'The port does not fit.');
    if (layoutInput.port)
      layoutInput.port = { ...layoutInput.port, holeDiameter: routes[0]!.baffleHole };
  }

  result.panels = boxPanels({
    ...layoutInput,
    joinery: project.enclosure.joinery ?? 'butt',
    driverCutout: mech.cutoutDiameter?.value ?? 0.09,
    ...(result.chamber ? { chamber: result.chamber } : {}),
  });
  result.baffle = baffleCorrection(selected.response.freq, {
    width: box.external.width,
    height: box.external.height,
    x: result.layout.driver.x,
    y: result.layout.driver.y,
    edgeRadius: project.enclosure.edgeRadius ?? 0,
  });
  const multiWay = (project.ways ?? []).length > 0;
  if (multiWay || project.main?.frd || project.main?.zma) {
    const sys = computeSystem({
      project,
      main: driver,
      mainSpl: selected.response.spl,
      mainImpedance: selected.response.impedance,
      mainImpedancePhase: selected.response.impedancePhase,
      ...(selected.f3 ? { mainF3: selected.f3 } : {}),
      mainOrder: selected.kind === 'sealed' ? 2 : 4,
      ...(result.chamber ? { chamber: result.chamber } : {}),
      freq: selected.response.freq,
      box,
      layout: result.layout,
      edgeRadius: project.enclosure.edgeRadius ?? 0,
    });
    if (sys) result.system = sys;
  }
  if (f && !multiWay) {
    const filters = designFilters({
      choice: f,
      sim: driver.sim,
      selected,
      baffle: result.baffle,
      ...(driver.pistonLimit ? { pistonLimit: driver.pistonLimit } : {}),
      power: targets.power,
    });
    if (filters) result.filters = filters;
  }
  return result;
}

export interface BoxOptions {
  thickness: number;
  ratios: Dimensions;
  locked?: Partial<Dimensions>;
  face: RadiatorFace;
  density?: number;
  /** Electronics or other parts inside the box, m³. */
  extraVolume?: number;
  frontDrivers?: BoxInput['frontDrivers'];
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
    ...(opts.extraVolume ? { extraVolume: opts.extraVolume } : {}),
    ...(opts.frontDrivers ? { frontDrivers: opts.frontDrivers } : {}),
    ...(opts.density ? { density: opts.density } : {}),
  });
}
