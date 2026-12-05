import type { ProjectResult } from './compute.ts';
import type { Project } from './types.ts';

export type StepId =
  'context' | 'drivers' | 'loading' | 'enclosure' | 'filters' | 'room' | 'cutting' | 'export';

export interface Step {
  id: StepId;
  title: string;
  summary: string;
  /** Delivery lot in which the step becomes usable (DESIGN.md, section 12). */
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
    summary: 'Dimensions, material, radiator placement.',
    lot: 1,
  },
  {
    id: 'filters',
    title: 'Filters',
    summary: 'Digital EQ or a passive network from standard parts; electronics in or out.',
    lot: 2,
  },
  { id: 'room', title: 'Room', summary: 'Response in a room, several speakers, outdoor.', lot: 4 },
  { id: 'cutting', title: 'Cutting', summary: 'Optimised cutting plan from your sheets.', lot: 2 },
  { id: 'export', title: 'Export', summary: 'PDF, SVG, DXF and CSV.', lot: 2 },
];

/** A step is complete when everything it asks for is filled in and usable. */
export function stepComplete(id: StepId, project: Project, result: ProjectResult): boolean {
  switch (id) {
    case 'context': {
      const c = project.context;
      const roomOk =
        c.environment === 'outdoor' ||
        (c.roomSize !== undefined && (c.roomSize !== 'custom' || !!c.room));
      return (
        c.environment !== undefined && c.listening !== undefined && c.format !== undefined && roomOk
      );
    }
    case 'drivers':
      return !!result.driver?.sim;
    case 'loading':
      return project.load.kind !== undefined && !!result.selected && !result.selected.disqualified;
    case 'enclosure':
      return (
        project.enclosure.materialId !== undefined &&
        project.enclosure.thickness !== undefined &&
        !!result.box &&
        result.box.portFit !== 'too-long'
      );
    case 'filters':
      if ((project.ways ?? []).length) return project.crossover !== undefined && !!result.system;
      return project.filters !== undefined && !!result.selected;
    case 'cutting':
    case 'export':
      // Settings confirmed (or edited) on a complete enclosure.
      return (
        project.build !== undefined && stepComplete('enclosure', project, result) && !!result.panels
      );
    default:
      return false;
  }
}
