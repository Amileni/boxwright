import { describe, expect, it } from 'vitest';
import { baffleCorrection, baffleStepFrequency, logspace, valueAt } from './index.ts';

const freqs = logspace(20, 20000, 300);
const baffle = { width: 0.2, height: 0.35, x: 0.1, y: 0.12 };

describe('baffle step and diffraction', () => {
  const c = baffleCorrection(freqs, baffle);

  it('loses 6 dB at low frequency and none at high frequency', () => {
    expect(valueAt(freqs, c, 20)).toBeCloseTo(-6, 0);
    const high = freqs.map((f, i) => (f > 5000 ? c[i]! : NaN)).filter(Number.isFinite);
    const mean = high.reduce((s, v) => s + v, 0) / high.length;
    expect(Math.abs(mean)).toBeLessThan(1);
  });

  it('the step crosses −3 dB within a factor 2 of 115 / size', () => {
    // 115 / width only looks at the width; a tall baffle steps lower, so use
    // the mean size of the baffle.
    const fStep = baffleStepFrequency(Math.sqrt(baffle.width * baffle.height));
    const i = c.findIndex((v) => v > -3);
    const f3 = freqs[i]!;
    expect(f3).toBeGreaterThan(fStep / 2);
    expect(f3).toBeLessThan(fStep * 2);
  });

  it('a centred driver ripples more than an offset one', () => {
    const square = { width: 0.3, height: 0.3, x: 0.15, y: 0.15 };
    const offset = { ...square, x: 0.1, y: 0.11 };
    const ripple = (v: number[]) => {
      const mid = freqs.map((f, i) => (f > 600 && f < 6000 ? v[i]! : NaN)).filter(Number.isFinite);
      return Math.max(...mid) - Math.min(...mid);
    };
    expect(ripple(baffleCorrection(freqs, square))).toBeGreaterThan(
      ripple(baffleCorrection(freqs, offset)),
    );
  });

  it('rounded edges reduce the ripple', () => {
    const sharp = baffleCorrection(freqs, baffle);
    const round = baffleCorrection(freqs, { ...baffle, edgeRadius: 0.02 });
    const peak = (v: number[]) => Math.max(...v.filter((_, i) => freqs[i]! > 1000));
    expect(peak(round)).toBeLessThan(peak(sharp));
  });
});
