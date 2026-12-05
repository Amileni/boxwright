import {
  maxSpeakers,
  pack,
  type CutOptions,
  type CutPlan,
  type Part,
  type Sheet,
} from '@boxwright/cutting';
import type { Panel } from '@boxwright/geometry';
import type { BuildChoice, CutMethod } from './types.ts';

/** Cutting methods of lot 2 (DESIGN.md, section 8.1); CNC comes in lot 5. */
export const CUT_METHODS: {
  id: CutMethod;
  label: string;
  detail: string;
  kerf: number;
  trim: number;
  /** Smallest part a store usually agrees to cut, m. */
  minPart?: number;
}[] = [
  {
    id: 'saw',
    label: 'Hand or circular saw',
    detail: 'Through cuts, trim the factory edges',
    kerf: 0.003,
    trim: 0.01,
  },
  {
    id: 'table',
    label: 'Table saw',
    detail: 'Guillotine cuts, group identical settings',
    kerf: 0.003,
    trim: 0.005,
  },
  {
    id: 'store',
    label: 'Cut in store',
    detail: 'Cut list to hand over',
    kerf: 0.004,
    trim: 0.01,
    minPart: 0.06,
  },
];

export const DEFAULT_BUILD: BuildChoice = { method: 'saw', speakers: 2, sheets: [] };

export interface CuttingResult {
  parts: Part[];
  sheets: Sheet[];
  options: CutOptions;
  plan: CutPlan;
  /** Largest number of speakers the sheets allow. */
  maxSpeakers: number;
  warnings: string[];
}

/**
 * Parts to cut for one speaker. With a grain (plywood, solid wood), parts keep
 * the grain vertical on the front, back and sides, front to back on top and
 * bottom, and are not rotated.
 */
export function partsFor(panels: Panel[], grain: boolean): Part[] {
  const byShape = new Map<string, Part>();
  for (const p of panels) {
    // The panel "height" is its vertical size, or its depth for top and bottom:
    // the grain runs along it.
    const length = grain ? p.height : Math.max(p.width, p.height);
    const width = grain ? p.width : Math.min(p.width, p.height);
    const key = `${length.toFixed(4)}x${width.toFixed(4)}`;
    const existing = byShape.get(key);
    if (existing) {
      existing.quantity += 1;
      existing.label += ` / ${p.name}`;
    } else {
      byShape.set(key, { id: p.id, label: p.name, length, width, quantity: 1, canRotate: !grain });
    }
  }
  return [...byShape.values()];
}

export function planCutting(
  panels: Panel[],
  build: BuildChoice,
  material: { grain: boolean; sheets: [number, number][] } | undefined,
): CuttingResult {
  const method = CUT_METHODS.find((m) => m.id === build.method) ?? CUT_METHODS[0]!;
  const options: CutOptions = { kerf: build.kerf ?? method.kerf, trim: build.trim ?? method.trim };
  const grain = material?.grain ?? false;
  const perSpeaker = partsFor(panels, grain);
  const parts = perSpeaker.map((p) => ({ ...p, quantity: p.quantity * build.speakers }));

  let sheets: Sheet[];
  let plan: CutPlan;
  if (build.sheets.length) {
    sheets = build.sheets.map((s, i) => ({
      id: `s${i}`,
      label: `${Math.round(s.length * 1000)} × ${Math.round(s.width * 1000)} mm`,
      ...s,
    }));
    plan = pack(sheets, parts, options);
  } else {
    // No stock entered: try each retail format of the material and keep the one
    // that uses the least sheet area (a small speaker does not need a full panel).
    const formats = material?.sheets.length ? material.sheets : [[2440, 1220] as [number, number]];
    let best: { sheets: Sheet[]; plan: CutPlan; area: number } | undefined;
    for (const [l, w] of formats) {
      const candidate: Sheet[] = [
        { id: 's0', label: `${l} × ${w} mm`, length: l / 1000, width: w / 1000, quantity: 50 },
      ];
      const p = pack(candidate, parts, options);
      if (p.unplaced.length) continue;
      const area = p.layouts.length * (l / 1000) * (w / 1000);
      if (!best || area < best.area) best = { sheets: candidate, plan: p, area };
    }
    if (best) {
      sheets = best.sheets;
      plan = best.plan;
    } else {
      const [l, w] = formats[0]!;
      sheets = [
        { id: 's0', label: `${l} × ${w} mm`, length: l / 1000, width: w / 1000, quantity: 50 },
      ];
      plan = pack(sheets, parts, options);
    }
  }

  const warnings: string[] = [];
  if (plan.unplaced.length) {
    warnings.push(
      `${plan.unplaced.length} part(s) do not fit on the sheets: add sheets, use larger ones, or change the proportions.`,
    );
  }
  if (method.minPart) {
    const small = perSpeaker.filter((p) => Math.min(p.length, p.width) < method.minPart!);
    if (small.length) {
      warnings.push(
        `Some parts are narrower than ${Math.round(method.minPart * 1000)} mm: check that the store accepts them.`,
      );
    }
  }
  const max = build.sheets.length ? maxSpeakers(sheets, perSpeaker, options) : Infinity;
  return { parts, sheets, options, plan, maxSpeakers: max, warnings };
}
