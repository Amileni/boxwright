import type { SizeClass } from '@boxwright/drivers';
import type { Priority } from '@boxwright/engine';
import type { Dimensions, RadiatorFace } from '@boxwright/geometry';
import type { FormatId } from './types.ts';

/**
 * Speaker formats (DESIGN.md, section 10.5). Example sizes are outside
 * dimensions computed with the format proportions, panel thickness included,
 * about 6 % added for the driver and port.
 */
export interface Format {
  id: FormatId;
  label: string;
  detail: string;
  /** Net volume range, m³. */
  volume?: [number, number];
  /** Example outside sizes, W × H × D. */
  examples: string[];
  /** Default lowest frequency target, Hz. */
  fLow?: number;
  ratios: Dimensions;
  /** Default panel thickness, m. */
  thickness: number;
  sizeClasses: SizeClass[];
  /** Overrides the priority derived from the listening style. */
  priority?: Priority;
  radiatorFace: RadiatorFace;
}

export const FORMATS: Format[] = [
  {
    id: 'portable',
    label: 'Portable',
    detail: 'Carried around, battery-friendly',
    volume: [0.001, 0.006],
    examples: ['23 × 12 × 11 cm (1.5 L)', '34 × 16 × 15 cm (5 L)'],
    fLow: 70,
    ratios: { width: 1.8, height: 0.8, depth: 0.7 },
    thickness: 0.012,
    sizeClasses: ['small'],
    priority: 'compact',
    radiatorFace: 'rear',
  },
  {
    id: 'bookshelf',
    label: 'Bookshelf',
    detail: 'On a shelf or a stand',
    volume: [0.005, 0.02],
    examples: ['18 × 27 × 23 cm (6 L)', '23 × 36 × 29 cm (15 L)'],
    fLow: 50,
    ratios: { width: 0.75, height: 1.25, depth: 1 },
    thickness: 0.018,
    sizeClasses: ['small', 'mid'],
    radiatorFace: 'rear',
  },
  {
    id: 'floor',
    label: 'Floor-standing',
    detail: 'Column on the floor',
    volume: [0.02, 0.06],
    examples: ['19 × 70 × 29 cm (25 L)', '24 × 93 × 38 cm (60 L)'],
    fLow: 38,
    ratios: { width: 0.6, height: 2.6, depth: 1 },
    thickness: 0.018,
    sizeClasses: ['mid', 'large'],
    radiatorFace: 'rear',
  },
  {
    id: 'party',
    label: 'Party / PA',
    detail: 'Loud, high efficiency',
    volume: [0.03, 0.12],
    examples: ['30 × 48 × 39 cm (40 L)', '42 × 68 × 55 cm (120 L)'],
    fLow: 45,
    ratios: { width: 0.75, height: 1.25, depth: 1 },
    thickness: 0.018,
    sizeClasses: ['large', 'xl'],
    priority: 'output',
    radiatorFace: 'rear',
  },
  {
    id: 'subwoofer',
    label: 'Subwoofer',
    detail: 'Bass only, next to other speakers',
    volume: [0.025, 0.1],
    examples: ['35 cm cube (30 L)', '51 cm cube (100 L)'],
    fLow: 30,
    ratios: { width: 1, height: 1, depth: 1 },
    thickness: 0.019,
    sizeClasses: ['large', 'xl'],
    radiatorFace: 'bottom',
  },
  {
    id: 'any',
    label: 'No preference',
    detail: 'Size follows the driver',
    examples: [],
    ratios: { width: 0.62, height: 1.62, depth: 1 },
    thickness: 0.018,
    sizeClasses: ['small', 'mid', 'large', 'xl'],
    radiatorFace: 'rear',
  },
];

export function formatOf(id: FormatId | undefined): Format | undefined {
  return FORMATS.find((f) => f.id === id);
}
