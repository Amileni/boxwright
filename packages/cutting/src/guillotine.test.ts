import { describe, expect, it } from 'vitest';
import { maxSpeakers, pack, type Part, type Placement, type Sheet } from './index.ts';

const sheet: Sheet = { id: 's', label: 'MDF 1220 × 610', length: 1.22, width: 0.61, quantity: 4 };
const opts = { kerf: 0.003, trim: 0.01 };

/** A bookshelf speaker in 18 mm MDF, butt joints. */
const speaker: Part[] = [
  { id: 'front', label: 'Front', length: 0.36, width: 0.23, quantity: 2, canRotate: true },
  { id: 'side', label: 'Side', length: 0.36, width: 0.254, quantity: 2, canRotate: true },
  { id: 'top', label: 'Top', length: 0.254, width: 0.194, quantity: 2, canRotate: true },
];

const overlaps = (a: Placement, b: Placement, k: number) =>
  a.x < b.x + b.length + k - 1e-9 &&
  b.x < a.x + a.length + k - 1e-9 &&
  a.y < b.y + b.width + k - 1e-9 &&
  b.y < a.y + a.width + k - 1e-9;

describe('guillotine packing', () => {
  const plan = pack([sheet], speaker, opts);

  it('places every part on one sheet without overlap, kerf included', () => {
    expect(plan.unplaced).toEqual([]);
    expect(plan.layouts).toHaveLength(1);
    const ps = plan.layouts[0]!.placements;
    expect(ps).toHaveLength(6);
    for (let i = 0; i < ps.length; i++) {
      for (let j = i + 1; j < ps.length; j++)
        expect(overlaps(ps[i]!, ps[j]!, opts.kerf)).toBe(false);
    }
  });

  it('keeps parts inside the trimmed sheet', () => {
    for (const p of plan.layouts[0]!.placements) {
      expect(p.x).toBeGreaterThanOrEqual(opts.trim - 1e-9);
      expect(p.y).toBeGreaterThanOrEqual(opts.trim - 1e-9);
      expect(p.x + p.length).toBeLessThanOrEqual(sheet.length - opts.trim + 1e-9);
      expect(p.y + p.width).toBeLessThanOrEqual(sheet.width - opts.trim + 1e-9);
    }
  });

  it('respects the grain when rotation is not allowed', () => {
    const tall: Part[] = [
      { id: 'p', label: 'Panel', length: 0.5, width: 0.3, quantity: 4, canRotate: false },
    ];
    const r = pack([{ ...sheet, quantity: 10 }], tall, opts);
    expect(r.layouts.flatMap((l) => l.placements).every((p) => !p.rotated)).toBe(true);
  });

  it('reports parts that do not fit', () => {
    const big: Part[] = [
      { id: 'b', label: 'Too big', length: 2, width: 0.3, quantity: 1, canRotate: true },
    ];
    expect(pack([sheet], big, opts).unplaced).toHaveLength(1);
  });

  it('computes the waste and a cut list', () => {
    expect(plan.waste).toBeGreaterThan(0);
    expect(plan.waste).toBeLessThan(0.7);
    expect(plan.layouts[0]!.cuts.length).toBeGreaterThan(4);
  });

  it('finds the maximum number of speakers for the stock', () => {
    const perSpeaker = speaker.map((p) => ({ ...p, quantity: p.quantity / 2 }));
    const n = maxSpeakers([{ ...sheet, quantity: 2 }], perSpeaker, opts);
    expect(n).toBeGreaterThanOrEqual(4);
    const area = perSpeaker.reduce((s, p) => s + p.length * p.width * p.quantity, 0);
    expect(n * area).toBeLessThanOrEqual(2 * sheet.length * sheet.width);
  });
});
