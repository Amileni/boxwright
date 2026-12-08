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
  apparentVolume,
  portLengthFor,
  portPipeResonance,
  radiatorRms,
  recommend,
  sealedForVolume,
  toSimDriver,
  type Candidate,
  type DesignNote,
  type Fill,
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
  type FaceId,
  type Obstacle,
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
import type { LoadChoice, Project, Stuffing, WayChoice } from './types.ts';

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

/**
 * Fibre fill by amount (DESIGN.md, section 7.1): apparent volume gain and
 * absorption Qa. Rules of thumb for polyester or wool: walls lined (light),
 * half filled (medium), filled without packing (heavy).
 */
export const STUFFING: Record<Exclude<Stuffing, 'none'>, Fill & { label: string }> = {
  light: { volumeGain: 1.04, qa: 40, label: 'Light: walls lined' },
  medium: { volumeGain: 1.08, qa: 20, label: 'Medium: about half filled' },
  heavy: { volumeGain: 1.15, qa: 10, label: 'Heavy: filled, not packed' },
};

export const fillFor = (s: Stuffing | undefined): Fill | undefined =>
  s && s !== 'none' ? { volumeGain: STUFFING[s].volumeGain, qa: STUFFING[s].qa } : undefined;

/**
 * The same design with fibre fill: the box acts larger and is damped. The tuning
 * is kept, so a port is shortened for the apparent volume.
 */
function withFill(
  sim: SimDriver,
  c: Candidate,
  fill: Fill | undefined,
  targets: Targets,
): Candidate {
  if (!fill) return c;
  let load: Load = { ...c.load, fill };
  let notes = c.design.notes;
  if (load.kind === 'vented' && 'fb' in c.design) {
    const port = { ...load.port };
    port.length = Math.max(0.005, portLengthFor(apparentVolume(load), c.design.fb, port));
    load = { ...load, port };
    notes = withPipeNote(notes, port);
  }
  return evaluate(sim, c.kind, { ...c.design, load, notes } as Candidate['design'], targets);
}

/** The "Port pipe resonance" note, for the port actually used. */
function withPipeNote(notes: DesignNote[], port: Port): DesignNote[] {
  return notes.map((n) =>
    n.message.startsWith('Port pipe resonance')
      ? {
          ...n,
          message: n.message.replace(
            /near \d+ Hz/,
            `near ${portPipeResonance(port).toFixed(0)} Hz`,
          ),
        }
      : n,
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
      if (choice.portDiameter !== undefined) {
        port.diameter = choice.portDiameter;
        // The mouths are flared in proportion to the bore actually used.
        if (port.flare) port.flare = ((choice.portFlare ?? 0.5) * port.diameter) / 2;
      }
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
      design.notes = withPipeNote(design.notes, port);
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

/** Store tube: plain, 3 mm wall, flush with the panel; bends are 90° elbows. */
export function tubePortGeometry(port: Port): PortGeometry {
  return {
    throatRadius: port.diameter / 2,
    flare: port.flare ?? 0,
    wall: 0.003,
    flangeWidth: 0,
    flangeThickness: 0,
  };
}

const PORT_MEMO = new Map<
  string,
  { input: LayoutInput; layout: BaffleLayout; routes: PortRoute[] }
>();

/** Faces tried for a port, best first (the radiator's order, then the front). */
export const PORT_FACE_ORDER: FaceId[] = ['rear', 'bottom', 'left', 'right', 'front'];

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
  const selected = withFill(
    driver.sim,
    hasLoadOverrides(project.load)
      ? designFor(driver.sim, kind, project.load, targets)
      : rec.candidates.find((c) => c.kind === kind)!,
    fillFor(project.load.stuffing),
    targets,
  );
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
  // Inside the box: what a port or a radiator must not run into or open onto.
  const H = box.external.height;
  const t = thickness;
  const obstacles = (lay: BaffleLayout): Obstacle[] => {
    const cyl = (
      x: number,
      yTop: number,
      radius: number,
      depth: number,
      label: string,
    ): Obstacle => ({
      kind: 'cylinder',
      from: [x, H - yTop, 0],
      axis: [0, 0, 1],
      length: depth,
      radius,
      label,
    });
    const out: Obstacle[] = [
      cyl(
        lay.driver.x,
        lay.driver.y,
        (mech.cutoutDiameter?.value ?? 0.09) / 2,
        mech.depth?.value ?? 0.05,
        'woofer',
      ),
      ...fronts.map((f, i) =>
        cyl(lay.fronts[i]!.x, lay.fronts[i]!.y, f.cutoutDiameter / 2, f.depth, 'driver'),
      ),
    ];
    const ch = result.chamber;
    if (ch?.style === 'partition' && ch.height !== undefined && ch.depth !== undefined) {
      const inner = box.external.depth - t;
      out.push({
        kind: 'box',
        min: [t, H - t - ch.height - t, t],
        max: [
          box.external.width - t,
          H - t,
          ch.backWall ? Math.min(inner, t + ch.depth + t) : inner,
        ],
        label: 'midrange chamber',
      });
    } else if (ch?.style === 'tube' && ch.tube && lay.fronts.length) {
      const mid = lay.fronts.at(-1)!;
      out.push(cyl(mid.x, mid.y, ch.tube.outer / 2, t + ch.tube.length + 0.003, 'midrange pipe'));
    }
    return out;
  };

  layoutInput = {
    ...layoutInput,
    ...(project.enclosure.driverOffset ? { driverOffset: project.enclosure.driverOffset } : {}),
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
  layoutInput = { ...layoutInput, obstacles: obstacles(result.layout) };
  result.layout = baffleLayout(layoutInput);

  // Ports (DESIGN.md, section 10.13): the face with the fewest bends, in the
  // radiator's order of preference, unless the user picks one.
  if (load.kind === 'vented') {
    const geometry =
      project.load.portStyle === 'printed'
        ? printedPortGeometry(load.port, project.load)
        : tubePortGeometry(load.port);
    const outer =
      2 * (geometry.throatRadius + geometry.flare + geometry.wall + geometry.flangeWidth);
    const forced =
      project.load.portFace && project.load.portFace !== 'auto' ? project.load.portFace : undefined;
    const faces: FaceId[] = forced ? [forced] : PORT_FACE_ORDER;
    let pick: { input: LayoutInput; layout: BaffleLayout; routes: PortRoute[] } | undefined;
    // The search takes tens of milliseconds: keep the last few answers.
    const key = JSON.stringify([
      box.external,
      thickness,
      layoutInput.obstacles,
      layoutInput.driverOffset,
      geometry,
      load.port.length,
      load.port.count,
      faces,
    ]);
    pick = PORT_MEMO.get(key);
    const rank = (routes: PortRoute[]) =>
      routes.every((r) => r.fits) ? Math.max(...routes.map((r) => r.bends)) : 99;
    // On each face, a few places to start from: low, centred, high, towards a side.
    const aims: ([number, number] | undefined)[] = [
      undefined,
      [0.5, 0.5],
      [0.5, 0.4],
      [0.5, 0.3],
      [0.5, 0.2],
      [0.25, 0.75],
      [0.75, 0.75],
      [0.25, 0.4],
      [0.75, 0.4],
    ];
    search: for (const face of pick ? [] : faces) {
      const seen = new Set<string>();
      for (const aim of aims) {
        const input: LayoutInput = {
          ...layoutInput,
          port: {
            diameter: load.port.diameter,
            count: load.port.count,
            face,
            outer,
            ...(aim ? { aim } : {}),
          },
        };
        const lay = baffleLayout(input);
        const key = JSON.stringify(lay.ports);
        if (seen.has(key)) continue;
        seen.add(key);
        const routes = lay.ports.map((entry) =>
          planPortRoute({
            box,
            thickness,
            face,
            entry,
            length: load.port.length,
            port: geometry,
            obstacles: input.obstacles ?? [],
          }),
        );
        if (!pick || rank(routes) < rank(pick.routes)) pick = { input, layout: lay, routes };
        if (rank(routes) === 0) break search;
      }
    }
    PORT_MEMO.set(key, pick!);
    if (PORT_MEMO.size > 16) PORT_MEMO.delete(PORT_MEMO.keys().next().value!);
    const { routes } = pick!;
    layoutInput = {
      ...pick!.input,
      port: { ...pick!.input.port!, holeDiameter: routes[0]!.baffleHole },
    };
    result.layout = pick!.layout;
    result.portGeometry = geometry;
    result.portRoutes = routes;
    const fits = routes.every((r) => r.fits);
    const bends = Math.max(...routes.map((r) => r.bends));
    box.portFit = !fits ? 'too-long' : bends === 0 ? 'straight' : 'needs-bend';
    box.warnings = box.warnings.filter((w) => !w.startsWith('The port'));
    if (!fits) box.warnings.push(routes.find((r) => !r.fits)!.reason ?? 'The port does not fit.');
    const face = result.layout.portFace;
    if (face === 'bottom') {
      // Like a radiator underneath: feet high enough for the air to get out.
      box.feetHeight = Math.max(box.feetHeight ?? 0, outer / 4 + 0.01);
    }
    if (face === 'rear') {
      box.warnings.push(
        `Rear port: leave at least ${Math.round(Math.max(0.1, 2 * outer) * 100)} cm between the back of the speaker and the wall.`,
      );
    }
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
    // One way with its FRD: the filters work on the measurement, whole band.
    const way = result.system?.ways.length === 1 ? result.system.ways[0] : undefined;
    const frd = project.main?.frd;
    const measured =
      way && way.source !== 'model' && frd
        ? {
            db: way.db,
            impedance: way.impedance.every(Number.isFinite)
              ? way.impedance
              : selected.response.impedance,
            impedancePhase: way.impedance.every(Number.isFinite)
              ? way.impedancePhase
              : selected.response.impedancePhase,
            top: frd.freq.at(-1)!,
          }
        : undefined;
    const filters = designFilters({
      choice: f,
      sim: driver.sim,
      selected,
      baffle: result.baffle,
      ...(measured ? { measured } : {}),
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

const FACE_NAMES: Record<FaceId, string> = {
  front: 'the front',
  rear: 'the back',
  bottom: 'the bottom',
  left: 'the left side',
  right: 'the right side',
};

/** One line on a port's route: face, bends, and for a store tube what to buy. */
export function portRouteText(route: PortRoute, style: 'tube' | 'printed' = 'tube'): string {
  if (!route.fits) return route.reason ?? 'The port does not fit.';
  const where = `on ${FACE_NAMES[route.face]}`;
  const shape =
    route.bends === 0
      ? 'straight'
      : `${route.bends === 1 ? 'one 90° bend' : 'two 90° bends'}${route.direction ? ` (${route.kind === 'U' ? 'folds back' : 'turns'} ${route.direction})` : ''}`;
  const pieces =
    style === 'tube' && route.bends > 0
      ? `: cut ${route.legs
          .filter((l) => l.length > 0.001)
          .map((l) => `${Math.round(l.length * 1000)}`)
          .join(' + ')} mm of tube, ${route.bends} elbow${route.bends > 1 ? 's' : ''} 90°`
      : '';
  return `${where}, ${shape}${pieces}; ${Math.round(route.clearance * 1000)} mm free in front of the inner mouth.`;
}
