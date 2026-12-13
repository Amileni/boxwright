import { readdirSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { parseCurve, parseDriver, type Driver } from '@boxwright/drivers';
import { isWatertight, portMesh, sampleRoute } from '@boxwright/geometry';
import {
  CHEAP_STOCK,
  STOCK,
  STANDARD_CAPACITORS,
  STANDARD_INDUCTORS,
  STANDARD_RESISTORS,
  abs,
  c,
  eqText,
  ladderResponse,
  parallelImpedance,
} from '@boxwright/engine';
import {
  ELECTRONICS_VOLUME,
  amplifierPower,
  compareAmplifiers,
  wiringOptions,
  compareKits,
  CROSSOVER_KITS,
  crossoverParts,
  speakerImpedance,
  targetImpedance,
  pairScore,
  suggestPartners,
  FORMATS,
  type FilterChoice,
  contextTargets,
  estimateSize,
  formatOf,
  proposeBuilds,
  stepComplete,
  computeProject,
  optimisePort,
  planCutting,
  newProject,
  type FormatId,
} from './index.ts';

function bank(): Driver[] {
  const root = new URL('../../../data/drivers/', import.meta.url);
  return readdirSync(root).flatMap((brand) =>
    readdirSync(new URL(`${brand}/`, root)).flatMap((file) => {
      const r = parseDriver(JSON.parse(readFileSync(new URL(`${brand}/${file}`, root), 'utf8')));
      return r.ok && !r.driver.brand.startsWith('Example') ? [r.driver] : [];
    }),
  );
}

const BANK = bank();
const byModel = (m: string) => BANK.find((d) => d.model === m)!;
const targetsFor = (format: FormatId) =>
  contextTargets({ environment: 'indoor', roomSize: 'small', listening: 'quiet', format });

describe('formats', () => {
  it('set the volume limit and the bass target', () => {
    expect(targetsFor('portable').maxVolume).toBe(0.006);
    expect(targetsFor('portable').priority).toBe('compact');
    expect(targetsFor('subwoofer').fLow).toBe(30);
    expect(targetsFor('any').maxVolume).toBeUndefined();
  });

  it('the context step needs a format', () => {
    const p = newProject('p');
    p.context = { environment: 'indoor', roomSize: 'small', listening: 'quiet' };
    expect(stepComplete('context', p, computeProject(p))).toBe(false);
    p.context.format = 'bookshelf';
    expect(stepComplete('context', p, computeProject(p))).toBe(true);
  });
});

describe('size estimate before choosing', () => {
  it('a 3″ driver fits a portable box, a 12″ does not', () => {
    const portable = formatOf('portable')!;
    const small = estimateSize(byModel('PC83-8'), portable, targetsFor('portable'));
    const big = estimateSize(byModel('12PR320 (8 Ω)'), portable, targetsFor('portable'));
    expect(small.fit).toBe('fits');
    expect(small.volume![0]).toBeLessThan(0.006);
    expect(big.fit).toBe('larger');
    expect(big.external!.height).toBeGreaterThan(0.3);
  });

  it('judges the driver size too, not only the volume', () => {
    const est = estimateSize(byModel('UMII12-22'), formatOf('portable')!, targetsFor('portable'));
    expect(est.fit).toBe('larger');
    const small = estimateSize(byModel('PC83-8'), formatOf('party')!, targetsFor('party'));
    expect(small.fit).toBe('smaller');
  });

  it('is unknown for incomplete data and for radiators', () => {
    const pr = estimateSize(byModel('ND90-PR'), formatOf('portable')!, targetsFor('portable'));
    expect(pr.fit).toBe('unknown');
  });
});

describe('build proposals', () => {
  for (const f of FORMATS.filter((x) => x.id !== 'any')) {
    it(`proposes working builds for ${f.label}`, () => {
      const t0 = performance.now();
      const r = proposeBuilds(BANK, f, targetsFor(f.id));
      const ms = performance.now() - t0;
      const lines = r.proposals.map(
        (p) =>
          `${p.driver.model} ${p.kind}${p.radiator ? ` + ${p.radiatorCount}× ${p.radiator.model}` : ''} ` +
          `${(p.candidate.load.vb * 1000).toFixed(1)} L F3 ${p.candidate.f3?.toFixed(0)} ` +
          `${Math.round(p.box.external.width * 100)}×${Math.round(p.box.external.height * 100)}×${Math.round(p.box.external.depth * 100)} cm`,
      );
      console.log(
        `${f.label} (${ms.toFixed(0)} ms, ${r.considered} drivers)\n  ${lines.join('\n  ')}\n  ${r.diagnosis.join(' ')}`,
      );
      expect(r.proposals.length).toBeGreaterThan(0);
      expect(ms).toBeLessThan(3000);
      for (const p of r.proposals) {
        expect(p.candidate.load.vb).toBeLessThanOrEqual(f.volume![1] + 1e-9);
        expect(p.box.portFit).not.toBe('too-long');
        if (p.displacementRatio !== undefined)
          expect(p.displacementRatio).toBeGreaterThanOrEqual(1.5);
      }
      // At most two builds per driver.
      const counts = new Map<string, number>();
      for (const p of r.proposals) counts.set(p.driver.id, (counts.get(p.driver.id) ?? 0) + 1);
      expect(Math.max(...counts.values())).toBeLessThanOrEqual(2);
    });
  }

  it('a proposal applied to a project gives the same design', () => {
    const f = formatOf('portable')!;
    const best = proposeBuilds(BANK, f, targetsFor('portable')).proposals[0]!;
    const p = newProject('p');
    p.context = {
      environment: 'indoor',
      roomSize: 'small',
      listening: 'quiet',
      format: 'portable',
    };
    p.driver = best.driver;
    p.load = best.load;
    const r = computeProject(p);
    expect(r.selected?.load.vb).toBeCloseTo(best.candidate.load.vb, 9);
    expect(stepComplete('loading', p, r)).toBe(true);
  });
});

describe('cutting plan', () => {
  const mdf = {
    grain: false,
    sheets: [
      [2440, 1220],
      [2500, 1250],
      [2800, 2070],
      [1220, 610],
      [1200, 600],
    ] as [number, number][],
  };

  function smallProject() {
    const p = newProject('p');
    p.context = {
      environment: 'indoor',
      roomSize: 'small',
      listening: 'quiet',
      format: 'portable',
    };
    p.driver = byModel('RS100-8');
    p.load = { kind: 'sealed', radiatorFace: 'rear' };
    p.enclosure = { ...p.enclosure, materialId: 'mdf', thickness: 0.012 };
    return p;
  }

  it('uses a small retail sheet for a small speaker', () => {
    const r = computeProject(smallProject());
    const cut = planCutting(r.panels!, { method: 'saw', speakers: 2, sheets: [] }, mdf);
    expect(cut.plan.unplaced).toEqual([]);
    expect(cut.sheets[0]!.length * cut.sheets[0]!.width).toBeLessThan(0.8);
    expect(cut.plan.waste).toBeLessThan(0.75);
  });

  it('counts how many speakers a given stock allows', () => {
    const r = computeProject(smallProject());
    const cut = planCutting(
      r.panels!,
      { method: 'table', speakers: 2, sheets: [{ length: 1.22, width: 0.61, quantity: 1 }] },
      mdf,
    );
    expect(cut.maxSpeakers).toBeGreaterThanOrEqual(2);
    expect(cut.parts.reduce((s, p) => s + p.quantity, 0)).toBe(12);
  });

  it('keeps the grain with plywood', () => {
    const r = computeProject(smallProject());
    const cut = planCutting(
      r.panels!,
      { method: 'saw', speakers: 1, sheets: [] },
      { ...mdf, grain: true },
    );
    expect(cut.parts.every((p) => !p.canRotate)).toBe(true);
  });
});

describe('printed ports and optimisation', () => {
  function bookshelf(style: 'tube' | 'printed') {
    const p = newProject('p');
    p.context = {
      environment: 'indoor',
      roomSize: 'small',
      listening: 'quiet',
      format: 'bookshelf',
    };
    p.driver = byModel('RS150-8');
    p.load = { kind: 'vented', radiatorFace: 'rear', portStyle: style };
    p.enclosure = { ...p.enclosure, materialId: 'mdf', thickness: 0.018 };
    return p;
  }

  it('routes a printed port inside the box and sizes the baffle hole for it', () => {
    const r = computeProject(bookshelf('printed'));
    expect(r.portRoutes?.length).toBeGreaterThan(0);
    expect(r.portRoutes!.every((x) => x.fits)).toBe(true);
    const port = r.selected!.load.kind === 'vented' ? r.selected!.load.port : undefined;
    expect(port?.flare).toBeGreaterThan(0);
    const hole = r.panels!.flatMap((p) => p.holes).find((h) => h.kind === 'port')!;
    expect(hole.diameter).toBeCloseTo(r.portRoutes![0]!.baffleHole, 9);
    const mesh = portMesh(r.portRoutes![0]!, r.portGeometry!);
    expect(isWatertight(mesh)).toBe(true);
  });

  it('optimises for the deepest flat response that can be built', () => {
    const p = bookshelf('printed');
    const auto = computeProject(p);
    const opt = optimisePort(p);
    expect(opt.ok).toBe(true);
    if (!opt.ok) return;
    expect(opt.best.peak).toBeLessThanOrEqual(0.5);
    expect(opt.best.vb).toBeLessThanOrEqual(0.02 + 1e-12);
    const applied = computeProject({ ...p, load: opt.best.load });
    expect(applied.box?.portFit).not.toBe('too-long');
    expect(applied.selected!.f3!).toBeLessThanOrEqual(auto.selected!.f3! * 1.02);
  });
});

describe('filters', () => {
  function speaker(model: string, filters: FilterChoice) {
    const p = newProject('p');
    p.context = {
      environment: 'indoor',
      roomSize: 'small',
      listening: 'quiet',
      format: 'bookshelf',
    };
    p.driver = byModel(model);
    p.load = { kind: 'vented', radiatorFace: 'rear' };
    p.enclosure = { ...p.enclosure, materialId: 'mdf', thickness: 0.018 };
    p.filters = filters;
    return p;
  }

  it('fits a digital EQ with the asked number of bands, flatter than before', () => {
    for (const bands of [1, 3, 6]) {
      const r = computeProject(
        speaker('RS150-8', { mode: 'digital', electronics: 'outside', bands }),
      );
      const f = r.filters!;
      expect(f.digital!.bands.length).toBeLessThanOrEqual(bands);
      expect(f.digital!.highPass?.type).toBe('highPass');
      expect(f.errorAfter).toBeLessThan(f.errorBefore);
      expect(f.digital!.preamp).toBeLessThanOrEqual(0);
      expect(f.digital!.coefficients).toHaveLength(f.digital!.bands.length + 1);
      // DSP-ready values.
      for (const b of f.digital!.bands) {
        expect(Number.isInteger(b.freq)).toBe(true);
        expect(b.gain).toBeLessThanOrEqual(6);
      }
    }
  });

  it('designs a passive baffle step network from standard parts only', () => {
    const r = computeProject(
      speaker('PC83-4', { mode: 'passive', electronics: 'outside', placement: 'free' }),
    );
    const f = r.filters!;
    const bsc = f.passive!.network.bsc!;
    expect(STANDARD_INDUCTORS).toContain(bsc.l);
    expect(STANDARD_RESISTORS).toContain(bsc.r);
    expect(STANDARD_CAPACITORS).toContain(f.passive!.network.zobel!.c);
    expect(f.errorAfter).toBeLessThan(f.errorBefore);
    expect(f.passive!.loss).toBeGreaterThan(1);
    expect(f.impedance!.every((z) => z > 0)).toBe(true);
  });

  it('keeps the net volume when the electronics go inside', () => {
    const out = computeProject(speaker('RS150-8', { mode: 'digital', electronics: 'outside' }));
    const inside = computeProject(speaker('RS150-8', { mode: 'digital', electronics: 'inside' }));
    expect(inside.box!.netVolume).toBeCloseTo(out.box!.netVolume, 6);
    expect(inside.box!.grossVolume - out.box!.grossVolume).toBeCloseTo(
      ELECTRONICS_VOLUME.digital,
      6,
    );
  });

  it('exports the filters as Equalizer APO text', () => {
    const r = computeProject(speaker('RS150-8', { mode: 'digital', electronics: 'outside' }));
    const d = r.filters!.digital!;
    const text = eqText([d.highPass!, ...d.bands], d.preamp);
    expect(text).toMatch(/^Preamp: -?\d+\.\d dB\nFilter 1: ON HPQ Fc \d+ Hz Q 0\.71\n/);
  });
});

describe('multi-way', () => {
  function twoWay() {
    const p = newProject('p');
    p.context = {
      environment: 'indoor',
      roomSize: 'small',
      listening: 'quiet',
      format: 'bookshelf',
    };
    p.driver = byModel('RS150-8');
    p.load = { kind: 'vented', radiatorFace: 'rear' };
    p.enclosure = { ...p.enclosure, materialId: 'mdf', thickness: 0.018 };
    p.ways = [{ role: 'tweeter', driver: byModel('SB26STAC-C000-4') }];
    p.crossover = { mode: 'active', points: [] };
    return p;
  }

  it('fits DSP EQ per output only where it brings the sum closer to the expected curve', () => {
    const deviation = (eqBands: number) => {
      const p = twoWay();
      p.crossover = { mode: 'active', points: [], eqBands };
      const s = computeProject(p).system!;
      const d = s.sum.freq.flatMap((f, i) =>
        f >= 150 && f <= 15000 ? [(s.sum.db[i]! - s.target[i]!) ** 2] : [],
      );
      return { rms: Math.sqrt(d.reduce((a, b) => a + b, 0) / d.length), s };
    };
    const none = deviation(0);
    const five = deviation(5);
    expect(none.s.ways.every((w) => !w.eq)).toBe(true);
    expect(five.rms).toBeLessThanOrEqual(none.rms + 1e-9);
    for (const w of five.s.ways) expect((w.eq ?? []).length).toBeLessThanOrEqual(5);
  });

  it('stacks the tweeter above the woofer and cuts both holes', () => {
    const one = computeProject({ ...twoWay(), ways: [] });
    const two = computeProject(twoWay());
    const front = two.panels!.find((x) => x.id === 'front')!;
    expect(front.holes.filter((h) => h.kind === 'driver')).toHaveLength(2);
    expect(two.layout!.fronts[0]!.y).toBeLessThan(two.layout!.driver.y);
    expect(two.box!.netVolume).toBeCloseTo(one.box!.netVolume, 6);
    expect(stepComplete('filters', twoWay(), two)).toBe(true);
  });

  it('sums the ways through an LR4 crossover into a flat response', () => {
    const r = computeProject(twoWay());
    const s = r.system!;
    expect(s.ways.map((w) => w.id)).toEqual(['main', 'tweeter']);
    expect(s.points[0]!.freq).toBeGreaterThanOrEqual(1500);
    expect(s.points[0]!.freq).toBeLessThanOrEqual(3000);
    // The tweeter is louder: the automatic gain brings it down.
    expect(s.ways[1]!.gain).toBeLessThan(0);
    const band = s.sum.freq.flatMap((f, i) => (f > 300 && f < 10000 ? [s.sum.db[i]!] : []));
    expect(Math.max(...band) - Math.min(...band)).toBeLessThan(8);
  });

  it('joins an imported FRD to the box simulation', () => {
    const text = readFileSync(
      new URL('../../../data/examples/synthetic-w165.frd', import.meta.url),
      'utf8',
    );
    const curve = parseCurve(text);
    if (!curve.ok) throw new Error('bad curve');
    const p = twoWay();
    p.main = { frd: { name: 'w165.frd', ...curve.curve } };
    const r = computeProject(p);
    expect(r.system!.ways[0]!.source).toBe('model+frd');
    expect(r.system!.ways[0]!.splice).toBe(300);
  });
});

describe('passive crossover', () => {
  function passive(order: number) {
    const p = newProject('p');
    p.context = {
      environment: 'indoor',
      roomSize: 'small',
      listening: 'quiet',
      format: 'bookshelf',
    };
    p.driver = byModel('RS150-8');
    p.load = { kind: 'vented', radiatorFace: 'rear' };
    p.enclosure = { ...p.enclosure, materialId: 'mdf', thickness: 0.018 };
    p.ways = [{ role: 'tweeter', driver: byModel('SB26STAC-C000-4') }];
    p.crossover = { mode: 'passive', points: [{ order }] };
    return p;
  }

  it('builds a 12 dB/oct network from stock parts with a flat sum', () => {
    const s = computeProject(passive(2)).system!;
    const parts = crossoverParts(s);
    expect(new Set(parts.map((p) => p.ref)).size).toBe(parts.length);
    for (const p of parts) expect(STOCK[p.part.kind]).toContain(p.part.value);
    // Woofer: low-pass coil and capacitor (+ Zobel); tweeter: series capacitor first.
    expect(s.ways[1]!.network!.elements[0]!.parts[0]!.kind).toBe('C');
    const band = s.sum.freq.flatMap((f, i) => (f > 300 && f < 12000 ? [s.sum.db[i]!] : []));
    expect(Math.max(...band) - Math.min(...band)).toBeLessThan(6);
    expect(s.minImpedance!.value).toBeGreaterThan(2.5);
    // Close to the expected curve, baffle step share and box roll-off included.
    const dev = s.sum.db.flatMap((v, i) =>
      s.sum.freq[i]! > 150 && s.sum.freq[i]! < 12000 ? [Math.abs(v - s.target[i]!)] : [],
    );
    expect(Math.max(...dev)).toBeLessThan(4.5);
  });

  it('defaults to 12 dB/oct, as passive builds usually are', () => {
    const p = passive(2);
    p.crossover!.points = [];
    expect(computeProject(p).system!.points[0]!.order).toBe(2);
  });
});

describe('three ways and the midrange chamber', () => {
  function threeWay(style: 'partition' | 'tube') {
    const p = newProject('p');
    p.context = { environment: 'indoor', roomSize: 'large', listening: 'quiet', format: 'floor' };
    p.driver = byModel('RS225-8');
    p.load = { kind: 'vented', radiatorFace: 'rear', portStyle: 'printed' };
    p.enclosure = { ...p.enclosure, materialId: 'mdf', thickness: 0.018 };
    p.ways = [
      { role: 'mid', driver: byModel('ND105-8'), chamberStyle: style, chamber: 0.002 },
      { role: 'tweeter', driver: byModel('SB26STAC-C000-4') },
    ];
    p.crossover = { mode: 'active', points: [] };
    return p;
  }

  it('builds a partition: panels in the cut list, net volume kept, port under the shelf', () => {
    const r = computeProject(threeWay('partition'));
    expect(r.chamber!.fits).toBe(true);
    expect(r.chamber!.volume).toBeGreaterThanOrEqual(0.002 - 1e-6);
    expect(r.panels!.map((x) => x.id)).toContain('shelf');
    expect(r.box!.netVolume).toBeCloseTo(r.selected!.load.vb, 4);
    const route = r.portRoutes![0]!;
    const top = Math.max(...sampleRoute(route).map((s) => s.p[1]));
    expect(top).toBeLessThanOrEqual(r.chamber!.ceiling);
  });

  it('skips the chamber for a closed-back midrange', () => {
    const p = threeWay('partition');
    p.ways![0]!.driver = { ...p.ways![0]!.driver!, back: 'closed' };
    const r = computeProject(p);
    expect(r.chamber).toBeUndefined();
    expect(r.panels!.map((x) => x.id)).not.toContain('shelf');
  });

  it('sizes a pipe instead when asked', () => {
    const r = computeProject(threeWay('tube'));
    expect(r.chamber!.style).toBe('tube');
    expect(r.chamber!.tube!.length).toBeGreaterThan(0.06);
  });
});

describe('speaker impedance', () => {
  function twoWay(woofer: string, tweeter: string, target?: number) {
    const p = newProject('p');
    p.context = { format: 'any', environment: 'indoor', roomSize: 'large', listening: 'quiet' };
    if (target) p.targets.impedance = target;
    p.driver = byModel(woofer);
    p.load = { kind: 'vented', radiatorFace: 'rear' };
    p.enclosure = { ...p.enclosure, materialId: 'mdf', thickness: 0.018 };
    p.ways = [{ role: 'tweeter', driver: byModel(tweeter) }];
    p.crossover = { mode: 'passive', points: [] };
    return { p, r: computeProject(p) };
  }

  it('keeps a 4 Ω build at 4 Ω, and an 8 Ω build at 8 Ω, through the crossover', () => {
    for (const [w, t, rating] of [
      ['PC83-4', 'DC28F-8', 4],
      ['RS150-8', 'SB26STAC-C000-4', 8],
    ] as const) {
      const { p, r } = twoWay(w, t);
      expect(targetImpedance(p)).toBe(rating);
      const z = speakerImpedance(p, r)!;
      expect(z.min).toBeGreaterThan(0.8 * rating - 0.1);
      expect(z.nominal).toBe(rating);
    }
  });

  it('follows the impedance asked for, and says when the woofer cannot reach it', () => {
    const four = twoWay('RS150-8', 'SB26STAC-C000-4', 4);
    expect(speakerImpedance(four.p, four.r)!.min).toBeGreaterThan(3.15);
    const eight = twoWay('PC83-4', 'DC28F-8', 8);
    expect(eight.r.system!.notes.some((n) => n.message.includes('cannot make a 8 Ω speaker'))).toBe(
      true,
    );
    expect(speakerImpedance(eight.p, eight.r)!.nominal).toBe(4);
  });
});

describe('part tolerances and ready-made boards', () => {
  function build(kit?: string) {
    const p = newProject('p');
    p.context = { format: 'any', environment: 'indoor', roomSize: 'large', listening: 'quiet' };
    p.driver = byModel('PC83-4');
    p.load = { kind: 'vented', radiatorFace: 'rear' };
    p.enclosure = { ...p.enclosure, materialId: 'mdf', thickness: 0.018 };
    p.ways = [{ role: 'tweeter', driver: byModel('DC28F-8') }];
    p.crossover = { mode: 'passive', points: [], ...(kit ? { kit } : {}) };
    return p;
  }

  it('gives each part the loosest tolerance that keeps the sum within 0.5 dB', () => {
    const parts = crossoverParts(computeProject(build()).system!);
    expect(parts.length).toBeGreaterThan(0);
    for (const p of parts) expect([0.1, 0.05, 0.02, 0.01]).toContain(p.tolerance);
  });

  it('simulates a ready-made board with its own points, an L-pad on the louder tweeter', () => {
    const s = computeProject(build('dayton-xo2w-3.5k')).system!;
    expect(s.kit?.model).toBe('XO2W-3.5K');
    expect(s.points[0]).toMatchObject({ freq: 3500, family: 'LR', order: 2 });
    expect(s.ways.every((w) => w.network)).toBe(true);
    // Bought whole: only the two L-pad resistors of the tweeter are listed.
    const parts = crossoverParts(s);
    expect(parts.map((p) => [p.way, p.role, p.part.kind])).toEqual([
      [1, 'pad', 'R'],
      [1, 'pad', 'R'],
    ]);
    // The tweeter band then sits near the expected curve, not 4–5 dB above it.
    const f = s.sum.freq;
    const band = f.flatMap((x, i) => (x > 6000 && x < 14000 ? [s.sum.db[i]! - s.target[i]!] : []));
    expect(Math.abs(band.reduce((a, b) => a + b, 0) / band.length)).toBeLessThan(1.5);
  });

  it('ranks the calculated crossover against the boards', () => {
    const c = compareKits(build());
    expect(c.length).toBeGreaterThan(2);
    expect(c.every((x) => !x.kit || x.kit.ways === 2)).toBe(true);
    for (let i = 1; i < c.length; i++) expect(c[i]!.rms).toBeGreaterThanOrEqual(c[i - 1]!.rms);
    expect(c.find((x) => !x.kit)).toBeDefined();
  });
  it('gives every part its type, losses and stress at the target level', () => {
    const p = build();
    const r = computeProject(p);
    const parts = crossoverParts(r.system!, amplifierPower(p, r));
    for (const x of parts) {
      expect(x.special).toBeUndefined();
      expect(x.stress).toBeDefined();
      if (x.part.kind === 'L') expect(x.loss).toBeGreaterThan(0);
      if (x.part.kind === 'C') expect(x.stress!.voltagePeak).toBeGreaterThan(0);
    }
    // A woofer coil carries most of the current; nothing is overloaded at 92 dB.
    const coil = parts.find((x) => x.way === 0 && x.part.kind === 'L')!;
    expect(coil.stress!.currentRms).toBeGreaterThan(0.1);
    expect(parts.some((x) => x.overload)).toBe(false);
  });

  it('simulates every passive network through its netlist, as the ladder did', () => {
    // CUSTOM_CROSSOVER.md, phase 1: same response and impedance within 0.01 dB.
    const ids = [undefined, ...CROSSOVER_KITS.filter((k) => k.ways === 2).map((k) => k.id)];
    for (const kit of ids) {
      const s = computeProject(build(kit)).system!;
      const zins = s.ways.map((w) => {
        expect(w.netlist).toBeDefined();
        const load = w.impedance.map((m, i) => {
          const a = (w.impedancePhase[i]! * Math.PI) / 180;
          return c(m * Math.cos(a), m * Math.sin(a));
        });
        const r = ladderResponse(w.network!, s.sum.freq, load);
        r.h.forEach((h, i) => {
          const d = 20 * Math.log10(abs(h) / abs(w.transfer![i]!));
          expect(Math.abs(d)).toBeLessThan(0.01);
        });
        return r.zin;
      });
      parallelImpedance(zins).forEach((z, i) => {
        expect(Math.abs(20 * Math.log10(abs(z) / s.totalImpedance![i]!))).toBeLessThan(0.01);
      });
    }
  });
});

describe('amplifier power', () => {
  function build(mode: 'active' | 'passive') {
    const p = newProject('p');
    p.context = { format: 'any', environment: 'indoor', roomSize: 'large', listening: 'quiet' };
    p.driver = byModel('PC83-4');
    p.load = { kind: 'vented', radiatorFace: 'rear' };
    p.enclosure = { ...p.enclosure, materialId: 'mdf', thickness: 0.018 };
    p.ways = [{ role: 'tweeter', driver: byModel('DC28F-8') }];
    p.crossover = { mode, points: [] };
    return p;
  }

  it('gives one channel per way in active, one per speaker in passive', () => {
    const active = amplifierPower(build('active'), computeProject(build('active')))!;
    const passive = amplifierPower(build('passive'), computeProject(build('passive')))!;
    expect(active.channels.map((c) => c.label)).toEqual(['Woofer', 'Tweeter']);
    expect(active.channels.map((c) => c.impedance)).toEqual([4, 8]);
    expect(passive.channels).toHaveLength(1);
    // The passive network loses level: the speaker is less sensitive.
    expect(passive.sensitivity).toBeLessThan(active.sensitivity);
    for (const c of [...active.channels, ...passive.channels]) {
      expect(c.peak).toBeCloseTo(c.average * 10, 6);
      expect(c.recommended).toBeGreaterThan(0);
      if (c.driverRms) expect(c.recommended).toBeLessThanOrEqual(2 * c.driverRms + 10);
    }
  });

  it('scales with the level asked: +10 dB is ten times the power', () => {
    const p = build('passive');
    const base = amplifierPower(p, computeProject(p))!.channels[0]!.average;
    p.targets = { ...p.targets, spl: amplifierPower(p, computeProject(p))!.spl + 10 };
    expect(amplifierPower(p, computeProject(p))!.channels[0]!.average).toBeCloseTo(base * 10, 3);
  });

  it('compares the filtering options of the same speaker', () => {
    const opts = compareAmplifiers(build('passive'));
    expect(opts.map((o) => o.label)).toEqual([
      'Fully active (DSP)',
      'Passive crossover',
      'DSP in front of the passive crossover',
    ]);
    expect(opts[0]!.channels).toBe(4);
    expect(opts[1]!.channels).toBe(2);
    expect(opts[2]!.channels).toBe(2);
  });
});

describe('amplification layouts', () => {
  function build(crossover: Record<string, unknown>, mid?: string) {
    const p = newProject('p');
    p.context = { format: 'any', environment: 'indoor', roomSize: 'large', listening: 'quiet' };
    p.driver = byModel(mid ? 'RS180-8' : 'PC83-4');
    p.load = { kind: 'vented', radiatorFace: 'rear' };
    p.enclosure = { ...p.enclosure, materialId: 'mdf', thickness: 0.018 };
    p.ways = [
      ...(mid ? [{ role: 'mid' as const, driver: byModel(mid) }] : []),
      { role: 'tweeter' as const, driver: byModel('DC28F-8') },
    ];
    p.crossover = { mode: 'passive', points: [], ...crossover };
    return p;
  }
  const rms = (p: ReturnType<typeof build>) => {
    const s = computeProject(p).system!;
    const d = s.sum.freq.flatMap((f, i) =>
      f >= 150 && f <= 15000 ? [(s.sum.db[i]! - s.target[i]!) ** 2] : [],
    );
    return { s, rms: Math.sqrt(d.reduce((a, b) => a + b, 0) / d.length) };
  };

  it('puts a DSP in front of the passive crossover: one channel, EQ on the input, no lost sensitivity', () => {
    const plain = rms(build({}));
    const dsp = rms(build({ dspEq: 5 }));
    expect(plain.s.layout).toBe('passive');
    expect(dsp.s.layout).toBe('dsp-passive');
    expect(dsp.s.channels).toHaveLength(1);
    expect(dsp.s.channels[0]!.dsp?.eq.length).toBeGreaterThan(0);
    expect(dsp.rms).toBeLessThan(plain.rms);
    // The baffle step is the DSP's job: no cell on the woofer, a more sensitive speaker.
    expect(dsp.s.ways[0]!.network!.elements.some((e) => e.role === 'baffle')).toBe(false);
    expect(dsp.s.level).toBeGreaterThan(plain.s.level);
  });

  it('bi-amps a three-way: woofer on the DSP, midrange and tweeter passive', () => {
    const { s } = rms(build({ biamp: true }, 'PC83-8'));
    expect(s.layout).toBe('biamp');
    expect(s.channels.map((c) => [c.ways, c.passive])).toEqual([
      [[0], false],
      [[1, 2], true],
    ]);
    expect(s.ways[0]!.network).toBeUndefined();
    expect(s.ways[1]!.dsp?.highPass).toBeDefined();
    // The midrange network only does the low-pass: no series capacitor first.
    const first = s.ways[1]!.network!.elements.find((e) => e.role === 'filter')!;
    expect(first.parts[0]!.kind).toBe('L');
    const amp = amplifierPower(
      build({ biamp: true }, 'PC83-8'),
      computeProject(build({ biamp: true }, 'PC83-8')),
    )!;
    expect(amp.channels).toHaveLength(2);
  });

  it('judges the other layouts on the project', () => {
    const p = build({});
    const o = Object.fromEntries(wiringOptions(p, computeProject(p)).map((x) => [x.id, x]));
    expect(o.direct!.verdict).toBe('not possible');
    expect(o.biamp!.verdict).toBe('not applicable');
    expect(o['mono-bass']!.verdict).toBe('not possible');
    expect(o['dsp-passive']!.dspOutputs).toBe(2);
    expect(o.active!.dspOutputs).toBe(4);
    expect(o.passive!.current).toBe(true);
  });
});

describe('one-way filters', () => {
  function oneWay(mode: 'digital' | 'passive', withFrd: boolean) {
    const p = newProject('p');
    p.context = { format: 'any', environment: 'indoor', roomSize: 'large', listening: 'quiet' };
    const w165 = parseDriver(
      JSON.parse(
        readFileSync(
          new URL('../../../data/drivers/example/synthetic-w165.json', import.meta.url),
          'utf8',
        ),
      ),
    );
    if (!w165.ok) throw new Error('bad driver');
    p.driver = w165.driver;
    p.load = { kind: 'sealed', radiatorFace: 'rear' };
    p.enclosure = { ...p.enclosure, materialId: 'mdf', thickness: 0.018 };
    p.filters = { mode, electronics: 'outside', placement: 'free' };
    if (withFrd) {
      const c = parseCurve(
        readFileSync(new URL('../../../data/examples/synthetic-w165.frd', import.meta.url), 'utf8'),
      );
      if (!c.ok) throw new Error('bad curve');
      p.main = { frd: { name: 'w165.frd', ...c.curve } };
    }
    return computeProject(p).filters!;
  }

  it('fits the whole band on the measured response', () => {
    const f = oneWay('digital', true);
    expect(f.band[1]).toBeGreaterThan(10000);
    expect(f.errorAfter).toBeLessThan(f.errorBefore);
    expect(f.notes.some((n) => n.message.includes('driver model'))).toBe(false);
  });

  it('stops at the piston limit on the model alone, and says why', () => {
    const f = oneWay('digital', false);
    expect(f.band[1]).toBeLessThan(5000);
    expect(f.notes.some((n) => n.message.includes('driver model'))).toBe(true);
  });
});

describe('passive crossover goals', () => {
  // The user's PC83-4 + DC28F-8 build, passive with default points.
  function build(goal: 'precision' | 'cost') {
    const p = newProject('p');
    p.context = { format: 'any', environment: 'indoor', roomSize: 'large', listening: 'quiet' };
    p.driver = byModel('PC83-4');
    p.load = {
      kind: 'vented',
      vb: 0.0057,
      fb: 51.9,
      radiatorFace: 'rear',
      portStyle: 'printed',
      portDiameter: 0.03,
      portCount: 1,
    };
    p.enclosure = { ...p.enclosure, materialId: 'mdf', thickness: 0.018 };
    p.ways = [{ role: 'tweeter', driver: byModel('DC28F-8') }];
    p.crossover = { mode: 'passive', points: [], goal };
    const s = computeProject(p).system!;
    const parts = crossoverParts(s);
    const dev = s.sum.db.flatMap((v, i) =>
      s.sum.freq[i]! > 150 && s.sum.freq[i]! < 15000 ? [v - s.target[i]!] : [],
    );
    const rms = Math.sqrt(dev.reduce((a, b) => a + b * b, 0) / dev.length);
    return { s, parts, price: parts.reduce((a, b) => a + b.price, 0), rms };
  }

  it('costs less in the cost goal, for a small loss of accuracy at most', () => {
    const precise = build('precision');
    const cheap = build('cost');
    expect(cheap.price).toBeLessThan(precise.price);
    expect(cheap.parts.length).toBeLessThanOrEqual(precise.parts.length);
    expect(cheap.rms).toBeLessThan(precise.rms + 0.5);
    // Cheap values only, iron cores from 1 mH.
    for (const p of cheap.parts) {
      expect(CHEAP_STOCK[p.part.kind]).toContain(p.part.value);
      if (p.part.kind === 'L' && p.part.value >= 1e-3) expect(p.part.core).toBe('iron');
    }
  });

  it('never keeps a large coil doing the work of a resistor', () => {
    const { parts } = build('precision');
    for (const p of parts)
      if (p.part.kind === 'L') expect(p.part.value).toBeLessThanOrEqual(4.7e-3);
  });
});

describe('port position', () => {
  function vented(face?: 'front' | 'rear' | 'bottom' | 'left' | 'right') {
    const p = newProject('p');
    p.context = {
      environment: 'indoor',
      roomSize: 'small',
      listening: 'quiet',
      format: 'bookshelf',
    };
    p.driver = byModel('RS150-8');
    p.load = { kind: 'vented', radiatorFace: 'rear', ...(face ? { portFace: face } : {}) };
    p.enclosure = { ...p.enclosure, materialId: 'mdf', thickness: 0.018 };
    return p;
  }

  it('picks the face with the fewest bends, the back first among equals', () => {
    const auto = computeProject(vented());
    const bends = (face: 'front' | 'rear' | 'bottom' | 'left' | 'right') => {
      const r = computeProject(vented(face)).portRoutes!;
      return r.every((x) => x.fits) ? Math.max(...r.map((x) => x.bends)) : 99;
    };
    const best = Math.min(...(['rear', 'bottom', 'left', 'right', 'front'] as const).map(bends));
    expect(Math.max(...auto.portRoutes!.map((x) => x.bends))).toBe(best);
    expect(auto.portRoutes!.every((x) => x.fits)).toBe(true);
  });

  it('keeps a forced face and cuts the hole in that panel', () => {
    for (const face of ['front', 'left', 'bottom'] as const) {
      const r = computeProject(vented(face));
      expect(r.layout!.portFace).toBe(face);
      const panel = r.panels!.find((x) => x.holes.some((h) => h.kind === 'port'))!;
      expect(panel.id).toBe(face);
      if (face === 'bottom') expect(r.box!.feetHeight).toBeGreaterThan(0);
    }
  });

  it('keeps a front port clear of the driver', () => {
    const r = computeProject(vented('front'));
    const d = r.layout!.driver;
    const outer = byModel('RS150-8').mechanical.outerDiameter!.value;
    for (const p of r.layout!.ports) {
      expect(Math.hypot(p.u - d.x, p.v - d.y)).toBeGreaterThan(outer / 2);
    }
  });
});

describe('driver pairing', () => {
  it('rates a 6.5″ woofer and a dome tweeter as a good pair, a 12″ woofer as a poor one', () => {
    const good = pairScore(byModel('RS150-8'), byModel('SB26STAC-C000-4'), 'tweeter');
    expect(good.grade).toMatch(/excellent|good/);
    expect(good.freq).toBeGreaterThan(good.window[0]);
    expect(good.freq).toBeLessThan(good.window[1]);
    const bad = pairScore(byModel('UMII12-22'), byModel('ND25FA-4'), 'tweeter');
    expect(bad.grade).toBe('poor');
    expect(bad.checks[0]!.ok).toBe(false);
  });

  it('proposes partners in both directions, best first', () => {
    const tweeters = suggestPartners('tweeter', { main: byModel('RS180-8') }, BANK, 3);
    expect(tweeters.length).toBeGreaterThan(0);
    expect(tweeters.every((t) => t.driver.kind === 'tweeter')).toBe(true);
    const scores = tweeters.map((t) => t.score.score);
    expect([...scores].sort((a, b) => b - a)).toEqual(scores);
    const woofers = suggestPartners('main', { tweeter: byModel('DC28F-8') }, BANK, 5);
    expect(woofers.every((w) => w.driver.kind !== 'tweeter')).toBe(true);
    expect(woofers[0]!.score.score).toBeGreaterThanOrEqual(woofers.at(-1)!.score.score);
  });

  it('puts the default crossover inside the pair window', () => {
    const p = newProject('p');
    p.driver = byModel('RS180-8');
    p.load = { kind: 'sealed', radiatorFace: 'rear' };
    p.ways = [{ role: 'tweeter', driver: byModel('DC28F-8') }];
    p.crossover = { mode: 'active', points: [] };
    const r = computeProject(p);
    const pair = pairScore(byModel('RS180-8'), byModel('DC28F-8'), 'tweeter');
    expect(r.system!.points[0]!.freq).toBe(pair.freq);
  });
});
