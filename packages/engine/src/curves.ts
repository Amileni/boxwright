/**
 * Measured curves (FRD / ZMA) on the analysis grid (DESIGN.md, section 7.4).
 *
 * Manufacturer FRD files are measured on a test baffle, with a phase that is
 * often missing or carries an unknown time offset. The magnitude is used; the
 * phase is rebuilt as minimum phase, which a driver in a box closely follows.
 * Relative timing between drivers then comes from their acoustic offsets.
 */

/** Value of a curve at f: linear in log-frequency, held at both ends. */
export function interpolateLog(freq: number[], values: number[], f: number): number {
  if (f <= freq[0]!) return values[0]!;
  const n = freq.length;
  if (f >= freq[n - 1]!) return values[n - 1]!;
  let lo = 0;
  let hi = n - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (freq[mid]! <= f) lo = mid;
    else hi = mid;
  }
  const t = Math.log(f / freq[lo]!) / Math.log(freq[hi]! / freq[lo]!);
  return values[lo]! + t * (values[hi]! - values[lo]!);
}

/** A curve resampled on a grid. */
export const resample = (freq: number[], values: number[], grid: number[]): number[] =>
  grid.map((f) => interpolateLog(freq, values, f));

/** In-place radix-2 FFT (inverse when `inverse`; not scaled). */
export function fft(re: Float64Array, im: Float64Array, inverse = false): void {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) {
      [re[i], re[j]] = [re[j]!, re[i]!];
      [im[i], im[j]] = [im[j]!, im[i]!];
    }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const ang = ((inverse ? 2 : -2) * Math.PI) / len;
    const wr = Math.cos(ang);
    const wi = Math.sin(ang);
    for (let i = 0; i < n; i += len) {
      let cr = 1;
      let ci = 0;
      for (let k = 0; k < len / 2; k++) {
        const a = i + k;
        const b = a + len / 2;
        const tr = re[b]! * cr - im[b]! * ci;
        const ti = re[b]! * ci + im[b]! * cr;
        re[b] = re[a]! - tr;
        im[b] = im[a]! - ti;
        re[a] = re[a]! + tr;
        im[a] = im[a]! + ti;
        const ncr = cr * wr - ci * wi;
        ci = cr * wi + ci * wr;
        cr = ncr;
      }
    }
  }
}

/**
 * Minimum phase (radians) of a magnitude response given in dB, by the real
 * cepstrum. Below the first frequency the slope of the first octave goes on;
 * above the last one the level is held.
 */
export function minimumPhase(freq: number[], db: number[], grid: number[] = freq): number[] {
  const fs = 96000;
  const n = 1 << 16;
  const half = n / 2;
  const f0 = freq[0]!;
  // Below the grid, continue the slope of its first octave (a box roll-off keeps
  // falling); above it, hold the level.
  const slope = Math.max(
    0,
    Math.min(48, interpolateLog(freq, db, 2 * f0) - interpolateLog(freq, db, f0)),
  );
  const logMag = new Float64Array(n);
  for (let k = 0; k <= half; k++) {
    const f = Math.max((k * fs) / n, fs / n / 4);
    const d =
      f >= f0 ? interpolateLog(freq, db, f) : db[0]! - Math.min(200, slope * Math.log2(f0 / f));
    logMag[k] = (d / 20) * Math.LN10;
    if (k > 0 && k < half) logMag[n - k] = logMag[k]!;
  }
  const re = logMag;
  const im = new Float64Array(n);
  fft(re, im, true);
  for (let i = 0; i < n; i++) {
    re[i] = re[i]! / n;
    im[i] = 0;
  }
  // Fold the cepstrum onto positive quefrencies.
  for (let i = 1; i < half; i++) re[i] = 2 * re[i]!;
  for (let i = half + 1; i < n; i++) re[i] = 0;
  fft(re, im);
  // Phase on the requested grid, linear between bins.
  return grid.map((f) => {
    const x = (f * n) / fs;
    const k = Math.min(half - 1, Math.floor(x));
    const t = x - k;
    return im[k]! * (1 - t) + im[k + 1]! * t;
  });
}

export interface SpliceResult {
  /** Spliced magnitude on the grid, dB. */
  db: number[];
  /** dB added to the simulation to meet the measurement. */
  offset: number;
}

/**
 * Join a simulated low-frequency response and a measured one: the simulation
 * below `splice`, the measurement above, blended over ±1/3 octave. The
 * simulation is shifted to the measured level around the splice (the
 * measurement holds the real sensitivity).
 */
export function spliceResponse(
  grid: number[],
  simulated: number[],
  measured: { freq: number[]; db: number[] },
  splice: number,
): SpliceResult {
  const m = resample(measured.freq, measured.db, grid);
  let s = 0;
  let k = 0;
  grid.forEach((f, i) => {
    if (f >= splice / 1.26 && f <= splice * 1.26) {
      s += m[i]! - simulated[i]!;
      k++;
    }
  });
  const offset = k ? s / k : 0;
  const lo = splice / 1.26;
  const hi = splice * 1.26;
  const db = grid.map((f, i) => {
    const a = simulated[i]! + offset;
    if (f <= lo) return a;
    if (f >= hi) return m[i]!;
    const t = Math.log(f / lo) / Math.log(hi / lo);
    const w = 0.5 - 0.5 * Math.cos(Math.PI * t);
    return a * (1 - w) + m[i]! * w;
  });
  return { db, offset };
}
