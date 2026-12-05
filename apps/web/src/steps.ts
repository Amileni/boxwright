export interface Step {
  id: string;
  title: string;
  summary: string;
  /** Delivery lot in which the step becomes usable (see docs/DESIGN.md). */
  lot: number;
}

export const STEPS: readonly Step[] = [
  {
    id: 'context',
    title: 'Context',
    summary: 'Indoor or outdoor, room size, listening style.',
    lot: 1,
  },
  {
    id: 'drivers',
    title: 'Drivers',
    summary: 'Pick a driver from the bank or import its data.',
    lot: 1,
  },
  {
    id: 'loading',
    title: 'Loading',
    summary: 'Sealed, vented or passive radiator, compared on one graph.',
    lot: 1,
  },
  {
    id: 'enclosure',
    title: 'Enclosure',
    summary: 'Dimensions, shape, driver placement, 3D view.',
    lot: 1,
  },
  {
    id: 'crossover',
    title: 'Crossover',
    summary: 'Active or passive filters for 2 and 3-way designs.',
    lot: 3,
  },
  {
    id: 'room',
    title: 'Room',
    summary: 'Response in a room, several speakers, outdoor.',
    lot: 4,
  },
  {
    id: 'cutting',
    title: 'Cutting',
    summary: 'Optimised cutting plan from your sheets.',
    lot: 2,
  },
  {
    id: 'export',
    title: 'Export',
    summary: 'PDF, SVG, DXF and CSV.',
    lot: 2,
  },
];
