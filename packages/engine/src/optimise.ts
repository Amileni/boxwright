import { portLengthFor } from './acoustics.ts';
import { logspace } from './frequencies.ts';
import type { Port } from './load.ts';
import { cutoff, passbandLevel } from './metrics.ts';
import type { SimDriver } from './params.ts';
import { simulate } from './simulate.ts';

export interface TuningCandidate {
  /** Net volume, m³. */
  vb: number;
  /** Tuning frequency, Hz. */
  fb: number;
  /** −3 dB point, Hz. */
  f3: number;
  /** Highest bump above the passband level in the bass, dB. */
  peak: number;
}

export interface TuningOptions {
  maxVolume?: number;
  minVolume?: number;
  /** Largest bass bump accepted above the passband, dB. Default 0.5 dB (flat). */
  maxPeak?: number;
}

/** A port that gives the tuning; its size does not change the response shape. */
function idealPort(vb: number, fb: number): Port {
  for (const diameter of [0.05, 0.035, 0.025, 0.018, 0.012]) {
    const base = { diameter, count: 1, endCorrection: 1.46 };
    const length = portLengthFor(vb, fb, base);
    if (length > 0.005) return { ...base, length };
  }
  return { diameter: 0.01, count: 1, endCorrection: 1.46, length: 0.005 };
}

/**
 * Search the volume and tuning of a vented box for the deepest response that
 * stays flat (DESIGN.md, section 10.7): every pair of a grid is simulated with
 * the full model, pairs whose bass bump exceeds `maxPeak` are rejected, the
 * rest are ranked by F3, then by volume. Returns the best candidates first.
 */
export function optimiseVentedTuning(d: SimDriver, opts: TuningOptions = {}): TuningCandidate[] {
  const maxPeak = opts.maxPeak ?? 0.5;
  const vMax = opts.maxVolume ?? 3 * d.vas;
  const vMin = Math.max(opts.minVolume ?? 0, Math.min(0.15 * vMax, 0.2 * d.vas), 1e-4);
  const volumes = logspace(vMin, vMax, 16);
  const tunings = logspace(Math.max(0.45 * d.fs, 12), 1.8 * d.fs, 20);
  const freqs = logspace(10, 1000, 120);

  const out: TuningCandidate[] = [];
  for (const vb of volumes) {
    for (const fb of tunings) {
      const r = simulate(d, { kind: 'vented', vb, port: idealPort(vb, fb), ql: 7 }, { freqs });
      const ref = passbandLevel(r, d.fs);
      let peak = -Infinity;
      r.freq.forEach((f, i) => {
        if (f < 4 * d.fs) peak = Math.max(peak, r.spl[i]! - ref);
      });
      const f3 = cutoff(r, d.fs, 3);
      if (f3 === undefined || peak > maxPeak) continue;
      out.push({ vb, fb, f3, peak });
    }
  }
  // Deepest first; among nearly equal F3 (within 2 %), the smaller box.
  out.sort((a, b) => (Math.abs(a.f3 - b.f3) / a.f3 < 0.02 ? a.vb - b.vb : a.f3 - b.f3));
  return out;
}
