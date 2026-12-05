/**
 * Vertical scale with hysteresis, so the axis does not jump at every edit: the
 * scale is snapped to 5 units (dB, Ω, ms) and kept while the curves fit in it
 * and do not sink more than 8 units below its top; a big change moves it.
 *
 * - `anchorTop` (response charts: a fixed height under the highest curve):
 *   only the top counts, the height stays the one asked.
 * - Otherwise: kept while the wanted range lies inside it and it is not more
 *   than 12 units taller than needed.
 */
export function stableRange(
  wanted: [number, number] | undefined,
  previous: [number, number] | undefined,
  anchorTop = false,
): [number, number] | undefined {
  if (!wanted) return undefined;
  const snapUp = (x: number) => 5 * Math.ceil(x / 5);
  const snapDown = (x: number) => 5 * Math.floor(x / 5);
  const span = wanted[1] - wanted[0];
  const top = wanted[1];
  if (anchorTop) {
    if (
      previous &&
      Math.abs(previous[1] - previous[0] - span) < 0.5 &&
      top <= previous[1] &&
      top >= previous[1] - 8
    ) {
      return previous;
    }
    const t = snapUp(top);
    return [t - span, t];
  }
  if (previous) {
    const prevSpan = previous[1] - previous[0];
    if (
      wanted[0] >= previous[0] &&
      top <= previous[1] &&
      prevSpan <= span + 12 &&
      previous[1] - top <= 8
    ) {
      return previous;
    }
  }
  return [snapDown(wanted[0]), snapUp(top)];
}
