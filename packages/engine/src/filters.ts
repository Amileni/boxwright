import { typeLoss } from './parts.ts';
import { add, c, div, inv, mul, abs, arg, type Complex } from './complex.ts';

/**
 * Filters for a single driver (DESIGN.md, section 10.8).
 *
 * Digital: biquads as a DSP runs them (RBJ "Audio EQ cookbook"), fitted to a
 * target. Analog: a passive network between the amplifier and the driver, built
 * from standard part values only.
 */

// ---------------------------------------------------------------- digital

export type BandType = 'peak' | 'lowShelf' | 'highShelf' | 'highPass' | 'lowPass';

export interface EqBand {
  type: BandType;
  /** Centre or corner frequency, Hz. */
  freq: number;
  /** dB (peak and shelves). */
  gain: number;
  q: number;
}

/** Normalised biquad: y = b0·x + b1·x₁ + b2·x₂ − a1·y₁ − a2·y₂. */
export interface Biquad {
  b0: number;
  b1: number;
  b2: number;
  a1: number;
  a2: number;
}

export function biquad(band: EqBand, sampleRate = 48000): Biquad {
  const w0 = (2 * Math.PI * band.freq) / sampleRate;
  const cos = Math.cos(w0);
  const alpha = Math.sin(w0) / (2 * band.q);
  const A = 10 ** (band.gain / 40);
  const sa = 2 * Math.sqrt(A) * alpha;
  let b0: number, b1: number, b2: number, a0: number, a1: number, a2: number;
  switch (band.type) {
    case 'peak':
      [b0, b1, b2] = [1 + alpha * A, -2 * cos, 1 - alpha * A];
      [a0, a1, a2] = [1 + alpha / A, -2 * cos, 1 - alpha / A];
      break;
    case 'lowShelf':
      b0 = A * (A + 1 - (A - 1) * cos + sa);
      b1 = 2 * A * (A - 1 - (A + 1) * cos);
      b2 = A * (A + 1 - (A - 1) * cos - sa);
      a0 = A + 1 + (A - 1) * cos + sa;
      a1 = -2 * (A - 1 + (A + 1) * cos);
      a2 = A + 1 + (A - 1) * cos - sa;
      break;
    case 'highShelf':
      b0 = A * (A + 1 + (A - 1) * cos + sa);
      b1 = -2 * A * (A - 1 + (A + 1) * cos);
      b2 = A * (A + 1 + (A - 1) * cos - sa);
      a0 = A + 1 - (A - 1) * cos + sa;
      a1 = 2 * (A - 1 - (A + 1) * cos);
      a2 = A + 1 - (A - 1) * cos - sa;
      break;
    case 'highPass':
      [b0, b1, b2] = [(1 + cos) / 2, -(1 + cos), (1 + cos) / 2];
      [a0, a1, a2] = [1 + alpha, -2 * cos, 1 - alpha];
      break;
    case 'lowPass':
      [b0, b1, b2] = [(1 - cos) / 2, 1 - cos, (1 - cos) / 2];
      [a0, a1, a2] = [1 + alpha, -2 * cos, 1 - alpha];
      break;
  }
  return { b0: b0 / a0, b1: b1 / a0, b2: b2 / a0, a1: a1 / a0, a2: a2 / a0 };
}

/** Complex response of a biquad at f. */
export function biquadAt(q: Biquad, f: number, sampleRate = 48000): Complex {
  const w = (2 * Math.PI * f) / sampleRate;
  const z1 = c(Math.cos(w), -Math.sin(w));
  const z2 = c(Math.cos(2 * w), -Math.sin(2 * w));
  const num = add(add(c(q.b0), mul(c(q.b1), z1)), mul(c(q.b2), z2));
  const den = add(add(c(1), mul(c(q.a1), z1)), mul(c(q.a2), z2));
  return div(num, den);
}

/** Gain of one band in dB on a frequency grid. */
export function bandDb(band: EqBand, freqs: number[], sampleRate = 48000): number[] {
  const q = biquad(band, sampleRate);
  return freqs.map((f) => 20 * Math.log10(abs(biquadAt(q, f, sampleRate))));
}

/** Total gain (dB) and phase (rad) of a chain of bands. */
export function eqResponse(
  bands: EqBand[],
  freqs: number[],
  sampleRate = 48000,
): { db: number[]; phase: number[] } {
  const qs = bands.map((b) => biquad(b, sampleRate));
  const db: number[] = [];
  const phase: number[] = [];
  for (const f of freqs) {
    let h = c(1);
    for (const q of qs) h = mul(h, biquadAt(q, f, sampleRate));
    db.push(20 * Math.log10(abs(h)));
    phase.push(arg(h));
  }
  return { db, phase };
}

/** Butterworth high-pass of order n, dB. */
export function butterworthHighPassDb(f: number, fc: number, order: number): number {
  const x = (f / fc) ** (2 * order);
  return 10 * Math.log10(x / (1 + x));
}

export interface EqFitOptions {
  /** Number of adjustable bands. */
  bands: number;
  /** Largest boost of the whole EQ, dB. */
  maxBoost: number;
  /** Largest cut of one band, dB. */
  maxCut?: number;
  fMin: number;
  fMax: number;
  qMax?: number;
  sampleRate?: number;
  /**
   * Above this frequency the response is unknown (beyond the piston model): the
   * EQ must stay flat there, at the gain it has at this frequency.
   */
  flatAbove?: number;
}

export interface EqFit {
  bands: EqBand[];
  /** Weighted RMS error before and after, dB. */
  errorBefore: number;
  errorAfter: number;
}

/**
 * Fit `bands` biquads so that response + EQ follows the target, where the weight
 * is positive. Greedy: each new band goes where the error is largest (peak, low
 * shelf or high shelf, whichever fits best), then all bands are refined together
 * by coordinate descent. Values are finally rounded to what a DSP accepts
 * (1 Hz, 0.1 dB, 0.01 in Q) and the fit is checked again.
 */
export function fitEq(
  freqs: number[],
  response: number[],
  target: number[],
  weight: number[],
  opts: EqFitOptions,
): EqFit {
  const sr = opts.sampleRate ?? 48000;
  const maxCut = opts.maxCut ?? 12;
  const qMax = opts.qMax ?? 5;
  const n = freqs.length;
  const flatFrom = opts.flatAbove === undefined ? n : freqs.findIndex((f) => f > opts.flatAbove!);
  const flatRef = Math.max(0, (flatFrom < 0 ? n : flatFrom) - 1);
  const flatW = 0.5;
  const wsum = weight.reduce((a, b) => a + b, 0) + (flatFrom < 0 ? 0 : (n - flatFrom) * flatW) || 1;

  const cache: number[][] = [];
  const total = (skip = -1, extra?: number[]) => {
    const out = new Array<number>(n).fill(0);
    cache.forEach((arr, k) => {
      if (k === skip) return;
      for (let i = 0; i < n; i++) out[i]! += arr[i]!;
    });
    if (extra) for (let i = 0; i < n; i++) out[i]! += extra[i]!;
    return out;
  };
  const error = (eq: number[]) => {
    let s = 0;
    let boost = -Infinity;
    for (let i = 0; i < n; i++) {
      const w = weight[i]!;
      if (w <= 0) continue;
      const e = response[i]! + eq[i]! - target[i]!;
      s += w * e * e;
      if (eq[i]! > boost) boost = eq[i]!;
    }
    if (flatFrom >= 0) {
      for (let i = flatFrom; i < n; i++) {
        s += flatW * (eq[i]! - eq[flatRef]!) ** 2;
        if (eq[i]! > boost) boost = eq[i]!;
      }
    }
    const over = Math.max(0, boost - opts.maxBoost);
    return Math.sqrt(s / wsum) + 4 * over * over;
  };

  const clampBand = (b: EqBand): EqBand => {
    const shelf = b.type === 'lowShelf' || b.type === 'highShelf';
    return {
      ...b,
      freq: Math.min(opts.fMax, Math.max(opts.fMin, b.freq)),
      gain: Math.min(opts.maxBoost, Math.max(-maxCut, b.gain)),
      q: shelf ? Math.min(1, Math.max(0.5, b.q)) : Math.min(qMax, Math.max(0.3, b.q)),
    };
  };

  /** Coordinate descent on the given band indices. */
  const refine = (bands: EqBand[], which: number[], rounds: number) => {
    const steps = { f: 0.15, g: 1, q: 0.25 };
    let best = error(total());
    for (let r = 0; r < rounds; r++) {
      let improved = false;
      for (const k of which) {
        const tries: ((b: EqBand, s: number) => EqBand)[] = [
          (b, s) => ({ ...b, freq: b.freq * Math.exp(s * steps.f) }),
          (b, s) => ({ ...b, gain: b.gain + s * steps.g }),
          (b, s) => ({ ...b, q: b.q * Math.exp(s * steps.q) }),
        ];
        for (const t of tries) {
          for (const s of [1, -1]) {
            const cand = clampBand(t(bands[k]!, s));
            const arr = bandDb(cand, freqs, sr);
            const e = error(total(k, arr));
            if (e < best - 1e-6) {
              best = e;
              bands[k] = cand;
              cache[k] = arr;
              improved = true;
            }
          }
        }
      }
      if (!improved) {
        steps.f /= 2;
        steps.g /= 2;
        steps.q /= 2;
        if (steps.g < 0.02) break;
      }
    }
    return best;
  };

  const bands: EqBand[] = [];
  const errorBefore = error(new Array<number>(n).fill(0));
  let current = errorBefore;
  for (let k = 0; k < opts.bands; k++) {
    const eq = total();
    // Where is the error largest? (smoothed over ±2 points)
    let at = -1;
    let worst = 0;
    for (let i = 0; i < n; i++) {
      if (weight[i]! <= 0) continue;
      let s = 0;
      let m = 0;
      for (let j = Math.max(0, i - 2); j <= Math.min(n - 1, i + 2); j++) {
        s += target[j]! - response[j]! - eq[j]!;
        m++;
      }
      const e = (s / m) * weight[i]!;
      if (Math.abs(e) > Math.abs(worst)) {
        worst = e;
        at = i;
      }
    }
    if (at < 0 || Math.abs(worst) < 0.1) break;
    const f = freqs[at]!;
    const g = (target[at]! - response[at]! - eq[at]!) * 0.8;
    const below = mean(freqs, (i) => target[i]! - response[i]! - eq[i]!, weight, 0, f);
    const above = mean(freqs, (i) => target[i]! - response[i]! - eq[i]!, weight, f, Infinity);
    const starts: EqBand[] = [
      { type: 'peak', freq: f, gain: g, q: 1.4 },
      { type: 'lowShelf', freq: f, gain: below, q: 0.707 },
      { type: 'highShelf', freq: f, gain: above, q: 0.707 },
    ];
    let pick: { band: EqBand; arr: number[]; e: number } | undefined;
    for (const s of starts) {
      const trial = [...bands, clampBand(s)];
      cache.push(bandDb(trial.at(-1)!, freqs, sr));
      const e = refine(trial, [trial.length - 1], 25);
      if (!pick || e < pick.e) pick = { band: trial.at(-1)!, arr: cache.at(-1)!, e };
      cache.pop();
    }
    if (!pick || pick.e > current - 0.02) break;
    bands.push(pick.band);
    cache.push(pick.arr);
    current = refine(
      bands,
      bands.map((_, i) => i),
      40,
    );
  }

  // Values a DSP accepts.
  const rounded = bands.map((b) =>
    clampBand({
      type: b.type,
      freq: Math.round(b.freq),
      gain: Math.round(b.gain * 10) / 10,
      q: Math.round(b.q * 100) / 100,
    }),
  );
  rounded.forEach((b, k) => (cache[k] = bandDb(b, freqs, sr)));
  return { bands: rounded, errorBefore, errorAfter: error(total()) };
}

function mean(
  freqs: number[],
  value: (i: number) => number,
  weight: number[],
  f1: number,
  f2: number,
): number {
  let s = 0;
  let n = 0;
  freqs.forEach((f, i) => {
    if (f >= f1 && f <= f2 && weight[i]! > 0) {
      s += value(i);
      n++;
    }
  });
  return n ? s / n : 0;
}

/**
 * Filter list in the Equalizer APO / REW text format, readable by many DSP
 * tools: "Filter 1: ON PK Fc 120 Hz Gain -3.0 dB Q 1.41".
 */
export function eqText(bands: EqBand[], preamp: number): string {
  const lines = [`Preamp: ${preamp.toFixed(1)} dB`];
  bands.forEach((b, i) => {
    const head = `Filter ${i + 1}: ON`;
    const fc = `Fc ${b.freq} Hz`;
    switch (b.type) {
      case 'peak':
        lines.push(`${head} PK ${fc} Gain ${b.gain.toFixed(1)} dB Q ${b.q.toFixed(2)}`);
        break;
      case 'lowShelf':
        lines.push(`${head} LSC ${fc} Gain ${b.gain.toFixed(1)} dB Q ${b.q.toFixed(2)}`);
        break;
      case 'highShelf':
        lines.push(`${head} HSC ${fc} Gain ${b.gain.toFixed(1)} dB Q ${b.q.toFixed(2)}`);
        break;
      case 'highPass':
        lines.push(`${head} HPQ ${fc} Q ${b.q.toFixed(2)}`);
        break;
      case 'lowPass':
        lines.push(`${head} LPQ ${fc} Q ${b.q.toFixed(2)}`);
        break;
    }
  });
  return `${lines.join('\n')}\n`;
}

// ---------------------------------------------------------------- analog

/** E12 series, one decade. */
export const E12 = [1, 1.2, 1.5, 1.8, 2.2, 2.7, 3.3, 3.9, 4.7, 5.6, 6.8, 8.2];

/** Power resistors sold everywhere (5 to 10 W cement), Ω. */
export const STANDARD_RESISTORS = [
  ...E12,
  ...E12.map((x) => x * 10),
  ...E12.slice(0, 7).map((x) => x * 100),
].map((x) => Number(x.toPrecision(3)));

/** Film capacitors in common stock, F. */
export const STANDARD_CAPACITORS = [
  ...[1, 1.5, 2.2, 3.3, 4.7, 6.8].map((x) => x * 0.1),
  ...E12,
  ...[10, 15, 22, 33, 47, 68, 100],
].map((x) => Number(x.toPrecision(3)) * 1e-6);

/** Inductors in common stock, H. */
export const STANDARD_INDUCTORS = [
  0.1, 0.15, 0.2, 0.25, 0.3, 0.35, 0.4, 0.5, 0.6, 0.7, 0.8, 1, 1.2, 1.5, 1.8, 2, 2.2, 2.5, 2.7, 3,
  3.3, 3.9, 4.7, 5.6, 6.8, 8.2, 10,
].map((x) => x * 1e-3);

/** Nearest value of a list, on a log scale. */
export function nearestStandard(value: number, list: number[]): number {
  return list.reduce((a, b) =>
    Math.abs(Math.log(b / value)) < Math.abs(Math.log(a / value)) ? b : a,
  );
}

export type CoilCore = 'air' | 'iron';

/**
 * Typical DC resistance of an 18 AWG coil, Ω (rule of thumb: the wire length
 * grows with √L). Air core ≈ 0.6 Ω at 1 mH, iron (I-core) ≈ 0.3 Ω.
 */
export function coilResistance(l: number, core: CoilCore): number {
  return typeLoss(core === 'air' ? 'air-18' : 'iron', l);
}

export interface PassiveNetwork {
  /** Baffle step: coil in parallel with a resistor, in series with the driver. */
  bsc?: { l: number; r: number; core: CoilCore };
  /** Zobel: resistor + capacitor across the driver. */
  zobel?: { r: number; c: number };
}

export interface PassiveResponse {
  /** Gain from the amplifier to the driver terminals, dB. */
  db: number[];
  /** Ratio of driver voltage to amplifier voltage. */
  ratio: number[];
  /** Input impedance seen by the amplifier, Ω and degrees. */
  impedance: number[];
  impedancePhase: number[];
  /** Current in the BSC resistor per volt of amplifier output, A/V. */
  bscResistorCurrent: number[];
}

/** Response of a passive network loaded by the driver impedance (|Z|, degrees). */
export function passiveResponse(
  net: PassiveNetwork,
  freqs: number[],
  driverZ: number[],
  driverPhase: number[],
): PassiveResponse {
  const out: PassiveResponse = {
    db: [],
    ratio: [],
    impedance: [],
    impedancePhase: [],
    bscResistorCurrent: [],
  };
  freqs.forEach((f, i) => {
    const w = 2 * Math.PI * f;
    const ph = (driverPhase[i]! * Math.PI) / 180;
    let zl = c(driverZ[i]! * Math.cos(ph), driverZ[i]! * Math.sin(ph));
    if (net.zobel) {
      const zz = c(net.zobel.r, -1 / (w * net.zobel.c));
      zl = inv(add(inv(zl), inv(zz)));
    }
    let zs = c(0);
    if (net.bsc) {
      const coil = c(coilResistance(net.bsc.l, net.bsc.core), w * net.bsc.l);
      zs = inv(add(inv(coil), c(1 / net.bsc.r)));
    }
    const zin = add(zs, zl);
    const h = div(zl, zin);
    out.db.push(20 * Math.log10(abs(h)));
    out.ratio.push(abs(h));
    out.impedance.push(abs(zin));
    out.impedancePhase.push((arg(zin) * 180) / Math.PI);
    // Voltage across the BSC pair / R.
    const i0 = inv(zin);
    out.bscResistorCurrent.push(net.bsc ? abs(mul(i0, zs)) / net.bsc.r : 0);
  });
  return out;
}

export interface BscDesign {
  l: number;
  r: number;
  /** Weighted spread of the response around the desired shape, dB. */
  error: number;
}

/**
 * Pick the baffle step network from standard parts: every stock coil and
 * resistor pair is simulated with the driver, and the one whose response best
 * follows the desired shape (mean level removed) wins.
 */
export function designBsc(
  freqs: number[],
  response: number[],
  desired: number[],
  weight: number[],
  driverZ: number[],
  driverPhase: number[],
  core: CoilCore,
  zobel?: PassiveNetwork['zobel'],
): BscDesign | undefined {
  let best: BscDesign | undefined;
  let bestScore = Infinity;
  for (const l of STANDARD_INDUCTORS) {
    for (const r of STANDARD_RESISTORS) {
      if (r < 1 || r > 47) continue;
      const net: PassiveNetwork = { bsc: { l, r, core }, ...(zobel ? { zobel } : {}) };
      const p = passiveResponse(net, freqs, driverZ, driverPhase);
      const e = spread(
        response.map((v, i) => v + p.db[i]! - desired[i]!),
        weight,
      );
      // Each dB of level lost and each mH of coil (size, price) cost a little: of
      // two equally flat networks, the smaller one that wastes less power wins.
      let loss = 0;
      let sw = 0;
      weight.forEach((w, i) => {
        loss -= w * p.db[i]!;
        sw += w;
      });
      const score = e + 0.08 * (loss / (sw || 1)) + 0.03 * (l / 1e-3);
      if (!best || score < bestScore) {
        best = { l, r, error: e };
        bestScore = score;
      }
    }
  }
  return best;
}

/** Weighted standard deviation, dB. */
export function spread(values: number[], weight: number[]): number {
  let sw = 0;
  let m = 0;
  values.forEach((v, i) => {
    sw += weight[i]!;
    m += weight[i]! * v;
  });
  if (!sw) return 0;
  m /= sw;
  let s = 0;
  values.forEach((v, i) => (s += weight[i]! * (v - m) ** 2));
  return Math.sqrt(s / sw);
}

/** Zobel from Re and Le, rounded to standard parts. */
export function designZobel(re: number, le: number): { r: number; c: number } {
  const r = nearestStandard(1.25 * re, STANDARD_RESISTORS);
  return { r, c: nearestStandard(le / (r * r), STANDARD_CAPACITORS) };
}
