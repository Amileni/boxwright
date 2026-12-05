/** Enclosure loading definitions. All values SI. */

export interface SealedLoad {
  kind: 'sealed';
  /** Net internal volume, m³. */
  vb: number;
  /** Leakage losses, Q at Fc. Omit for an airtight box. */
  ql?: number;
}

export interface Port {
  /** Inner diameter of one round port, m. */
  diameter: number;
  /** Physical length of one port, m. */
  length: number;
  count: number;
  /** Total end correction as a multiple of the radius. 1.46 = one flanged + one free end. */
  endCorrection: number;
  /** Round-over radius of both mouths (flared port), m. 0 or omitted = straight tube. */
  flare?: number;
}

export interface VentedLoad {
  kind: 'vented';
  vb: number;
  port: Port;
  /** Leakage losses, Q at Fb. Typical 7. */
  ql?: number;
}

export interface PassiveRadiator {
  /** Effective area of one radiator, m². */
  sd: number;
  /** Total moving mass of one radiator including added mass, kg. */
  mms: number;
  /** Suspension compliance of one radiator, m/N. */
  cms: number;
  /** Mechanical resistance of one radiator, N·s/m. */
  rms: number;
  /** Linear excursion of one radiator, m (optional). */
  xmax?: number;
  count: number;
}

export interface PassiveRadiatorLoad {
  kind: 'passive-radiator';
  vb: number;
  radiator: PassiveRadiator;
  ql?: number;
}

export type Load = SealedLoad | VentedLoad | PassiveRadiatorLoad;
export type LoadKind = Load['kind'];

export const LOAD_LABELS: Record<LoadKind, string> = {
  sealed: 'Sealed',
  vented: 'Vented',
  'passive-radiator': 'Passive radiator',
};
