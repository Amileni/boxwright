import { readdirSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { checkDriver, completeness, parseDriver, type Driver } from './index.ts';

/** Every file of the published bank (data/drivers). */
function published(): { file: string; driver: Driver }[] {
  const root = new URL('../../../data/drivers/', import.meta.url);
  const out: { file: string; driver: Driver }[] = [];
  for (const brand of readdirSync(root)) {
    for (const file of readdirSync(new URL(`${brand}/`, root))) {
      const r = parseDriver(JSON.parse(readFileSync(new URL(`${brand}/${file}`, root), 'utf8')));
      if (!r.ok) throw new Error(`${brand}/${file}: ${r.errors.join('; ')}`);
      out.push({ file: `${brand}/${file}`, driver: r.driver });
    }
  }
  return out;
}

describe('published driver bank', () => {
  const all = published();

  it('has the curated set', () => {
    expect(all.filter((d) => d.driver.kind !== 'passive-radiator').length).toBeGreaterThanOrEqual(
      18,
    );
    expect(all.filter((d) => d.driver.kind === 'passive-radiator').length).toBeGreaterThanOrEqual(
      11,
    );
  });

  it('ids match file paths and every record cites a source with a URL', () => {
    for (const { file, driver } of all) {
      expect(`${driver.id}.json`).toBe(file);
      if (driver.brand.startsWith('Example')) continue;
      expect(Object.values(driver.sources).every((s) => s.url)).toBe(true);
      expect(driver.license).toBe('CC-BY-4.0');
    }
  });

  it('every driver can be simulated', () => {
    for (const { file, driver } of all) {
      if (driver.kind === 'passive-radiator' || driver.kind === 'tweeter') continue;
      expect([file, completeness(driver).missingForSimulation]).toEqual([file, []]);
    }
  });

  it('every tweeter has what its model and its mounting need', () => {
    const tweeters = all.filter((d) => d.driver.kind === 'tweeter');
    expect(tweeters.length).toBeGreaterThanOrEqual(3);
    for (const { file, driver } of tweeters) {
      const has = [
        driver.ts.fs,
        driver.ts.qts,
        driver.ts.re,
        driver.electrical.sensitivity,
        driver.mechanical.outerDiameter,
        driver.mechanical.cutoutDiameter,
        driver.mechanical.depth,
      ].every(Boolean);
      expect([file, has]).toEqual([file, true]);
    }
  });

  it('every passive radiator has what the alignment needs', () => {
    for (const { file, driver } of all) {
      if (driver.kind !== 'passive-radiator') continue;
      for (const p of ['sd', 'mms', 'cms', 'qms'] as const) {
        expect([file, p, driver.ts[p] !== undefined]).toEqual([file, p, true]);
      }
    }
  });

  // Discrepancies inside the manufacturer data, documented in the file notes.
  const KNOWN = ['visaton/fr-10-8.json: Inconsistent values: Qes'];

  it('has no consistency warning beyond the documented ones', () => {
    const warnings = all.flatMap(({ file, driver }) =>
      checkDriver(driver)
        .filter((i) => i.level === 'warning')
        .map((i) => `${file}: ${i.message}`),
    );
    expect(warnings.filter((w) => !KNOWN.some((k) => w.startsWith(k)))).toEqual([]);
    for (const k of KNOWN)
      expect(all.some((d) => k.startsWith(d.file) && d.driver.notes)).toBe(true);
  });
});
