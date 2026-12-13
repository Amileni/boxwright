import { useMemo } from 'react';
import {
  amplifierPower,
  crossoverParts,
  formatOf,
  speakerImpedance,
  targetImpedance,
  type DesignNote,
  type Project,
  type ProjectResult,
  type StepId,
} from '@boxwright/project';
import { useCutting } from './cutting.ts';
import { hz } from './format.ts';

export interface StepNote extends DesignNote {
  step: StepId;
}

/** The format is too small for the chosen design (DESIGN.md, section 10.5). */
export function formatProblem(project: Project, result: ProjectResult): string | undefined {
  const format = formatOf(project.context.format);
  const vb = result.selected?.load.vb;
  if (!format?.volume || vb === undefined) return undefined;
  const max = format.volume[1];
  const name = format.label.toLowerCase();
  if (vb > max * 1.05) {
    return `This design needs ${(vb * 1000).toFixed(1)} L, more than a ${name} box (${(max * 1000).toFixed(0)} L).`;
  }
  const capped = result.selected?.notes.some((n) => n.message.startsWith('Volume limited'));
  if (capped && (result.selected?.f3 ?? Infinity) > result.targets.fLow * 1.3) {
    return `This driver would like a larger box than a ${name} one: the volume is capped, the bass rolls off earlier.`;
  }
  return undefined;
}

/** Every note of the project, by step: shown in the header (Notes menu). */
export function useProjectNotes(project: Project, result: ProjectResult): StepNote[] {
  const cut = useCutting(project, result);
  return useMemo(() => {
    const out: StepNote[] = [];
    const seen = new Set<string>();
    const add = (step: StepId, level: DesignNote['level'], message: string) => {
      if (seen.has(message)) return;
      seen.add(message);
      out.push({ step, level, message });
    };

    // Drivers: missing data, inconsistencies, estimates.
    const d = result.driver;
    if (d) {
      if (d.missing.length) {
        add(
          'drivers',
          'error',
          `${d.driver.brand} ${d.driver.model}: missing for the simulation: ${d.missing.join(', ')}.`,
        );
      }
      // Estimated mounting values are listed with the driver table.
      for (const i of d.issues) {
        if (!i.message.includes('is an estimate')) add('drivers', i.level, i.message);
      }
    }

    // Loading: the chosen design.
    for (const n of result.selected?.notes ?? []) add('loading', n.level, n.message);

    // Enclosure.
    const fmt = formatProblem(project, result);
    if (fmt) add('enclosure', 'warning', fmt);
    for (const w of result.box?.warnings ?? []) add('enclosure', 'warning', w);

    // Filters: crossover, single-driver filters, impedance, amplifier, port.
    const sys = result.system;
    if (sys && sys.ways.length > 1) {
      for (const n of sys.notes) add('filters', n.level, n.message);
    } else {
      for (const n of result.filters?.notes ?? []) add('filters', n.level, n.message);
      const z = speakerImpedance(project, result);
      const target = targetImpedance(project);
      if (z && target !== undefined && z.min < 0.8 * target - 0.05) {
        add(
          'filters',
          'warning',
          `Speaker impedance falls to ${z.min.toFixed(1)} Ω near ${hz(z.minFreq)}, below ${(0.8 * target).toFixed(1)} Ω (80 % of ${target} Ω): check that the amplifier accepts it, or pick a driver of higher impedance.`,
        );
      }
    }
    const amp = amplifierPower(project, result);
    for (const n of amp?.notes ?? []) add('filters', n.level, n.message);
    // Crossover parts pushed past their rating at the target level.
    if (sys?.ways.some((w) => w.network || w.netlist)) {
      for (const p of crossoverParts(sys, amp)) {
        if (p.overload) {
          add(
            'filters',
            'warning',
            `${p.ref} (${p.spec}) ${p.overload} at the target level: take a part rated higher.`,
          );
        }
      }
    }
    const load = result.selected?.load;
    if (load?.kind === 'vented' || load?.kind === 'passive-radiator') {
      const what = load.kind === 'vented' ? 'port' : 'radiator';
      const highPass = !!result.filters?.digital?.highPass;
      add(
        'filters',
        'info',
        `Below the tuning (${hz(result.selected?.response.fb)}) the cone is no longer held by the air in the box: ${highPass ? 'the DSP high-pass keeps it within Xmax.' : `avoid deep bass content at high level, or use a DSP with a high-pass (the ${what} output is part of the simulated response).`}`,
      );
    }

    // Cutting and export.
    for (const w of cut?.warnings ?? []) add('cutting', 'warning', w);
    const routes = result.portRoutes;
    if (routes && !routes.every((r) => r.fits)) {
      add('export', 'warning', `The 3D-printed port does not fit yet: ${routes[0]?.reason ?? ''}`);
    }
    return out;
  }, [project, result, cut]);
}
