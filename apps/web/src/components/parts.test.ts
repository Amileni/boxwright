import { describe, expect, it } from 'vitest';
import type { CrossoverPart } from '@boxwright/project';
import type { PartTypeId } from '@boxwright/engine';
import { groupParts } from './CrossoverPanel.tsx';
import { specialText, stressText } from '../lib/partText.ts';

const part = (
  ref: string,
  kind: 'L' | 'C' | 'R',
  value: number,
  type: PartTypeId,
  extra: Partial<CrossoverPart> = {},
): CrossoverPart => ({
  ref,
  way: 0,
  id: ref,
  part: { kind, value },
  role: 'filter',
  type,
  spec: '',
  loss: 0,
  price: 1,
  tolerance: 0.05,
  ...extra,
});

describe('shopping list', () => {
  it('groups identical parts of the same type, and keeps other types apart', () => {
    const groups = groupParts([
      part('R1', 'R', 4.7, 'cement-10'),
      part('R2', 'R', 4.7, 'cement-10', { role: 'pad' }),
      part('C1', 'C', 1e-5, 'mkp'),
      part('C2', 'C', 1e-5, 'mkp'),
      part('L1', 'L', 1e-3, 'air-18'),
      part('L2', 'L', 1e-3, 'iron'),
    ]);
    expect(groups.map((g) => [g.kind, g.refs])).toEqual([
      ['L', ['L1']],
      ['L', ['L2']],
      ['C', ['C1', 'C2']],
      ['R', ['R1', 'R2']],
    ]);
    expect(groups.find((g) => g.kind === 'C')!.spec).toBe(
      'Polypropylene capacitor (MKP), 100 V or more',
    );
  });

  it('says how to buy a special value, and what each part goes through', () => {
    const c = part('C1', 'C', 2.73e-6, 'mkp', {
      special: {
        nearest: 2.7e-6,
        pair: { values: [2.2e-6, 0.56e-6], join: 'parallel', value: 2.76e-6 },
      },
      stress: { voltagePeak: 41.2, currentRms: 0.3, currentPeak: 1, power: 0 },
    });
    expect(specialText(c)).toContain('in parallel with');
    expect(stressText(c)).toBe('41 V peak');
    const r = part('R1', 'R', 4.7, 'cement-10', {
      stress: { voltagePeak: 5, currentRms: 0.5, currentPeak: 1, power: 1.18 },
    });
    expect(stressText(r)).toBe('1.2 W');
  });
});
