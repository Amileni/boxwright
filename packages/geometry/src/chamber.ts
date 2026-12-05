import type { BoxResult } from './rectangular.ts';

/**
 * Closed chamber behind a midrange (DESIGN.md, section 10.12): the woofer's
 * pressure must not reach the midrange cone.
 *
 * - partition: a full-width shelf right under the midrange, and a back wall if
 *   the full depth would make the chamber too large. The tweeter above shares
 *   it (closed back).
 * - tube: a pipe glued behind the midrange cutout, closed by a cap.
 *
 * Box coordinates as in panels.ts: y from the top of the box here, z from the
 * front face, metres.
 */

export type ChamberStyle = 'partition' | 'tube';

export interface ChamberInput {
  box: BoxResult;
  thickness: number;
  /** Midrange centre from the top of the box, outer and cutout diameters, depth, m. */
  mid: { y: number; outer: number; cutout: number; depth: number };
  /** Woofer top edge from the top of the box, m (the chamber must stay above it). */
  wooferTop: number;
  /** Deepest driver inside the chamber (midrange or tweeter), m. */
  deepest: number;
  /** Volume wanted, m³ (air around the drivers). */
  volume: number;
  /** Bodies of the drivers inside a partition chamber (midrange, tweeter), m³. */
  bodies?: number;
  style: ChamberStyle;
}

export interface Tube {
  /** Outer and inner diameters, length (cap excluded), m. */
  outer: number;
  inner: number;
  length: number;
}

export interface Chamber {
  style: ChamberStyle;
  fits: boolean;
  reason?: string;
  /** Air volume actually enclosed (driver bodies excluded), m³. */
  volume: number;
  /** Volume the chamber takes from the woofer's box (air + walls), m³. */
  displacement: number;
  /** Partition: shelf at this distance from the top (its upper face), chamber depth. */
  shelfY?: number;
  depth?: number;
  /** Partition: inner height of the chamber, m. */
  height?: number;
  /** Partition: a back wall closes the chamber before the box back. */
  backWall?: boolean;
  tube?: Tube;
  /** First standing wave along the chamber's longest inner dimension, Hz. */
  resonance: number;
  /** Lower limit of the woofer's compartment, from the bottom of the box, m (for the port). */
  ceiling: number;
}

/** Common PVC drain pipes: outer diameter, m (3 mm walls assumed). */
export const PVC_PIPES = [0.075, 0.09, 0.1, 0.11, 0.125, 0.14, 0.16, 0.2];
const PVC_WALL = 0.003;

const SPEED = 343.2;

export function planChamber(input: ChamberInput): Chamber {
  const { box, thickness: t, mid } = input;
  const W = box.external.width - 2 * t;
  const D = box.external.depth - 2 * t;
  const H = box.external.height;

  if (input.style === 'tube') {
    const outer = PVC_PIPES.find((o) => o - 2 * PVC_WALL >= mid.cutout + 0.004);
    const result: Chamber = {
      style: 'tube',
      fits: false,
      volume: input.volume,
      displacement: 0,
      resonance: 0,
      ceiling: H - t,
    };
    if (!outer) {
      result.reason = 'No common pipe is wide enough for this midrange: use a partition.';
      return result;
    }
    const inner = outer - 2 * PVC_WALL;
    // The driver body sits in the pipe: add its volume to the length.
    const body = Math.PI * (mid.cutout / 2) ** 2 * mid.depth * 0.35;
    const length = Math.max(mid.depth + 0.02, (input.volume + body) / (Math.PI * (inner / 2) ** 2));
    result.tube = { outer, inner, length };
    result.volume = Math.PI * (inner / 2) ** 2 * length - body;
    result.displacement = Math.PI * (outer / 2) ** 2 * (length + PVC_WALL);
    result.resonance = SPEED / (2 * length);
    if (length + PVC_WALL > D - 0.005) {
      result.reason = `The pipe would be ${Math.round(length * 1000)} mm long, more than the box depth: use a partition or a larger box.`;
    } else if (mid.y + outer / 2 > input.wooferTop - 0.002) {
      result.reason = 'The pipe would touch the woofer: use a partition.';
    } else {
      result.fits = true;
    }
    return result;
  }

  // Partition: the shelf's upper face just under the midrange frame.
  const shelfY = mid.y + mid.outer / 2 + 0.005;
  const height = shelfY - t;
  const result: Chamber = {
    style: 'partition',
    fits: true,
    volume: 0,
    displacement: 0,
    shelfY,
    height,
    resonance: 0,
    ceiling: H - (shelfY + t),
  };
  if (shelfY + t > input.wooferTop + 1e-9) {
    result.fits = false;
    result.reason = 'No room for the shelf between the midrange and the woofer.';
  }
  // Depth for the volume (plus the drivers inside); at least the deepest driver plus 2 cm.
  const bodies = input.bodies ?? 0;
  let depth = (input.volume + bodies) / (W * height);
  const minDepth = input.deepest + 0.02;
  if (depth < minDepth) depth = minDepth;
  const backWall = depth < D - t - 0.01;
  if (!backWall) depth = D;
  result.depth = depth;
  result.backWall = backWall;
  result.volume = W * height * depth - bodies;
  result.displacement = W * height * depth + W * depth * t + (backWall ? W * height * t : 0);
  result.resonance = SPEED / (2 * Math.max(W, height, depth));
  if (result.volume > input.volume * 1.25) {
    result.reason = `The chamber is ${(result.volume * 1000).toFixed(1)} L (more than the ${(input.volume * 1000).toFixed(1)} L asked): the drivers need that depth, or the box is shallow.`;
  }
  return result;
}
