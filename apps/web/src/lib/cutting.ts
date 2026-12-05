import { useMemo } from 'react';
import { DEFAULT_BUILD, planCutting, type Project, type ProjectResult } from '@boxwright/project';
import { material } from './materials.ts';

/** Cutting plan of the current project (memoised). */
export function useCutting(project: Project, result: ProjectResult) {
  const panels = result.panels;
  const build = project.build ?? DEFAULT_BUILD;
  const mat = material(project.enclosure.materialId);
  return useMemo(
    () =>
      panels
        ? planCutting(panels, build, mat ? { grain: mat.grain, sheets: mat.sheets } : undefined)
        : undefined,
    [panels, build, mat],
  );
}
