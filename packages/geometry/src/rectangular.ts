/**
 * Rectangular enclosure sizing (DESIGN.md, section 8.2). All values SI.
 * Axes: width (x, across the front), height (y), depth (z, front to back).
 */

export interface Dimensions {
  width: number;
  height: number;
  depth: number;
}

export type Face = 'front' | 'rear' | 'bottom' | 'left' | 'right' | 'top';
export type RadiatorFace = 'rear' | 'bottom' | 'left' | 'right';

export interface DriverFootprint {
  outerDiameter: number;
  cutoutDiameter: number;
  depth: number;
  displacementVolume: number;
}

export interface PortSpec {
  diameter: number;
  length: number;
  count: number;
  /** Tube wall thickness, m. Default 3 mm. */
  wall?: number;
}

export interface RadiatorSpec {
  /** Effective area of one radiator, m². */
  sd: number;
  count: number;
  /** Peak excursion of the radiator, m. */
  xmax?: number;
  /** Outer diameter of one radiator, m. Estimated from Sd if omitted. */
  outerDiameter?: number;
  face: RadiatorFace;
}

export interface BoxInput {
  /** Target net internal volume, m³. */
  netVolume: number;
  /** Panel thickness, m. */
  thickness: number;
  driver: DriverFootprint;
  /**
   * Other drivers on the front (tweeter, midrange), stacked above the main one.
   * Their displacement includes any closed chamber behind them.
   */
  frontDrivers?: DriverFootprint[];
  port?: PortSpec;
  radiator?: RadiatorSpec;
  /** Width : height : depth proportions. Default 0.62 : 1.62 : 1 (golden ratio). */
  ratios?: Dimensions;
  /** External dimensions fixed by the user. */
  locked?: Partial<Dimensions>;
  /** Clearance around a driver or radiator on its face, m. Default 15 mm. */
  margin?: number;
  /** Volume taken by bracing and other parts, m³. */
  extraVolume?: number;
  /** Extra front height between stacked drivers (room for a shelf), m. */
  extraHeight?: number;
  /** Material density, kg/m³, for the mass estimate. */
  density?: number;
}

export type PortFit = 'straight' | 'needs-bend' | 'too-long';

export interface BoxResult {
  external: Dimensions;
  internal: Dimensions;
  /** Internal volume of the empty box, m³. */
  grossVolume: number;
  /** Net volume actually obtained (differs from the target only if all sides are locked). */
  netVolume: number;
  displaced: { driver: number; port: number; radiator: number; extra: number };
  /** Approximate frequency of the baffle step, Hz (spec 4: 115 / width). */
  baffleStep: number;
  portFit?: PortFit;
  /** Height of the feet under the box, m (radiator on the bottom). */
  feetHeight?: number;
  radiatorOuterDiameter?: number;
  /** Approximate panel mass, kg. */
  mass?: number;
  warnings: string[];
}

export const GOLDEN_RATIOS: Dimensions = { width: 0.62, height: 1.62, depth: 1 };

const AXES = ['width', 'height', 'depth'] as const;
type Axis = (typeof AXES)[number];

/** Outer diameter of a passive radiator from its effective area (typical surround/frame). */
export function radiatorOuterFromSd(sd: number): number {
  return 2 * Math.sqrt(sd / Math.PI) * 1.35;
}

/**
 * Minimum distance between a bottom radiator and the floor: the annular gap
 * (π·D·h) must not be smaller than the radiator area (π·D²/4), so h ≥ D/4,
 * plus the radiator's own excursion.
 */
export function radiatorClearance(effectiveDiameter: number, xmax = 0): number {
  return effectiveDiameter / 4 + xmax;
}

/** Which two external dimensions bound a given face. */
const FACE_AXES: Record<Face, [Axis, Axis]> = {
  front: ['width', 'height'],
  rear: ['width', 'height'],
  top: ['width', 'depth'],
  bottom: ['width', 'depth'],
  left: ['depth', 'height'],
  right: ['depth', 'height'],
};

export function sizeRectangularBox(input: BoxInput): BoxResult {
  const t = input.thickness;
  const margin = input.margin ?? 0.015;
  const ratios = input.ratios ?? GOLDEN_RATIOS;
  const warnings: string[] = [];

  // Volumes displaced inside the box.
  const fronts = input.frontDrivers ?? [];
  const driverVol =
    input.driver.displacementVolume + fronts.reduce((s, d) => s + d.displacementVolume, 0);
  let portVol = 0;
  if (input.port) {
    const wall = input.port.wall ?? 0.003;
    portVol =
      input.port.count * Math.PI * (input.port.diameter / 2 + wall) ** 2 * input.port.length;
  }
  let radiatorOuter: number | undefined;
  let radiatorVol = 0;
  if (input.radiator) {
    radiatorOuter = input.radiator.outerDiameter ?? radiatorOuterFromSd(input.radiator.sd);
    radiatorVol = input.radiator.count * Math.PI * (radiatorOuter / 2) ** 2 * 0.02;
  }
  const extra = input.extraVolume ?? 0;
  const grossTarget = input.netVolume + driverVol + portVol + radiatorVol + extra;

  // Minimum external dimensions.
  const min: Dimensions = { width: 0, height: 0, depth: 0 };
  const need = (face: Face, size: number) => {
    for (const axis of FACE_AXES[face]) min[axis] = Math.max(min[axis], size);
  };
  need('front', input.driver.outerDiameter + 2 * margin);
  min.depth = Math.max(min.depth, input.driver.depth + 0.02 + t);
  if (fronts.length) {
    // Stacked vertically, centred: the widest sets the width, the sum the height.
    const all = [input.driver, ...fronts];
    min.width = Math.max(min.width, ...all.map((d) => d.outerDiameter + 2 * margin));
    min.height = Math.max(
      min.height,
      all.reduce((s, d) => s + d.outerDiameter, 0) +
        (all.length + 1) * margin +
        (input.extraHeight ?? 0),
    );
    for (const d of fronts) min.depth = Math.max(min.depth, d.depth + 0.02 + t);
  }
  if (input.radiator && radiatorOuter) {
    // Two radiators on the same face sit side by side along the longer axis.
    const perFace = input.radiator.count;
    const [a, b] = FACE_AXES[input.radiator.face];
    const one = radiatorOuter + 2 * margin;
    min[a] = Math.max(min[a], one);
    min[b] = Math.max(min[b], one * (perFace > 1 ? perFace : 1));
  }
  for (const axis of AXES) min[axis] = Math.max(min[axis], 2 * t + 0.02);

  // Solve internal dimensions for the gross volume, respecting minimums and locks.
  const fixed: Partial<Record<Axis, number>> = {};
  for (const axis of AXES) {
    const lock = input.locked?.[axis];
    if (lock !== undefined) {
      if (lock < min[axis]) {
        warnings.push(`Locked ${axis} (${mm(lock)}) is below the minimum ${mm(min[axis])}.`);
      }
      fixed[axis] = lock - 2 * t;
    }
  }

  const internal: Dimensions = { width: 0, height: 0, depth: 0 };
  for (let iter = 0; iter < 6; iter++) {
    const free = AXES.filter((a) => fixed[a] === undefined);
    const fixedProduct = AXES.filter((a) => fixed[a] !== undefined).reduce(
      (p, a) => p * fixed[a]!,
      1,
    );
    const ratioProduct = free.reduce((p, a) => p * ratios[a], 1);
    const k = free.length
      ? Math.pow(grossTarget / fixedProduct / ratioProduct, 1 / free.length)
      : 0;
    for (const a of AXES) internal[a] = fixed[a] ?? ratios[a] * k;
    // Raise any free dimension below its minimum, then solve again.
    let changed = false;
    for (const a of free) {
      if (internal[a] + 2 * t < min[a] - 1e-9) {
        fixed[a] = min[a] - 2 * t;
        changed = true;
      }
    }
    if (!changed) break;
  }

  const external: Dimensions = {
    width: internal.width + 2 * t,
    height: internal.height + 2 * t,
    depth: internal.depth + 2 * t,
  };
  const grossVolume = internal.width * internal.height * internal.depth;
  const netVolume = grossVolume - driverVol - portVol - radiatorVol - extra;
  if (Math.abs(netVolume - input.netVolume) / input.netVolume > 0.02) {
    warnings.push(
      `With these locked dimensions the net volume is ${litres(netVolume)} instead of ${litres(input.netVolume)}.`,
    );
  }

  const result: BoxResult = {
    external,
    internal,
    grossVolume,
    netVolume,
    displaced: { driver: driverVol, port: portVol, radiator: radiatorVol, extra },
    baffleStep: 115 / external.width,
    warnings,
  };

  if (input.port) {
    const straight = internal.depth - input.port.diameter;
    const longest =
      Math.max(internal.height, internal.width) + internal.depth - 2 * input.port.diameter;
    result.portFit =
      input.port.length <= straight
        ? 'straight'
        : input.port.length <= longest
          ? 'needs-bend'
          : 'too-long';
    if (result.portFit === 'needs-bend') {
      warnings.push(
        `The port (${mm(input.port.length)}) is longer than the box depth: use an elbow.`,
      );
    } else if (result.portFit === 'too-long') {
      warnings.push(
        `The port (${mm(input.port.length)}) does not fit in the box. Use a passive radiator or a larger box.`,
      );
    }
  }

  if (input.radiator && radiatorOuter) {
    result.radiatorOuterDiameter = radiatorOuter;
    const effective = 2 * Math.sqrt(input.radiator.sd / Math.PI);
    if (input.radiator.face === 'bottom') {
      result.feetHeight = Math.max(0.01, radiatorClearance(effective, input.radiator.xmax ?? 0));
    }
  }

  if (input.density) {
    const e = external;
    const area = 2 * (e.width * e.height + e.width * e.depth + e.height * e.depth);
    result.mass = area * t * input.density;
  }
  return result;
}

const mm = (m: number) => `${Math.round(m * 1000)} mm`;
const litres = (m3: number) => `${(m3 * 1000).toFixed(1)} L`;
