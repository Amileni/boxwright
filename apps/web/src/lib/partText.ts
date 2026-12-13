import type { CrossoverPart } from '@boxwright/project';
import { fmt } from './format.ts';

export const PART_UNIT = { L: 'mH', C: 'uF', R: 'ohm' } as const;

/** How to buy a value that is not in stock: the nearest one, or a pair. */
export function specialText(p: CrossoverPart): string {
  if (!p.special) return '';
  const u = PART_UNIT[p.part.kind];
  const pair = p.special.pair;
  const near = `nearest stock ${fmt(p.special.nearest, u, 3)}`;
  if (!pair) return near;
  return `${near}, or ${fmt(pair.values[0], u, 3)} ${pair.join === 'parallel' ? 'in parallel with' : 'in series with'} ${fmt(pair.values[1], u, 3)}`;
}

/** What the part goes through at the target level, music peaks included. */
export function stressText(p: CrossoverPart): string {
  const st = p.stress;
  if (!st) return '';
  if (p.part.kind === 'R') return `${st.power < 0.1 ? '< 0.1' : st.power.toFixed(1)} W`;
  if (p.part.kind === 'C') return `${st.voltagePeak.toFixed(0)} V peak`;
  return `${st.currentRms.toFixed(1)} A (${st.currentPeak.toFixed(1)} A peak)`;
}
