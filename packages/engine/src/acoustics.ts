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
  if (!p.flare) {
    const one = (AIR_DENSITY * portEffectiveLength(p)) / (Math.PI * (p.diameter / 2) ** 2);
    return one / p.count;
  }
  // Flared port: M = ρ·∫dx/S(x) along the centreline, plus the end corrections
  // taken at the mouth radius (half of the total at each end).
  const r0 = p.diameter / 2;
  const rf = Math.min(p.flare, p.length / 2);
  const n = 400;
  let integral = 0;
  for (let i = 0; i < n; i++) {
    const x = ((i + 0.5) / n) * p.length;
    integral += p.length / n / (Math.PI * flaredRadius(r0, rf, x, p.length) ** 2);
  }
  const rm = r0 + rf;
  const ends = p.endCorrection / (Math.PI * rm);
  return (AIR_DENSITY * (integral + ends)) / p.count;
}

/**
 * Inner radius of a flared port at distance x along its centreline: a quarter
 * circle of radius rf at each mouth, tangent to the straight bore of radius r0.
 */
export function flaredRadius(r0: number, rf: number, x: number, length: number): number {
  const d = Math.min(x, length - x);
  if (rf <= 0 || d >= rf) return r0;
  return r0 + rf - Math.sqrt(rf * rf - (rf - d) ** 2);
}

/**
 * First resonance of the port as an open pipe, Hz: c / (2·L_eff). Above the
 * tuning, the port leaks midrange from inside the box around this frequency.
 */
export function portPipeResonance(p: Port): number {
  const rm = p.diameter / 2 + (p.flare ?? 0);
  return SPEED_OF_SOUND / (2 * (p.length + p.endCorrection * rm));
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
  p: Pick<Port, 'diameter' | 'count' | 'endCorrection' | 'flare'>,
): number {
  const sv = Math.PI * (p.diameter / 2) ** 2;
  const straight =
    (p.count * SPEED_OF_SOUND ** 2 * sv) / (4 * Math.PI ** 2 * fb ** 2 * vb) -
    p.endCorrection * (p.diameter / 2);
  if (!p.flare) return straight;
  // Flared: the mass grows monotonically with the length, solve by bisection.
  const target = 1 / ((2 * Math.PI * fb) ** 2 * boxCompliance(vb));
  let lo = 0;
  let hi = Math.max(0.01, straight * 2 + 4 * p.flare);
  const mass = (length: number) => portMass({ ...p, length, count: p.count });
  if (mass(lo) > target) return -1; // even a zero-length port tunes too low
  while (mass(hi) < target) hi *= 2;
  for (let i = 0; i < 60; i++) {
    const mid = (lo + hi) / 2;
    if (mass(mid) < target) lo = mid;
    else hi = mid;
  }
  return (lo + hi) / 2;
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
