/** Logarithmically spaced frequencies, inclusive. */
export function logspace(fMin: number, fMax: number, count: number): number[] {
  const out: number[] = [];
  const k = Math.log(fMax / fMin) / (count - 1);
  for (let i = 0; i < count; i++) out.push(fMin * Math.exp(k * i));
  return out;
}

/** Default analysis grid: 10 Hz to 20 kHz, 24 points per octave. */
export const DEFAULT_FREQUENCIES = logspace(10, 20000, 264);
