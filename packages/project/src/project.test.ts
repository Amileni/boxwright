import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { parseDriver, type Driver } from '@boxwright/drivers';
import { portPipeResonance } from '@boxwright/engine';
import {
  affectedOutputs,
  computeProject,
  contextTargets,
  downstream,
  influencePath,
  newProject,
  parseProject,
  stepComplete,
  type Project,
} from './index.ts';

const w165 = (): Driver => {
  const r = parseDriver(
    JSON.parse(
      readFileSync(
        new URL('../../../data/examples/synthetic-w165.driver.json', import.meta.url),
        'utf8',
      ),
    ),
  );
  if (!r.ok) throw new Error(r.errors.join());
  return r.driver;
};

describe('targets from context', () => {
  it('asks more of a party speaker than a quiet one', () => {
    const quiet = contextTargets({ environment: 'indoor', roomSize: 'small', listening: 'quiet' });
    const party = contextTargets({ environment: 'indoor', roomSize: 'small', listening: 'party' });
    expect(party.spl).toBeGreaterThan(quiet.spl);
    expect(party.priority).toBe('output');
    expect(quiet.priority).toBe('extension');
  });
});

describe('dependency graph', () => {
  it('context reaches the geometry through the recommended load', () => {
    expect(downstream('driver').has('geometry')).toBe(true);
    expect(influencePath('driver', 'geometry')).toEqual(['driver', 'geometry']);
    expect(influencePath('context', 'geometry')).toEqual([
      'context',
      'targets',
      'recommendation',
      'load',
      'geometry',
    ]);
  });

  it('the material changes the geometry, the baffle response, the filters and the cut plan', () => {
    // Filters follow the baffle step, so they reach the impedance and excursion.
    expect(affectedOutputs('enclosure').sort()).toEqual(
      [
        'chart-response',
        'chart-filters',
        'chart-impedance',
        'chart-excursion',
        'cut-plan',
        'dimensions',
        'view-3d',
      ].sort(),
    );
  });
});

describe('project', () => {
  it('round-trips through the file format', () => {
    const p: Project = { ...newProject('p1'), driver: w165() };
    const r = parseProject(JSON.parse(JSON.stringify(p)));
    expect(r.ok).toBe(true);
  });

  it('rejects broken files', () => {
    expect(parseProject({ schemaVersion: 2 }).ok).toBe(false);
  });

  it('computes the whole chain and tracks step completion', () => {
    const p: Project = newProject('p1');
    let r = computeProject(p);
    expect(stepComplete('context', p, r)).toBe(false);
    expect(stepComplete('drivers', p, r)).toBe(false);

    p.context = { environment: 'indoor', roomSize: 'small', listening: 'quiet', format: 'any' };
    p.driver = w165();
    r = computeProject(p);
    expect(stepComplete('context', p, r)).toBe(true);
    expect(stepComplete('drivers', p, r)).toBe(true);
    expect(stepComplete('loading', p, r)).toBe(false); // recommendation shown, not yet chosen
    expect(r.selected?.kind).toBe(r.recommendation?.best);

    p.load = { kind: 'passive-radiator', radiatorFace: 'bottom' };
    p.enclosure = { ...p.enclosure, materialId: 'mdf', thickness: 0.018 };
    r = computeProject(p, () => 720);
    expect(stepComplete('loading', p, r)).toBe(true);
    expect(stepComplete('enclosure', p, r)).toBe(true);
    expect(r.box?.feetHeight).toBeGreaterThan(0.02);
    expect(r.box?.netVolume).toBeCloseTo(r.selected!.load.vb, 9);
    expect(r.box?.mass).toBeGreaterThan(1);
  });

  it('applies volume and port overrides', () => {
    const p: Project = { ...newProject('p1'), driver: w165() };
    p.load = { kind: 'vented', vb: 0.03, portDiameter: 0.05, radiatorFace: 'rear' };
    const r = computeProject(p);
    expect(r.selected?.load.vb).toBe(0.03);
    expect(r.selected?.load.kind === 'vented' && r.selected.load.port.diameter).toBe(0.05);
    // The pipe resonance note follows the overridden port.
    const load = r.selected!.load;
    const pipe = load.kind === 'vented' ? Math.round(portPipeResonance(load.port)) : 0;
    expect(r.selected!.notes.some((n) => n.message.includes(`near ${pipe} Hz`))).toBe(true);
  });
});
