import type { Curve, Driver } from '@boxwright/drivers';
import type {
  FilterFamily,
  LoadKind,
  NetlistBlock,
  NetlistPart,
  Priority,
} from '@boxwright/engine';
import type { Dimensions, Joinery, RadiatorFace } from '@boxwright/geometry';

export type Environment = 'indoor' | 'outdoor';
export type RoomSize = 'small' | 'large' | 'custom';
export type Listening = 'quiet' | 'party';
export type FormatId = 'portable' | 'bookshelf' | 'floor' | 'party' | 'subwoofer' | 'any';

/** Usage context (spec 2.1). Fields stay undefined until the user picks them. */
export interface Context {
  environment?: Environment;
  roomSize?: RoomSize;
  /** Room dimensions when roomSize is "custom", m. */
  room?: Dimensions;
  listening?: Listening;
  /** Speaker format, chosen before the driver (DESIGN.md, section 10.5). */
  format?: FormatId;
}

/** Targets derived from the context; every field can be overridden. */
export interface TargetOverrides {
  fLow?: number;
  spl?: number;
  power?: number;
  maxVolume?: number;
  priority?: Priority;
  /**
   * Nominal impedance of the finished speaker, Ω (4, 6, 8…). Default: the main
   * driver's. A passive crossover keeps the speaker at 80 % of it or more.
   */
  impedance?: number;
}

export interface RealRadiator {
  sd: number;
  mms: number;
  cms: number;
  qms: number;
  xmax?: number;
  label?: string;
  /** Id of the radiator in the bank, when picked from it. */
  id?: string;
}

/** How much wool or polyester fibre is in the box. */
export type Stuffing = 'none' | 'light' | 'medium' | 'heavy';

export interface LoadChoice {
  /** Chosen loading. Undefined until the user picks one (or accepts the recommendation). */
  kind?: LoadKind;
  /** Net volume override, m³. */
  vb?: number;
  /** Tuning override, Hz (vented and passive radiator). */
  fb?: number;
  portDiameter?: number;
  portCount?: number;
  /** Face of the port: automatic (fewest bends) or forced. Default auto. */
  portFace?: 'auto' | 'front' | 'rear' | 'bottom' | 'left' | 'right';
  /** Store tube (straight, square-cut) or 3D-printed port (flared, folded if needed). */
  portStyle?: 'tube' | 'printed';
  /** Printed ports: mouth round-over radius as a fraction of the bore radius. */
  portFlare?: number;
  /** Printed ports: wall thickness, m. */
  portWall?: number;
  /** Fibre fill in the box. Default none. */
  stuffing?: Stuffing;
  radiatorCount?: number;
  radiatorFace: RadiatorFace;
  /** Real radiator; omit to use a computed one. */
  radiator?: RealRadiator;
}

export interface EnclosureChoice {
  shape: 'rectangular';
  materialId?: string;
  /** Panel thickness, m. */
  thickness?: number;
  ratios: Dimensions;
  locked: Partial<Dimensions>;
  /** Panel joints. Default butt. */
  joinery?: Joinery;
  /** Round-over or chamfer radius of the front edges, m. Default 0 (sharp). */
  edgeRadius?: number;
  /** Driver offset from its automatic position: x to the right, y downwards, m. */
  driverOffset?: { x: number; y: number };
}

/** Filters for the driver (DESIGN.md, section 10.8). */
export interface FilterChoice {
  mode: 'none' | 'digital' | 'passive';
  /** Amplifier, DSP or network inside the box (takes volume) or outside. */
  electronics: 'outside' | 'inside';
  /** Volume of the electronics inside the box, m³; default per mode. */
  electronicsVolume?: number;
  /** Free-standing (full baffle step compensation) or near a wall (half). Default wall. */
  placement?: 'free' | 'wall';
  /** Digital: adjustable bands of the DSP. Default 5. */
  bands?: number;
  /** Digital: largest boost, dB. Default 6. */
  maxBoost?: number;
  /** Digital: wanted F3, Hz; default the natural one. */
  targetF3?: number;
  /** Digital: high-pass below the bass. Default on for vented and radiator boxes. */
  highPass?: boolean;
  /** Digital: DSP sample rate for the coefficients, Hz. Default 48 kHz. */
  sampleRate?: number;
  /** Passive: baffle step network. Default on. */
  baffleCompensation?: boolean;
  /** Passive: impedance compensation across the driver. Default on. */
  zobel?: boolean;
  /** Passive: coil core. Default air. */
  coil?: 'air' | 'iron';
}

/** An FRD or ZMA file imported for one way, kept in the project. */
export interface ImportedCurve extends Curve {
  name: string;
}

/** Measurements and placement of one way (DESIGN.md, section 10.9). */
export interface WayMeasurements {
  frd?: ImportedCurve;
  zma?: ImportedCurve;
  /** Below this frequency the box simulation replaces the FRD, Hz. */
  splice?: number;
  /** Depth of the acoustic centre behind the baffle, m. */
  acousticOffset?: number;
  /**
   * How the FRD was measured: on an infinite baffle or in half-space (the
   * manufacturer's usual curve, default), or in this box (baffle step and edge
   * diffraction already in it, so none is added).
   */
  frdBaffle?: 'half-space' | 'in-box';
}

export type WayRole = 'mid' | 'tweeter';

/** A way added to the main driver: midrange or tweeter, on the front. */
export interface WayChoice extends WayMeasurements {
  role: WayRole;
  driver?: Driver;
  /** Midrange: closed chamber behind it, m³ (taken from the box). */
  chamber?: number;
  /** Midrange: chamber made by a partition (shelf) or a pipe. Default partition. */
  chamberStyle?: 'partition' | 'tube';
}

export interface CrossoverPointChoice {
  freq?: number;
  family?: FilterFamily;
  order?: number;
}

/** A part of a custom crossover (CUSTOM_CROSSOVER.md, section 3.1). */
export interface CircuitPart extends NetlistPart {
  /** L1, C2, R3…, numbered across the speaker. */
  label: string;
  /** Optimise leaves it alone. */
  locked?: boolean;
  /** Changed by hand (value, type or loss). */
  edited?: boolean;
}

/** A named sub-circuit of a custom crossover: a template or a calculated cell. */
export interface CircuitBlock extends NetlistBlock {
  /** Template it came from. */
  template?: string;
  /** Its terminal nodes. */
  terminals?: string[];
  folded?: boolean;
}

/** One way's circuit, between the amplifier and its driver. */
export interface WayCircuit {
  parts: CircuitPart[];
  blocks: CircuitBlock[];
  /** Zero-ohm connections. */
  wires: [string, string][];
  /** Names the user gave inner nodes. */
  nodeNames?: Record<string, string>;
}

/** Curve the sum of the ways aims at (CUSTOM_CROSSOVER.md, section 7). */
export type TargetProfile = { offset?: number } & (
  | { kind: 'flat' }
  | { kind: 'tilt'; slope: number; pivot: number }
  | { kind: 'presence-dip'; depth: number }
  | { kind: 'soft-treble'; corner: number; cut: number }
);

/** A frozen crossover, to compare and restore (section 9). */
export interface CrossoverSnapshot {
  id: string;
  name: string;
  /** ISO date. */
  createdAt: string;
  /** Taken by Recalculate. */
  automatic?: boolean;
  ways: WayCircuit[];
  target: TargetProfile;
}

/** A hand-edited passive crossover (CUSTOM_CROSSOVER.md). */
export interface CustomCrossover {
  /** 'calculated', 'board:<id>', 'template:<id>' or 'blank'. */
  basedOn: string;
  /** Main first. */
  ways: WayCircuit[];
  target: TargetProfile;
  /** False after "Don't ask again for this project". */
  askOnChange?: boolean;
  /** The upstream choices the circuit was made for (`customBasis`). */
  basis?: string;
  snapshots: CrossoverSnapshot[];
}

/** Crossover between the ways, low to high (DESIGN.md, section 10.9). */
export interface CrossoverChoice {
  mode: 'active' | 'passive';
  /** One per crossover point, low to high. */
  points: CrossoverPointChoice[];
  /** Per way, main first: level, dB. */
  gains?: (number | null)[];
  inverted?: boolean[];
  /** Per way, s. */
  delays?: number[];
  /** Listening distance, m. Default 2 m. */
  distance?: number;
  /** Passive: coil core. Default air. */
  coil?: 'air' | 'iron';
  /** Passive: a ready-made board (id from CROSSOVER_KITS) instead of a calculated network. */
  kit?: string;
  /** Passive: closest fit, or fewer and cheaper parts for a little accuracy. Default precision. */
  goal?: 'precision' | 'cost';
  /** Passive: Zobel across the woofer. Default on. */
  zobel?: boolean;
  /** Active: EQ in the DSP (false = none). Default on. */
  baffleEq?: boolean;
  /** Active: parametric EQ bands per DSP output (0 = none). Default 5. */
  eqBands?: number;
  /** Active: largest boost of one output's EQ, dB. Default 6. */
  eqBoost?: number;
  /**
   * Passive: a DSP in front of the crossover (one output per speaker) with this
   * many EQ bands on the speaker input. 0 or absent: no DSP.
   */
  dspEq?: number;
  /**
   * Passive, three ways: bi-amped. The woofer on its own DSP output and
   * amplifier channel, the midrange and tweeter on a passive crossover.
   */
  biamp?: boolean;
  /** Passive: baffle step cell on the woofer. Default on. */
  baffleStep?: boolean;
  /** Passive: the hand-edited network, instead of the calculated one. */
  custom?: CustomCrossover;
}

export type CutMethod = 'saw' | 'table' | 'store';

/** Cutting settings (DESIGN.md, section 9). */
export interface BuildChoice {
  method: CutMethod;
  /** Number of identical speakers to build. */
  speakers: number;
  /** Sheets available, m. Empty = the first retail format of the material. */
  sheets: { length: number; width: number; quantity: number }[];
  /** Overrides the default kerf and trim of the method, m. */
  kerf?: number;
  trim?: number;
}

export interface Project {
  schemaVersion: 1;
  id: string;
  name: string;
  createdAt: string;
  updatedAt: string;
  context: Context;
  targets: TargetOverrides;
  /** Snapshot of the chosen driver, so a project works offline and exports whole. */
  driver?: Driver;
  load: LoadChoice;
  enclosure: EnclosureChoice;
  build?: BuildChoice;
  filters?: FilterChoice;
  /** Measurements of the main driver. */
  main?: WayMeasurements;
  /** Other ways: midrange, tweeter (DESIGN.md, section 10.9). */
  ways?: WayChoice[];
  crossover?: CrossoverChoice;
}
