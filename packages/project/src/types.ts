import type { Driver } from '@boxwright/drivers';
import type { LoadKind, Priority } from '@boxwright/engine';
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

export interface LoadChoice {
  /** Chosen loading. Undefined until the user picks one (or accepts the recommendation). */
  kind?: LoadKind;
  /** Net volume override, m³. */
  vb?: number;
  /** Tuning override, Hz (vented and passive radiator). */
  fb?: number;
  portDiameter?: number;
  portCount?: number;
  /** Store tube (straight, square-cut) or 3D-printed port (flared, folded if needed). */
  portStyle?: 'tube' | 'printed';
  /** Printed ports: mouth round-over radius as a fraction of the bore radius. */
  portFlare?: number;
  /** Printed ports: wall thickness, m. */
  portWall?: number;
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
}
