import type { Chamber } from './chamber.ts';
import { faceSize, placeOnFace, type FaceId, type Obstacle } from './faces.ts';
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
  /** Port centres on their face, face coordinates (see faces.ts). */
  ports: { u: number; v: number }[];
  portFace: FaceId;
  /** Radiator centres on their face, face coordinates (u, v). */
  radiators: { u: number; v: number }[];
  /** An item that found no room on its face (it is placed anyway, centred). */
  crowded?: string;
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
    /** Face the port opens on. Default front. */
    face?: FaceId;
    /** Outer diameter on the face (flange or tube), m, for its placement. */
    outer?: number;
    /** Where on its face to aim, as fractions of the face. Default low and centred. */
    aim?: [number, number];
  };
  radiator?: { outerDiameter: number; count: number; face: RadiatorFace };
  /** Inside the box: what a port or radiator must not open into (midrange chamber). */
  obstacles?: Obstacle[];
}

/** Where on each face a port aims first (fractions of the face): low, or centred. */
const PORT_AIM: Record<FaceId, [number, number]> = {
  front: [0.5, 0.9],
  rear: [0.5, 0.85],
  left: [0.5, 0.85],
  right: [0.5, 0.85],
  bottom: [0.5, 0.5],
};

export const toFace = (f: RadiatorFace): FaceId => f;

/** Automatic driver, port and radiator positions (DESIGN.md, section 8.3). */
export function baffleLayout(input: LayoutInput): BaffleLayout {
  const { width: W, height: H } = input.box.external;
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
  // Discs already on the front: every driver.
  const onFront = [
    { u: driver.x, v: driver.y, r },
    ...(input.fronts ?? []).map((d, i) => ({ u: fronts[i]!.x, v: fronts[i]!.y, r: d.outer / 2 })),
  ];
  const t = input.thickness;
  let crowded: string | undefined;
  /** Same rule for ports and radiators: clear of the drivers and of the chamber. */
  const place = (face: FaceId, diameter: number, count: number, aim: [number, number]) => {
    const got = placeOnFace({
      box: input.box,
      thickness: t,
      face,
      diameter,
      count,
      ...(face === 'front' ? { avoid: onFront } : {}),
      ...(input.obstacles ? { obstacles: input.obstacles } : {}),
      prefer: aim,
    });
    if (got) return got;
    crowded = face;
    const [U, V] = faceSize(face, input.box);
    const alongU = U >= V;
    return Array.from({ length: count }, (_, i) => {
      const k = (i + 1) / (count + 1);
      return alongU ? { u: U * k, v: V / 2 } : { u: U / 2, v: V * k };
    });
  };

  const portFace = input.port?.face ?? 'front';
  const ports = input.port
    ? place(
        portFace,
        input.port.outer ?? input.port.diameter + 0.006,
        input.port.count,
        input.port.aim ?? PORT_AIM[portFace],
      )
    : [];
  const radiators = input.radiator
    ? place(input.radiator.face, input.radiator.outerDiameter, input.radiator.count, [0.5, 0.5])
    : [];
  return { driver, fronts, ports, portFace, radiators, ...(crowded ? { crowded } : {}) };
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
  // Holes are given in the full face coordinates; butt-jointed panels are smaller
  // than the face, so shift them by the panel offset.
  const onPanel = (face: FaceId) => {
    const id: PanelId = face === 'rear' ? 'back' : face;
    const shift: [number, number] =
      mitre || id === 'back' || id === 'front' ? [0, 0] : id === 'bottom' ? [t, t] : [t, 0];
    return { target: panel(id), du: shift[0], dv: shift[1] };
  };
  if (input.port) {
    const { target, du, dv } = onPanel(layout.portFace);
    for (const p of layout.ports) {
      target.holes.push({
        kind: 'port',
        u: p.u - du,
        v: p.v - dv,
        diameter: input.port.holeDiameter ?? input.port.diameter + 0.006,
      });
    }
  }
  if (input.radiator) {
    const { target, du, dv } = onPanel(input.radiator.face);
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
