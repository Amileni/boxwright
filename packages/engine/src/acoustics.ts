import { AIR_DENSITY, SPEED_OF_SOUND } from '@boxwright/units';
import type { PassiveRadiator, Port } from './load.ts';

/** Acoustic compliance of a volume of air, m⁵/N. */
export const boxCompliance = (vb: number): number => vb / (AIR_DENSITY * SPEED_OF_SOUND ** 2);

/** Effective acoustic length of one port, m. */
export function portEffectiveLength(
  p: Pick<Port, 'diameter' | 'length' | 'endCorrection'>,
): number {
  return p.length + p.endCorrection * (p.diameter / 2);
}

/** Port area of all ports, m². */
export const portArea = (p: Pick<Port, 'diameter' | 'count'>): number =>
  p.count * Math.PI * (p.diameter / 2) ** 2;

/** Total acoustic mass of the ports (in parallel), kg/m⁴. */
export function portMass(p: Port): number {
  const one = (AIR_DENSITY * portEffectiveLength(p)) / (Math.PI * (p.diameter / 2) ** 2);
  return one / p.count;
}

/** Helmholtz tuning frequency of a box with ports, Hz. */
export function ventedTuning(vb: number, p: Port): number {
  return 1 / (2 * Math.PI * Math.sqrt(portMass(p) * boxCompliance(vb)));
}

/**
 * Physical port length for a tuning frequency (spec 3, generalised to n ports):
 * Lv = n·c²·Sv / (4π²·Fb²·Vb) − k·r, with Sv the area of one port.
 */
export function portLengthFor(
  vb: number,
  fb: number,
  p: Pick<Port, 'diameter' | 'count' | 'endCorrection'>,
): number {
  const sv = Math.PI * (p.diameter / 2) ** 2;
  return (
    (p.count * SPEED_OF_SOUND ** 2 * sv) / (4 * Math.PI ** 2 * fb ** 2 * vb) -
    p.endCorrection * (p.diameter / 2)
  );
}

/** Acoustic mass and compliance of n identical radiators in parallel. */
export function radiatorAcoustics(r: PassiveRadiator): { map: number; cap: number; rap: number } {
  return {
    map: r.mms / r.sd ** 2 / r.count,
    cap: r.cms * r.sd ** 2 * r.count,
    rap: r.rms / r.sd ** 2 / r.count,
  };
}

/** Tuning of a passive-radiator box: Map resonating with Cab and Cap in series. */
export function radiatorTuning(vb: number, r: PassiveRadiator): number {
  const { map, cap } = radiatorAcoustics(r);
  const cab = boxCompliance(vb);
  const ceff = (cab * cap) / (cab + cap);
  return 1 / (2 * Math.PI * Math.sqrt(map * ceff));
}

/** Free-air resonance of the radiator itself (the notch in the response), Hz. */
export const radiatorResonance = (r: Pick<PassiveRadiator, 'mms' | 'cms'>): number =>
  1 / (2 * Math.PI * Math.sqrt(r.mms * r.cms));
