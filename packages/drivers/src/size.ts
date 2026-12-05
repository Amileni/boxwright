import type { Driver } from './types.ts';

/** Driver size classes used to browse the bank (DESIGN.md, section 10.5). */
export type SizeClass = 'small' | 'mid' | 'large' | 'xl';

export const SIZE_CLASSES: { id: SizeClass; label: string; maxInch: number }[] = [
  { id: 'small', label: '≤ 4″', maxInch: 4.5 },
  { id: 'mid', label: '5–7″', maxInch: 7.4 },
  { id: 'large', label: '8″', maxInch: 9.5 },
  { id: 'xl', label: '10″ +', maxInch: Infinity },
];

/**
 * Nominal size in inches: published nominal size, else from the effective
 * piston diameter (typically about 80 % of the nominal size).
 */
export function nominalInches(driver: Driver): number | undefined {
  const n = driver.mechanical.nominalSize?.value;
  if (n !== undefined) return n / 0.0254;
  const sd = driver.ts.sd?.value;
  if (sd !== undefined) return (2 * Math.sqrt(sd / Math.PI)) / 0.8 / 0.0254;
  return undefined;
}

export function sizeClass(driver: Driver): SizeClass | undefined {
  const inches = nominalInches(driver);
  if (inches === undefined) return undefined;
  return SIZE_CLASSES.find((c) => inches <= c.maxInch)!.id;
}
