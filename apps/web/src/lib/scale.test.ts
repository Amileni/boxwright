import { describe, expect, it } from 'vitest';
import { stableRange } from './scale.ts';

describe('chart scale with hysteresis', () => {
  it('snaps to 5 dB the first time, keeping the height asked', () => {
    expect(stableRange([43.2, 88.2], undefined, true)).toEqual([45, 90]);
    expect(stableRange([-13.4, 7.2], undefined)).toEqual([-15, 10]);
  });

  it('keeps the response scale through small changes', () => {
    let r = stableRange([43.2, 88.2], undefined, true)!;
    for (const top of [88.9, 87.1, 85.4, 89.6, 84, 82.5]) {
      r = stableRange([top - 45, top], r, true)!;
      expect(r).toEqual([45, 90]);
    }
  });

  it('moves when the curves leave it or sink far below its top', () => {
    const r = [45, 90] as [number, number];
    expect(stableRange([46, 91], r, true)).toEqual([50, 95]);
    expect(stableRange([34, 79], r, true)).toEqual([35, 80]);
  });

  it('keeps a free scale while the curves stay inside it', () => {
    const r = [-15, 10] as [number, number];
    expect(stableRange([-12, 6], r)).toEqual(r);
    expect(stableRange([-18, 6], r)).toEqual([-20, 10]);
  });
});
