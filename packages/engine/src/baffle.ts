import { SPEED_OF_SOUND } from '@boxwright/units';

/**
 * Baffle step and edge diffraction (DESIGN.md, section 7.4).
 *
 * Simplified secondary-source model: each point of the baffle edge re-radiates
 * the wave it receives with a coefficient −1/2 and the extra path length. At low
 * frequency the sum tends to −1/2, so the response falls by 6 dB (half space →
 * full space): the baffle step. At high frequency the edge sources average out,
 * leaving the ripple typical of the driver position. Rounded edges soften the
 * diffraction above c/(2πR).
 *
 * The result is a correction in dB to add to the half-space (2π) response.
 */
export interface BaffleInput {
  /** Baffle size, m. */
  width: number;
  height: number;
  /** Driver centre from the left and from the top, m. */
  x: number;
  y: number;
  /** Listening distance on the driver axis, m. Default 2 m. */
  distance?: number;
  /** Edge round-over or chamfer radius, m. Default 0 (sharp). */
  edgeRadius?: number;
  /** Number of edge sources. Default 128. */
  points?: number;
}

export function baffleCorrection(freqs: number[], input: BaffleInput): number[] {
  const { width: W, height: H, x, y } = input;
  const L = input.distance ?? 2;
  const n = input.points ?? 128;
  const R = input.edgeRadius ?? 0;

  // Edge points spread evenly along the perimeter.
  const perimeter = 2 * (W + H);
  const edges: number[] = [];
  for (let i = 0; i < n; i++) {
    let s = ((i + 0.5) / n) * perimeter;
    let ex: number;
    let ey: number;
    if (s < W) [ex, ey] = [s, 0];
    else if ((s -= W) < H) [ex, ey] = [W, s];
    else if ((s -= H) < W) [ex, ey] = [W - s, H];
    else [ex, ey] = [0, H - (s - W)];
    edges.push(Math.hypot(ex - x, ey - y));
  }

  return freqs.map((f) => {
    const k = (2 * Math.PI * f) / SPEED_OF_SOUND;
    const soften = R > 0 ? 1 / Math.sqrt(1 + (k * R) ** 2) : 1;
    let re = 1;
    let im = 0;
    for (const r of edges) {
      const extra = r + Math.hypot(L, r) - L;
      // Amplitude of the edge path relative to the direct path.
      const a = (-0.5 / n) * soften * (L / Math.hypot(L, r));
      re += a * Math.cos(k * extra);
      im -= a * Math.sin(k * extra);
    }
    return 20 * Math.log10(Math.hypot(re, im));
  });
}

/**
 * Rough centre of the baffle step, Hz (spec 4: 115 / width in m). It only looks at
 * one dimension; the edge model above accounts for the whole baffle and steps
 * lower on tall baffles.
 */
export const baffleStepFrequency = (width: number): number => 115 / width;
