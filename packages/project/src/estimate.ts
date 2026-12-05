import {
  SIZE_CLASSES,
  completeness,
  deriveMissing,
  sizeClass,
  type Driver,
} from '@boxwright/drivers';
import { designSealed, recommend, toSimDriver, type Targets } from '@boxwright/engine';
import type { Dimensions } from '@boxwright/geometry';
import { sizeBox } from './compute.ts';
import type { Format } from './formats.ts';

export type Fit = 'fits' | 'larger' | 'smaller' | 'unknown';

export interface SizeEstimate {
  /** Smallest and largest net volume among the usable alignments, m³. */
  volume?: [number, number];
  /** Outside size of the smallest box, with the format proportions, m. */
  external?: Dimensions;
  fit: Fit;
}

const cache = new Map<string, SizeEstimate>();

/**
 * Box size a driver needs, before it is chosen (DESIGN.md, section 10.5).
 * Range: from the smallest acceptable box (sealed, Qtc 1.0) to the largest of the
 * recommended alignments, computed without the volume limit. The fit compares
 * that range with the format.
 */
export function estimateSize(
  driver: Driver,
  format: Format | undefined,
  targets: Targets,
): SizeEstimate {
  const key = `${driver.id}|${format?.id}|${targets.fLow}|${targets.power}|${targets.priority}`;
  const hit = cache.get(key);
  if (hit) return hit;

  let result: SizeEstimate = { fit: 'unknown' };
  const full = deriveMissing(driver);
  if (driver.kind !== 'passive-radiator' && !completeness(full).missingForSimulation.length) {
    const sim = toSimDriver(full);
    const { maxVolume: _ignored, ...free } = targets;
    const volumes = recommend(sim, free)
      .candidates.filter((c) => !c.disqualified)
      .map((c) => c.load.vb);
    // The smallest acceptable box is a sealed one at Qtc 1.0 (DESIGN.md, 10.5):
    // small, high-Qts drivers are meant for it.
    if (sim.qts < 0.95) volumes.push(designSealed(sim, { qtc: 1.0 }).load.vb);
    if (volumes.length) {
      const vMin = Math.min(...volumes);
      const vMax = Math.max(...volumes);
      const box = sizeBox(
        driver,
        { kind: 'sealed', vb: vMin },
        {
          thickness: format?.thickness ?? 0.018,
          ratios: format?.ratios ?? { width: 0.62, height: 1.62, depth: 1 },
          face: 'rear',
        },
      );
      let fit: Fit = 'unknown';
      if (format?.volume) {
        const [lo, hi] = format.volume;
        fit = vMin > hi * 1.1 ? 'larger' : vMax < lo * 0.9 ? 'smaller' : 'fits';
        // The driver itself must suit the format: a 15″ cone makes no portable
        // speaker, whatever its theoretical minimum volume.
        const cls = sizeClass(driver);
        if (cls && !format.sizeClasses.includes(cls)) {
          const order = SIZE_CLASSES.map((c) => c.id);
          const largest = Math.max(...format.sizeClasses.map((c) => order.indexOf(c)));
          fit = order.indexOf(cls) > largest ? 'larger' : 'smaller';
        }
      }
      result = { volume: [vMin, vMax], external: box.external, fit };
    }
  }
  cache.set(key, result);
  return result;
}
