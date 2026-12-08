/** Enclosure loading definitions. All values SI. */

/**
 * Fibre fill (wool, polyester) in the box. Heat exchange with the fibres makes the
 * compression partly isothermal, so the air acts as a larger volume, and the
 * fibres absorb energy at the box resonance (Thiele-Small Qa).
 */
export interface Fill {
  /** Apparent volume over the net volume, ≥ 1. */
  volumeGain: number;
  /** Absorption losses, Q at the box resonance. Lower = more damping. */
  qa: number;
}

export interface SealedLoad {
  kind: 'sealed';
  /** Net internal volume, m³. */
  vb: number;
  /** Leakage losses, Q at Fc. Omit for an airtight box. */
  ql?: number;
  fill?: Fill;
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
  fill?: Fill;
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
  fill?: Fill;
}

/** Volume the air of the box acts as: the net volume times the fill's gain, m³. */
export const apparentVolume = (load: Pick<Load, 'vb' | 'fill'>): number =>
  load.vb * (load.fill?.volumeGain ?? 1);

export type Load = SealedLoad | VentedLoad | PassiveRadiatorLoad;
export type LoadKind = Load['kind'];

export const LOAD_LABELS: Record<LoadKind, string> = {
  sealed: 'Sealed',
  vented: 'Vented',
  'passive-radiator': 'Passive radiator',
};
