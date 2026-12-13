import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { parseDriver, type Driver } from '@boxwright/drivers';
import { ladderToNetlist, portPipeResonance } from '@boxwright/engine';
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

  it('keeps a custom crossover in the file format, and rejects a broken one', () => {
    const net = ladderToNetlist({
      elements: [
        { place: 'series', parts: [{ kind: 'C', value: 10e-6 }], role: 'filter' },
        { place: 'shunt', parts: [{ kind: 'L', value: 0.5e-3 }], role: 'filter' },
      ],
      core: 'air',
    });
    const way = { ...net, parts: net.parts.map((x) => ({ ...x, label: x.id })) };
    const custom = {
      basedOn: 'calculated',
      ways: [way],
      target: { kind: 'tilt' as const, slope: -0.5, pivot: 1000 },
      snapshots: [],
    };
    const p: Project = {
      ...newProject('p1'),
      driver: w165(),
      crossover: { mode: 'passive', points: [], custom },
    };
    const r = parseProject(JSON.parse(JSON.stringify(p)));
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.project.crossover?.custom).toEqual(custom);
    const loop = structuredClone(p);
    loop.crossover!.custom!.ways[0]!.parts[0]!.nodes = ['n1', 'n1'];
    expect(parseProject(JSON.parse(JSON.stringify(loop))).ok).toBe(false);
    const many = structuredClone(p);
    many.crossover!.custom!.snapshots = Array.from({ length: 6 }, (_, i) => ({
      id: `s${i}`,
      name: `S${i}`,
      createdAt: '2026-12-13T00:00:00Z',
      ways: [way],
      target: { kind: 'flat' as const },
    }));
    expect(parseProject(JSON.parse(JSON.stringify(many))).ok).toBe(false);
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

  it('stuffing keeps the tuning with a shorter port', () => {
    const p: Project = { ...newProject('p1'), driver: w165() };
    p.load = { kind: 'vented', vb: 0.03, fb: 40, radiatorFace: 'rear' };
    const bare = computeProject(p).selected!;
    p.load.stuffing = 'heavy';
    const filled = computeProject(p).selected!;
    expect(filled.load.fill?.volumeGain).toBe(1.15);
    expect(filled.load.vb).toBe(0.03);
    expect(filled.response.fb).toBeCloseTo(40, 1);
    const length = (c: typeof bare) => (c.load.kind === 'vented' ? c.load.port.length : 0);
    expect(length(filled)).toBeLessThan(length(bare));
    expect(parseProject(JSON.parse(JSON.stringify(p))).ok).toBe(true);
  });

  it('flares a printed port in proportion to the bore actually used', () => {
    const p: Project = { ...newProject('p1'), driver: w165() };
    p.load = {
      kind: 'vented',
      vb: 0.03,
      portStyle: 'printed',
      portFlare: 1,
      portDiameter: 0.05,
      radiatorFace: 'rear',
    };
    const load = computeProject(p).selected!.load;
    expect(load.kind === 'vented' && load.port.flare).toBeCloseTo(0.025, 9);
  });

  it('adds no baffle step to an FRD measured in the box', () => {
    const p: Project = { ...newProject('p1'), driver: w165() };
    p.load = { kind: 'sealed', radiatorFace: 'rear' };
    const freq = Array.from({ length: 50 }, (_, i) => 100 * 200 ** (i / 49));
    p.main = { frd: { name: 'flat.frd', freq, magnitude: freq.map(() => 90) } };
    const at = (r: ReturnType<typeof computeProject>, f: number) => {
      const s = r.system!;
      const i = s.sum.freq.findIndex((x) => x >= f);
      return s.ways[0]!.db[i]!;
    };
    const half = computeProject(p);
    p.main.frdBaffle = 'in-box';
    const inBox = computeProject(p);
    expect(at(inBox, 3000)).toBeCloseTo(90, 1);
    expect(Math.abs(at(half, 3000) - 90)).toBeGreaterThan(0.5);
  });
});
