import type { Driver, MechanicalParam, Sourced } from './types.ts';

export const ESTIMATE_SOURCE = 'estimate';

/**
 * Fill missing mechanical dimensions with rough estimates so the enclosure
 * geometry can be drafted. Status "estimated": shown with a warning, never used
 * by the acoustic model. Ratios are typical of common cone drivers.
 *
 * Basis, in order of preference: nominal size, else effective diameter from Sd.
 */
export function estimateMechanical(driver: Driver): Driver {
  const m = driver.mechanical;
  let outer = m.outerDiameter?.value;
  if (outer === undefined) {
    if (m.nominalSize) outer = m.nominalSize.value * 1.04;
    else if (driver.ts.sd) outer = 2 * Math.sqrt(driver.ts.sd.value / Math.PI) * 1.4;
  }
  if (outer === undefined) return driver;

  const est = (value: number, unit: string): Sourced => ({
    value,
    unit,
    source: ESTIMATE_SOURCE,
    status: 'estimated',
  });

  const added: Partial<Record<MechanicalParam, Sourced>> = {};
  if (!m.outerDiameter) added.outerDiameter = est(outer, 'm');
  const cutout = m.cutoutDiameter?.value ?? outer * 0.86;
  if (!m.cutoutDiameter) added.cutoutDiameter = est(cutout, 'm');
  const depth = m.depth?.value ?? outer * 0.45;
  if (!m.depth) added.depth = est(depth, 'm');
  if (!m.displacementVolume) {
    added.displacementVolume = est(Math.PI * (cutout / 2) ** 2 * depth * 0.35, 'm^3');
  }
  if (Object.keys(added).length === 0) return driver;

  return {
    ...driver,
    sources: {
      ...driver.sources,
      [ESTIMATE_SOURCE]: {
        type: 'estimate',
        label: 'Estimated from the driver size: check the datasheet',
      },
    },
    mechanical: { ...m, ...added },
  };
}
