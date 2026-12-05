/**
 * Guillotine cutting optimisation (DESIGN.md, section 9). Every cut goes from one
 * edge of a piece to the other, so the plan can be cut with a circular saw, a
 * table saw or in a store. All lengths in metres.
 *
 * Sheet axes: x along the sheet length (the grain), y across its width.
 */

export interface Sheet {
  id: string;
  label: string;
  length: number;
  width: number;
  quantity: number;
}

export interface Part {
  id: string;
  label: string;
  /** Size along the sheet length (along the grain when it matters). */
  length: number;
  width: number;
  quantity: number;
  /** False when the grain direction must be kept. */
  canRotate: boolean;
}

export interface CutOptions {
  /** Saw kerf, m. */
  kerf: number;
  /** Margin trimmed off each sheet edge, m. */
  trim: number;
}

export interface Placement {
  partId: string;
  label: string;
  x: number;
  y: number;
  /** Size on the sheet (after rotation). */
  length: number;
  width: number;
  rotated: boolean;
}

export interface Cut {
  /** 'across': straight cut across the sheet width (constant x); 'along': constant y. */
  direction: 'across' | 'along';
  /** Position of the cut line, m. */
  at: number;
  /** Extent of the cut along the other axis, m. */
  from: number;
  to: number;
}

export interface SheetLayout {
  sheet: Sheet;
  placements: Placement[];
  /** In a valid cutting order. */
  cuts: Cut[];
  usedArea: number;
}

export interface CutPlan {
  layouts: SheetLayout[];
  unplaced: { partId: string; label: string; length: number; width: number }[];
  /** Waste over the sheets used, 0–1. */
  waste: number;
}

interface Free {
  x: number;
  y: number;
  l: number;
  w: number;
}

type Sort = (a: Part, b: Part) => number;
const SORTS: Sort[] = [
  (a, b) => b.length * b.width - a.length * a.width,
  (a, b) => Math.max(b.length, b.width) - Math.max(a.length, a.width),
  (a, b) => b.length + b.width - (a.length + a.width),
  (a, b) => b.length - a.length || b.width - a.width,
  (a, b) => b.width - a.width || b.length - a.length,
];

type Fit = 'area' | 'short-side';
type Split = 'shorter-leftover' | 'longer-leftover' | 'min-area';

const EPS = 1e-9;

function packOnce(
  sheets: Sheet[],
  parts: Part[],
  opts: CutOptions,
  sort: Sort,
  fit: Fit,
  split: Split,
): CutPlan {
  const queue = parts.flatMap((p) => Array.from({ length: p.quantity }, () => p)).sort(sort);
  const instances = sheets.flatMap((s) => Array.from({ length: s.quantity }, () => s));
  const layouts: (SheetLayout & { free: Free[] })[] = [];
  const unplaced: CutPlan['unplaced'] = [];
  const k = opts.kerf;

  const openSheet = (): (SheetLayout & { free: Free[] }) | undefined => {
    const sheet = instances[layouts.length];
    if (!sheet) return undefined;
    const t = opts.trim;
    const layout = {
      sheet,
      placements: [],
      cuts: [] as Cut[],
      usedArea: 0,
      free: [{ x: t, y: t, l: sheet.length - 2 * t, w: sheet.width - 2 * t }],
    };
    if (t > 0) {
      // Trim cuts first, then work inside.
      layout.cuts.push(
        { direction: 'across', at: t, from: 0, to: sheet.width },
        { direction: 'along', at: t, from: t, to: sheet.length },
      );
    }
    layouts.push(layout);
    return layout;
  };

  for (const part of queue) {
    let best:
      | {
          layout: (typeof layouts)[number];
          i: number;
          l: number;
          w: number;
          rot: boolean;
          score: number;
        }
      | undefined;
    const tryLayouts = layouts.length ? layouts : [];
    for (const layout of tryLayouts) {
      layout.free.forEach((f, i) => {
        const options: [number, number, boolean][] = [[part.length, part.width, false]];
        if (part.canRotate && Math.abs(part.length - part.width) > EPS)
          options.push([part.width, part.length, true]);
        for (const [l, w, rot] of options) {
          if (l > f.l + EPS || w > f.w + EPS) continue;
          const score = fit === 'area' ? f.l * f.w - l * w : Math.min(f.l - l, f.w - w);
          if (!best || score < best.score) best = { layout, i, l, w, rot, score };
        }
      });
    }
    if (!best) {
      const layout = openSheet();
      if (layout) {
        const f = layout.free[0]!;
        const options: [number, number, boolean][] = [[part.length, part.width, false]];
        if (part.canRotate) options.push([part.width, part.length, true]);
        for (const [l, w, rot] of options) {
          if (l <= f.l + EPS && w <= f.w + EPS) {
            best = { layout, i: 0, l, w, rot, score: 0 };
            break;
          }
        }
      }
    }
    if (!best) {
      unplaced.push({ partId: part.id, label: part.label, length: part.length, width: part.width });
      continue;
    }

    const { layout, i, l, w, rot } = best;
    const f = layout.free[i]!;
    layout.placements.push({
      partId: part.id,
      label: part.label,
      x: f.x,
      y: f.y,
      length: l,
      width: w,
      rotated: rot,
    });
    layout.usedArea += l * w;
    layout.free.splice(i, 1);

    const restL = f.l - l - k; // leftover along x
    const restW = f.w - w - k; // leftover along y
    // Choose the first (full-length) cut direction.
    let acrossFirst: boolean;
    if (split === 'shorter-leftover') acrossFirst = f.l - l < f.w - w;
    else if (split === 'longer-leftover') acrossFirst = f.l - l >= f.w - w;
    else acrossFirst = restL * f.w < f.l * restW; // keep the larger free piece

    if (acrossFirst) {
      // Cut across at x + l over the whole free width, then along at y + w over l.
      if (restL > EPS) {
        layout.cuts.push({ direction: 'across', at: f.x + l, from: f.y, to: f.y + f.w });
        layout.free.push({ x: f.x + l + k, y: f.y, l: restL, w: f.w });
      }
      if (restW > EPS) {
        layout.cuts.push({ direction: 'along', at: f.y + w, from: f.x, to: f.x + l });
        layout.free.push({ x: f.x, y: f.y + w + k, l, w: restW });
      }
    } else {
      if (restW > EPS) {
        layout.cuts.push({ direction: 'along', at: f.y + w, from: f.x, to: f.x + f.l });
        layout.free.push({ x: f.x, y: f.y + w + k, l: f.l, w: restW });
      }
      if (restL > EPS) {
        layout.cuts.push({ direction: 'across', at: f.x + l, from: f.y, to: f.y + w });
        layout.free.push({ x: f.x + l + k, y: f.y, l: restL, w });
      }
    }
  }

  const used = layouts.filter((l) => l.placements.length);
  const total = used.reduce((s, l) => s + l.sheet.length * l.sheet.width, 0);
  const area = used.reduce((s, l) => s + l.usedArea, 0);
  return {
    layouts: used.map(({ free: _free, ...l }) => l),
    unplaced,
    waste: total ? 1 - area / total : 0,
  };
}

/** Score: fewer unplaced parts, then fewer sheets, then the emptiest last sheet. */
function better(a: CutPlan, b: CutPlan): boolean {
  if (a.unplaced.length !== b.unplaced.length) return a.unplaced.length < b.unplaced.length;
  if (a.layouts.length !== b.layouts.length) return a.layouts.length < b.layouts.length;
  const last = (p: CutPlan) => {
    const l = p.layouts.at(-1);
    return l ? l.usedArea / (l.sheet.length * l.sheet.width) : 0;
  };
  return last(a) < last(b);
}

/** Best guillotine plan over several part orders and heuristics. */
export function pack(sheets: Sheet[], parts: Part[], opts: CutOptions): CutPlan {
  let best: CutPlan | undefined;
  for (const sort of SORTS) {
    for (const fit of ['area', 'short-side'] as Fit[]) {
      for (const split of ['shorter-leftover', 'longer-leftover', 'min-area'] as Split[]) {
        const plan = packOnce(sheets, parts, opts, sort, fit, split);
        if (!best || better(plan, best)) best = plan;
      }
    }
  }
  return best!;
}

/**
 * Largest number of speakers whose parts fit in the available sheets
 * (binary search on the count).
 */
export function maxSpeakers(
  sheets: Sheet[],
  partsPerSpeaker: Part[],
  opts: CutOptions,
  limit = 64,
): number {
  const fits = (n: number) =>
    pack(
      sheets,
      partsPerSpeaker.map((p) => ({ ...p, quantity: p.quantity * n })),
      opts,
    ).unplaced.length === 0;
  if (!fits(1)) return 0;
  let lo = 1;
  let hi = 2;
  while (hi <= limit && fits(hi)) {
    lo = hi;
    hi *= 2;
  }
  hi = Math.min(hi, limit + 1);
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (fits(mid)) lo = mid;
    else hi = mid;
  }
  return lo;
}
