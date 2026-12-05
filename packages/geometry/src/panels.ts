import type { Chamber } from './chamber.ts';
import type { BoxResult, Dimensions, RadiatorFace } from './rectangular.ts';

/**
 * Panels of a rectangular box and the holes cut in them (DESIGN.md, sections 8 and 9).
 *
 * Box coordinates, metres: x across the front (0 = left), y up (0 = bottom of
 * the box, feet excluded), z from the front face (0) to the back (D).
 */

export type PanelId =
  'front' | 'back' | 'left' | 'right' | 'top' | 'bottom' | 'shelf' | 'chamber-back';

/**
 * - butt: front and back overlap the sides; top and bottom fit between the sides.
 * - mitre: every panel at full outside size, 45° bevels on all edges.
 */
export type Joinery = 'butt' | 'mitre';

export interface Hole {
  kind: 'driver' | 'port' | 'radiator';
  /** Centre in panel coordinates, m: u along the cut width from the left, v along the cut height from the top. */
  u: number;
  v: number;
  diameter: number;
}

export interface Panel {
  id: PanelId;
  name: string;
  /** Cut size, m. */
  width: number;
  height: number;
  thickness: number;
  /** Edges with a 45° bevel (mitre joints). */
  bevelled: boolean;
  /** For the 3D view: centre and size along x, y, z. */
  center: [number, number, number];
  size: [number, number, number];
  holes: Hole[];
}

export interface BaffleLayout {
  /** Driver centre on the front, from the left and from the top of the box, m. */
  driver: { x: number; y: number };
  /** Other front drivers, in the order given (top first). */
  fronts: { x: number; y: number }[];
  ports: { x: number; y: number }[];
  /** Radiator centres on their face, in that face's panel coordinates (u, v). */
  radiators: { u: number; v: number }[];
}

export interface LayoutInput {
  box: BoxResult;
  thickness: number;
  driverOuter: number;
  /** Other front drivers (tweeter, midrange), top first; `gapBelow` leaves room under it (a shelf). */
  fronts?: { outer: number; cutout: number; gapBelow?: number }[];
  /** Driver offset from the automatic position: x to the right, y downwards, m. */
  driverOffset?: { x: number; y: number };
  port?: {
    diameter: number;
    count: number;
    /** Baffle hole, m. Default: bore + 6 mm. */ holeDiameter?: number;
  };
  radiator?: { outerDiameter: number; count: number; face: RadiatorFace };
}

/** Automatic driver, port and radiator positions (DESIGN.md, section 8.3). */
export function baffleLayout(input: LayoutInput): BaffleLayout {
  const { width: W, height: H, depth: D } = input.box.external;
  const r = input.driverOuter / 2;
  const off = input.driverOffset ?? { x: 0, y: 0 };
  // Other drivers stacked from the top, the main driver right below them (in
  // the upper part of the front when alone), port(s) at the bottom.
  const fronts: { x: number; y: number }[] = [];
  let bottom = 0.005;
  let gap = 0.012;
  for (const d of input.fronts ?? []) {
    const y = bottom + gap + d.outer / 2;
    fronts.push({ x: W / 2, y });
    bottom = y + d.outer / 2;
    gap = d.gapBelow ?? 0.012;
  }
  const first = fronts.length ? bottom + gap + r : Math.max(r + 0.02, H * 0.38);
  // Ways stay close together (less lobing at the crossover).
  const driver = { x: W / 2 + off.x, y: first + off.y };
  const ports: { x: number; y: number }[] = [];
  if (input.port) {
    const y = H - Math.max(0.05, input.port.diameter * 1.2);
    for (let i = 0; i < input.port.count; i++)
      ports.push({ x: (W * (i + 1)) / (input.port.count + 1), y });
  }
  const radiators: { u: number; v: number }[] = [];
  if (input.radiator) {
    const { face, count } = input.radiator;
    // Face size in panel coordinates (u across, v down).
    const [fu, fv] = face === 'rear' ? [W, H] : face === 'bottom' ? [W, D] : [D, H];
    const alongU = fu >= fv;
    for (let i = 0; i < count; i++) {
      const k = (i + 1) / (count + 1);
      radiators.push(alongU ? { u: fu * k, v: fv / 2 } : { u: fu / 2, v: fv * k });
    }
  }
  return { driver, fronts, ports, radiators };
}

/** Panels with their cut sizes and holes. */
export function boxPanels(
  input: LayoutInput & { joinery: Joinery; driverCutout: number; chamber?: Chamber },
): Panel[] {
  const { width: W, height: H, depth: D } = input.box.external;
  const t = input.thickness;
  const mitre = input.joinery === 'mitre';
  const layout = baffleLayout(input);

  const make = (
    id: PanelId,
    name: string,
    cut: [number, number],
    center: [number, number, number],
    size: [number, number, number],
  ): Panel => ({
    id,
    name,
    width: cut[0],
    height: cut[1],
    thickness: t,
    bevelled: mitre,
    center,
    size,
    holes: [],
  });

  const panels: Panel[] = [
    make('front', 'Front (baffle)', [W, H], [W / 2, H / 2, t / 2], [W, H, t]),
    make('back', 'Back', [W, H], [W / 2, H / 2, D - t / 2], [W, H, t]),
    make(
      'left',
      'Left side',
      mitre ? [D, H] : [D - 2 * t, H],
      [t / 2, H / 2, D / 2],
      [t, H, D - 2 * t],
    ),
    make(
      'right',
      'Right side',
      mitre ? [D, H] : [D - 2 * t, H],
      [W - t / 2, H / 2, D / 2],
      [t, H, D - 2 * t],
    ),
    make(
      'top',
      'Top',
      mitre ? [W, D] : [W - 2 * t, D - 2 * t],
      [W / 2, H - t / 2, D / 2],
      [W - 2 * t, t, D - 2 * t],
    ),
    make(
      'bottom',
      'Bottom',
      mitre ? [W, D] : [W - 2 * t, D - 2 * t],
      [W / 2, t / 2, D / 2],
      [W - 2 * t, t, D - 2 * t],
    ),
  ];
  const panel = (id: PanelId) => panels.find((p) => p.id === id)!;

  // Midrange chamber: a shelf between the sides, and a back wall if it stops
  // short of the box back (DESIGN.md, section 10.12).
  const ch = input.chamber;
  if (ch?.style === 'partition' && ch.shelfY !== undefined && ch.depth !== undefined) {
    const wi = W - 2 * t;
    const yShelf = H - ch.shelfY - t / 2;
    panels.push(
      make(
        'shelf',
        'Midrange chamber floor',
        [wi, ch.depth],
        [W / 2, yShelf, t + ch.depth / 2],
        [wi, t, ch.depth],
      ),
    );
    panels.at(-1)!.bevelled = false;
    if (ch.backWall && ch.height !== undefined) {
      const yBack = H - t - ch.height / 2;
      panels.push(
        make(
          'chamber-back',
          'Midrange chamber back',
          [wi, ch.height],
          [W / 2, yBack, t + ch.depth + t / 2],
          [wi, ch.height, t],
        ),
      );
      panels.at(-1)!.bevelled = false;
    }
  }

  panel('front').holes.push({
    kind: 'driver',
    u: layout.driver.x,
    v: layout.driver.y,
    diameter: input.driverCutout,
  });
  (input.fronts ?? []).forEach((d, i) => {
    panel('front').holes.push({
      kind: 'driver',
      u: layout.fronts[i]!.x,
      v: layout.fronts[i]!.y,
      diameter: d.cutout,
    });
  });
  for (const p of layout.ports) {
    panel('front').holes.push({
      kind: 'port',
      u: p.x,
      v: p.y,
      diameter: input.port?.holeDiameter ?? (input.port?.diameter ?? 0) + 0.006,
    });
  }
  if (input.radiator) {
    const face: PanelId = input.radiator.face === 'rear' ? 'back' : input.radiator.face;
    const target = panel(face);
    // Holes are given in the full face coordinates; butt-jointed panels are smaller
    // than the face, so shift them by the panel offset.
    const [du, dv] = mitre || face === 'back' ? [0, 0] : face === 'bottom' ? [t, t] : [t, 0];
    for (const r of layout.radiators) {
      target.holes.push({
        kind: 'radiator',
        u: r.u - du,
        v: r.v - dv,
        diameter: input.radiator.outerDiameter * 0.88,
      });
    }
  }
  return panels;
}

/** Total panel area, m² (for the mass and the material estimate). */
export function panelArea(panels: Panel[]): number {
  return panels.reduce((s, p) => s + p.width * p.height, 0);
}

export type { Dimensions };
