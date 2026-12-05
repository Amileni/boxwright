/**
 * Driver data model. All values are in SI units. See docs/DESIGN.md, section 5.
 */

export type DriverKind = 'woofer' | 'midrange' | 'tweeter' | 'fullrange' | 'passive-radiator';

/**
 * - published: given by a source (datasheet, file, database)
 * - derived: computed exactly from other values (e.g. Qts from Qes and Qms)
 * - estimated: rough placeholder, used for geometry only, must be confirmed
 * - user: entered or corrected by the user
 * - conflict: sources disagree beyond tolerance
 */
export type ValueStatus = 'published' | 'derived' | 'estimated' | 'user' | 'conflict';

export interface Sourced {
  value: number;
  unit: string;
  /** Key into `Driver.sources`. */
  source: string;
  status: ValueStatus;
  alternatives?: { value: number; source: string }[];
}

export type SourceType =
  'manufacturer' | 'retailer' | 'database' | 'file' | 'user' | 'calculation' | 'estimate';

export interface SourceInfo {
  type: SourceType;
  label: string;
  url?: string;
  retrievedAt?: string;
}

export const TS_PARAMS = [
  'fs',
  'qts',
  'qes',
  'qms',
  'vas',
  're',
  'le',
  'sd',
  'xmax',
  'bl',
  'mms',
  'cms',
] as const;
export type TsParam = (typeof TS_PARAMS)[number];

export const ELECTRICAL_PARAMS = ['zNominal', 'powerRms', 'sensitivity'] as const;
export type ElectricalParam = (typeof ELECTRICAL_PARAMS)[number];

export const MECHANICAL_PARAMS = [
  'nominalSize',
  'outerDiameter',
  'cutoutDiameter',
  'depth',
  'magnetDiameter',
  'displacementVolume',
] as const;
export type MechanicalParam = (typeof MECHANICAL_PARAMS)[number];

/** SI unit expected for each parameter, as written in the native format. */
export const PARAM_UNITS: Record<TsParam | ElectricalParam | MechanicalParam, string> = {
  fs: 'Hz',
  qts: '',
  qes: '',
  qms: '',
  vas: 'm^3',
  re: 'ohm',
  le: 'H',
  sd: 'm^2',
  xmax: 'm',
  bl: 'T*m',
  mms: 'kg',
  cms: 'm/N',
  zNominal: 'ohm',
  powerRms: 'W',
  sensitivity: 'dB',
  nominalSize: 'm',
  outerDiameter: 'm',
  cutoutDiameter: 'm',
  depth: 'm',
  magnetDiameter: 'm',
  displacementVolume: 'm^3',
};

export interface CurveRef {
  file: string;
  conditions?: string;
}

export interface Curve {
  freq: number[];
  /** dB for FRD, ohm for ZMA. */
  magnitude: number[];
  /** Degrees, when present. */
  phase?: number[];
}

export interface DriverLink {
  vendor: string;
  url: string;
  retrievedAt?: string;
}

/** Where a driver comes from in the bank (see DESIGN.md, section 11.1). */
export type DriverOrigin = 'published' | 'remote' | 'local';

export interface Driver {
  schemaVersion: 1;
  id: string;
  brand: string;
  model: string;
  kind: DriverKind;
  /** SPDX identifier, or "LicenseRef-Local" for private imports. */
  license: string;
  sources: Record<string, SourceInfo>;
  ts: Partial<Record<TsParam, Sourced>>;
  electrical: Partial<Record<ElectricalParam, Sourced>>;
  mechanical: Partial<Record<MechanicalParam, Sourced>>;
  curves?: { frd?: CurveRef; zma?: CurveRef };
  links?: DriverLink[];
  /**
   * Rear of the driver: "closed" (its own sealed chamber, like most dome
   * tweeters and some midranges) or "open" (a cone basket, a ribbon). Unknown:
   * tweeters are assumed closed, cones open.
   */
  back?: 'closed' | 'open';
  notes?: string;
}
