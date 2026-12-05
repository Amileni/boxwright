import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  checkDriver,
  completeness,
  deriveMissing,
  entriesFromPaths,
  estimateMechanical,
  fetchBoxdexDriver,
  fromBoxdex,
  importCsv,
  parseCsvRows,
  parseCurve,
  parseDriver,
  search,
  type Driver,
} from './index.ts';

const example = (name: string) =>
  readFileSync(new URL(`../../../data/examples/${name}`, import.meta.url), 'utf8');

function nativeExample(): Driver {
  const r = parseDriver(JSON.parse(example('synthetic-w165.driver.json')));
  if (!r.ok) throw new Error(r.errors.join('\n'));
  return r.driver;
}

describe('native format', () => {
  it('accepts the reference example', () => {
    const d = nativeExample();
    expect(d.id).toBe('example/synthetic-w165');
    expect(d.ts.vas?.value).toBeCloseTo(0.02718, 6);
  });

  it('rejects non-SI units and unknown sources', () => {
    const json = JSON.parse(example('synthetic-w165.driver.json'));
    json.ts.vas.unit = 'L';
    json.ts.fs.source = 'nowhere';
    const r = parseDriver(json);
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.errors.join()).toMatch(/vas must be in "m\^3"/);
      expect(r.errors.join()).toMatch(/unknown source "nowhere"/);
    }
  });

  it('finds the example self-consistent', () => {
    expect(checkDriver(nativeExample()).filter((i) => i.level === 'warning')).toEqual([]);
  });
});

describe('derivation', () => {
  const base: Driver = {
    schemaVersion: 1,
    id: 'x/y',
    brand: 'X',
    model: 'Y',
    kind: 'woofer',
    license: 'LicenseRef-Local',
    sources: { s: { type: 'user', label: 'test' } },
    ts: {
      fs: { value: 40.56, unit: 'Hz', source: 's', status: 'published' },
      qes: { value: 0.52, unit: '', source: 's', status: 'published' },
      qms: { value: 3.964, unit: '', source: 's', status: 'published' },
      vas: { value: 0.02718, unit: 'm^3', source: 's', status: 'published' },
      re: { value: 5.6, unit: 'ohm', source: 's', status: 'published' },
      sd: { value: 0.0132, unit: 'm^2', source: 's', status: 'published' },
    },
    electrical: {},
    mechanical: {},
  };

  it('fills exact relations and marks them derived', () => {
    const d = deriveMissing(base);
    expect(d.ts.qts?.value).toBeCloseTo(0.4597, 3);
    expect(d.ts.qts?.status).toBe('derived');
    expect(d.ts.cms?.value).toBeCloseTo(1.1e-3, 5);
    expect(d.ts.mms?.value).toBeCloseTo(0.014, 4);
    expect(d.ts.bl?.value).toBeCloseTo(6.2, 1);
    expect(d.ts.xmax).toBeUndefined(); // cannot be derived: never invented
  });

  it('does not overwrite published values', () => {
    const d = deriveMissing(base);
    expect(d.ts.fs).toBe(base.ts.fs);
  });

  it('reports what the simulation still needs', () => {
    const { qes: _q, ...ts } = base.ts;
    const c = completeness({ ...base, ts });
    expect(c.missingForSimulation).toEqual(['qes']);
    expect(c.missingOptional).toContain('xmax');
  });
});

describe('CSV import', () => {
  it('parses quotes and semicolons', () => {
    expect(parseCsvRows('a;b\n"x;1";"say ""hi"""\n')).toEqual([
      ['a', 'b'],
      ['x;1', 'say "hi"'],
    ]);
  });

  it('imports the example file, flags missing and inconsistent data', () => {
    const r = importCsv(example('drivers-simple.csv'), 'drivers-simple.csv');
    expect(r.errors).toEqual([]);
    expect(r.drivers).toHaveLength(3);
    const [ok, missing, inconsistent] = r.drivers as [Driver, Driver, Driver];
    expect(ok.ts.vas?.value).toBeCloseTo(0.02718, 6);
    expect(ok.mechanical.cutoutDiameter?.value).toBeCloseTo(0.146, 6);
    expect(missing.ts.qes).toBeUndefined();
    expect(missing.ts.le).toBeUndefined();
    expect(checkDriver(inconsistent).some((i) => i.message.includes('1/Qts'))).toBe(true);
    expect(checkDriver(ok).filter((i) => i.level === 'warning')).toEqual([]);
  });
});

describe('FRD / ZMA', () => {
  it('parses the example curves', () => {
    const frd = parseCurve(example('synthetic-w165.frd'));
    const zma = parseCurve(example('synthetic-w165.zma'));
    expect(frd.ok && zma.ok).toBe(true);
    if (frd.ok && zma.ok) {
      expect(frd.curve.freq).toHaveLength(241);
      expect(frd.curve.phase).toHaveLength(241);
      expect(zma.curve.magnitude[0]).toBeGreaterThan(5);
    }
  });

  it('accepts comma separators and no phase', () => {
    const r = parseCurve('Freq,dB\n20,80\n40,85\n');
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.curve.phase).toBeUndefined();
  });

  it('rejects decreasing frequencies', () => {
    expect(parseCurve('20 80\n10 85\n').ok).toBe(false);
  });
});

describe('Boxdex', () => {
  it('maps the example to SI and derives nothing it cannot', () => {
    const d = fromBoxdex(JSON.parse(example('boxdex-audax-180040a-16.json')), {
      path: 'data/drivers/cone/audax/audax-180040a-16.json',
      commit: 'abc',
    });
    expect(d.id).toBe('boxdex/audax-180040a-16');
    expect(d.ts.vas?.value).toBeCloseTo(0.2396, 6);
    expect(d.ts.sd?.value).toBeCloseTo(0.0572, 6);
    expect(d.mechanical.nominalSize?.value).toBeCloseTo(0.3048, 6);
    expect(completeness(d).missingForSimulation).toEqual([]);
    expect(checkDriver(d).filter((i) => i.level === 'warning')).toEqual([]);
  });

  it('estimates mechanical data from the nominal size, flagged as estimated', () => {
    const d = estimateMechanical(
      fromBoxdex(JSON.parse(example('boxdex-audax-180040a-16.json')), {
        path: 'a/b.json',
        commit: 'c',
      }),
    );
    expect(d.mechanical.cutoutDiameter?.status).toBe('estimated');
    expect(d.mechanical.cutoutDiameter!.value).toBeGreaterThan(0.25);
    expect(checkDriver(d).some((i) => i.level === 'info')).toBe(true);
  });

  it('builds index entries from file names', () => {
    const e = entriesFromPaths([
      'data/drivers/cone/rockford_fosgate/rockford_fosgate-pwr-415-4.json',
      'data/drivers/cone/audax/audax-180040a-16.json',
      'data/drivers/horns/x/y.json',
    ]);
    expect(e).toEqual([
      {
        id: 'boxdex/rockford_fosgate-pwr-415-4',
        path: 'data/drivers/cone/rockford_fosgate/rockford_fosgate-pwr-415-4.json',
        brand: 'Rockford Fosgate',
        model: 'PWR-415',
        impedance: 4,
      },
      {
        id: 'boxdex/audax-180040a-16',
        path: 'data/drivers/cone/audax/audax-180040a-16.json',
        brand: 'Audax',
        model: '180040A',
        impedance: 16,
      },
    ]);
  });

  it('fetches a driver from the pinned commit', async () => {
    const urls: string[] = [];
    const d = await fetchBoxdexDriver(
      { path: 'data/drivers/cone/audax/audax-180040a-16.json' },
      async (url) => {
        urls.push(url);
        return {
          ok: true,
          status: 200,
          json: async () => JSON.parse(example('boxdex-audax-180040a-16.json')),
        };
      },
    );
    expect(urls[0]).toMatch(
      /^https:\/\/raw\.githubusercontent\.com\/blamas\/boxdex\/[0-9a-f]{40}\//,
    );
    expect(d.brand).toBe('Audax');
  });
});

describe('search', () => {
  const items = [
    { brand: 'SB Acoustics', model: 'SB17NRX2C35-8' },
    { brand: 'Dayton', model: 'RS180-8' },
    { brand: 'Dayton', model: 'RS225-8' },
  ];
  it('ignores spacing and punctuation', () => {
    expect(search(items, 'sb17 nrx')[0]?.model).toBe('SB17NRX2C35-8');
    expect(search(items, 'dayton rs 180').map((i) => i.model)).toEqual(['RS180-8']);
    expect(search(items, 'zzz')).toEqual([]);
  });
});
