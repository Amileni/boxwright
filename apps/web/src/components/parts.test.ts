import { describe, expect, it } from 'vitest';
import type { CrossoverPart } from '@boxwright/project';
import { groupParts } from './CrossoverPanel.tsx';

const part = (
  ref: string,
  kind: 'L' | 'C' | 'R',
  value: number,
  spec: string,
  core?: 'air' | 'iron',
): CrossoverPart => ({
  ref,
  way: 0,
  part: { kind, value, ...(core ? { core } : {}) },
  role: 'filter',
  spec,
  price: 1,
  tolerance: 0.05,
});

describe('shopping list', () => {
  it('groups identical parts, keeps different cores apart, and takes MKP when one needs it', () => {
    const groups = groupParts([
      part('R1', 'R', 4.7, '10 W cement resistor'),
      part('R2', 'R', 4.7, '10 W cement resistor (level)'),
      part('C1', 'C', 1e-5, 'Film capacitor (MKT or MKP), 100 V or more'),
      part('C2', 'C', 1e-5, 'Film capacitor (MKP), 100 V or more'),
      part('L1', 'L', 1e-3, 'Air-core coil', 'air'),
      part('L2', 'L', 1e-3, 'Iron-core coil', 'iron'),
    ]);
    expect(groups.map((g) => [g.kind, g.refs])).toEqual([
      ['L', ['L1']],
      ['L', ['L2']],
      ['C', ['C1', 'C2']],
      ['R', ['R1', 'R2']],
    ]);
    expect(groups.find((g) => g.kind === 'C')!.spec).toContain('(MKP)');
  });
});
