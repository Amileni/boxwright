import { computeProject } from './compute.ts';
import { speakerImpedance } from './impedance.ts';
import { CROSSOVER_KITS, type CrossoverKit } from './kits.ts';
import type { Project } from './types.ts';

export interface KitComparison {
  /** Undefined for the network Boxwright calculates. */
  kit?: CrossoverKit;
  /** RMS and worst deviation from the expected curve, 150 Hz – 15 kHz, dB. */
  rms: number;
  worst: number;
  /** Lowest impedance of the speaker, Ω. */
  minImpedance?: number;
}

/**
 * The calculated passive crossover against every ready-made board that suits
 * the number of ways, on these drivers, best first (DESIGN.md, section 10.15).
 */
export function compareKits(
  project: Project,
  densityOf: (materialId: string) => number | undefined = () => undefined,
): KitComparison[] {
  const ways = 1 + (project.ways ?? []).length;
  const base = project.crossover ?? { mode: 'passive' as const, points: [] };
  const run = (kitId?: string): KitComparison | undefined => {
    const crossover = { ...base, mode: 'passive' as const };
    if (kitId) crossover.kit = kitId;
    else delete crossover.kit;
    const p: Project = { ...project, crossover };
    const r = computeProject(p, densityOf);
    const s = r.system;
    if (!s) return undefined;
    const dev = s.sum.db.flatMap((v, i) =>
      s.sum.freq[i]! >= 150 && s.sum.freq[i]! <= 15000 ? [Math.abs(v - s.target[i]!)] : [],
    );
    const z = speakerImpedance(p, r);
    return {
      ...(kitId ? { kit: CROSSOVER_KITS.find((k) => k.id === kitId)! } : {}),
      rms: Math.sqrt(dev.reduce((a, b) => a + b * b, 0) / (dev.length || 1)),
      worst: Math.max(...dev),
      ...(z ? { minImpedance: z.min } : {}),
    };
  };
  const out = [run(), ...CROSSOVER_KITS.filter((k) => k.ways === ways).map((k) => run(k.id))];
  return out.filter((x): x is KitComparison => !!x).sort((a, b) => a.rms - b.rms);
}
