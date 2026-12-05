import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { fromBoxdex, parseCurve, parseDriver, type Driver } from '@boxwright/drivers';
import {
  cutoff,
  designPassiveRadiator,
  designSealed,
  designVented,
  logspace,
  maxSpl,
  passbandLevel,
  portLengthFor,
  recommend,
  simulate,
  toSimDriver,
  valueAt,
  ventedTuning,
  type Response,
  coilImpedance,
} from './index.ts';

const example = (name: string) =>
  readFileSync(new URL(`../../../data/examples/${name}`, import.meta.url), 'utf8');

function w165(): Driver {
  const r = parseDriver(JSON.parse(example('synthetic-w165.driver.json')));
  if (!r.ok) throw new Error(r.errors.join());
  return r.driver;
}

/** Frequency of the lowest impedance between two frequencies. */
function impedanceMin(r: Response, f1: number, f2: number): number {
  let best = Infinity;
  let at = 0;
  r.freq.forEach((f, i) => {
    if (f >= f1 && f <= f2 && r.impedance[i]! < best) {
      best = r.impedance[i]!;
      at = f;
    }
  });
  return at;
}

function impedancePeak(r: Response, f1: number, f2: number): number {
  let best = -Infinity;
  let at = 0;
  r.freq.forEach((f, i) => {
    if (f >= f1 && f <= f2 && r.impedance[i]! > best) {
      best = r.impedance[i]!;
      at = f;
    }
  });
  return at;
}

describe('validation 1: reproduces the synthetic FRD / ZMA (infinite baffle)', () => {
  // The fixtures were generated with the classic pure-inductor coil.
  const d = { ...toSimDriver(w165()), pureInductance: true };
  const frd = parseCurve(example('synthetic-w165.frd'));
  const zma = parseCurve(example('synthetic-w165.zma'));
  if (!frd.ok || !zma.ok) throw new Error('fixtures');
  const r = simulate(d, { kind: 'sealed', vb: 1e6 }, { freqs: frd.curve.freq });

  it('matches the SPL within 0.2 dB', () => {
    const worst = Math.max(...r.spl.map((s, i) => Math.abs(s - frd.curve.magnitude[i]!)));
    expect(worst).toBeLessThan(0.2);
  });

  it('matches the impedance within 2 %', () => {
    const worst = Math.max(
      ...r.impedance.map((z, i) => Math.abs(z - zma.curve.magnitude[i]!) / zma.curve.magnitude[i]!),
    );
    expect(worst).toBeLessThan(0.02);
  });
});

describe('validation 2: sealed box', () => {
  const d = toSimDriver(w165());
  const design = designSealed(d, { qtc: 0.707 });
  const r = simulate(d, design.load);

  it('uses the closed-form volume and resonance', () => {
    expect(design.load.vb).toBeCloseTo(d.vas / ((0.707 / d.qts) ** 2 - 1), 8);
    expect(design.fc).toBeCloseTo((d.fs * 0.707) / d.qts, 6);
  });

  it('impedance peak sits at Fc', () => {
    expect(impedancePeak(r, 20, 200)).toBeCloseTo(design.fc, -0.5);
    expect(Math.abs(impedancePeak(r, 20, 200) - design.fc) / design.fc).toBeLessThan(0.04);
  });

  it('a Butterworth alignment (Qtc 0.707) has F3 = Fc', () => {
    const f3 = cutoff(r, d.fs, 3)!;
    expect(Math.abs(f3 - design.fc) / design.fc).toBeLessThan(0.05);
  });
});

describe('validation 3: vented box', () => {
  const d = toSimDriver(w165());
  const design = designVented(d, { power: 30 });
  const r = simulate(d, design.load);

  it('port length formula matches the Helmholtz tuning', () => {
    const p = design.load.port;
    expect(portLengthFor(design.load.vb, design.fb, p)).toBeCloseTo(p.length, 8);
    expect(ventedTuning(design.load.vb, p)).toBeCloseTo(design.fb, 6);
  });

  it('impedance minimum between the two peaks sits at Fb', () => {
    const fmin = impedanceMin(r, design.fb * 0.6, design.fb * 1.6);
    expect(Math.abs(fmin - design.fb) / design.fb).toBeLessThan(0.05);
  });

  it('cone excursion is minimal near Fb and port speed is highest there', () => {
    // Local minimum of the excursion around Fb (it also falls as 1/f² far above).
    let fx = 0;
    let xmin = Infinity;
    r.freq.forEach((f, i) => {
      if (f > design.fb * 0.6 && f < design.fb * 1.4 && r.excursion[i]! < xmin) {
        xmin = r.excursion[i]!;
        fx = f;
      }
    });
    expect(Math.abs(fx - design.fb) / design.fb).toBeLessThan(0.1);
    const pv = r.portVelocity!;
    const fv = r.freq[pv.indexOf(Math.max(...pv))]!;
    expect(Math.abs(fv - design.fb) / design.fb).toBeLessThan(0.1);
  });

  it('keeps the port air speed under 17 m/s at the sizing power', () => {
    const r30 = simulate(d, design.load, { voltage: Math.sqrt(30 * d.zNominal) });
    expect(Math.max(...r30.portVelocity!)).toBeLessThanOrEqual(17);
  });
});

describe('validation 4: passive radiator', () => {
  const d = toSimDriver(w165());
  const design = designPassiveRadiator(d);
  const r = simulate(d, design.load);

  it('tunes to the vented alignment frequency', () => {
    const vented = designVented(d, { power: 30 });
    expect(design.fb).toBeCloseTo(vented.fb, 6);
    const fmin = impedanceMin(r, design.fb * 0.7, design.fb * 1.5);
    expect(Math.abs(fmin - design.fb) / design.fb).toBeLessThan(0.06);
  });

  it('has a notch at the radiator resonance', () => {
    const fine = simulate(d, design.load, {
      freqs: logspace(design.fp * 0.6, design.fp * 1.6, 200),
    });
    const at = (f: number) => valueAt(fine.freq, fine.spl, f);
    const notch = fine.freq[fine.spl.indexOf(Math.min(...fine.spl))]!;
    expect(Math.abs(notch - design.fp) / design.fp).toBeLessThan(0.05);
    expect(at(design.fp)).toBeLessThan(at(design.fp * 0.75) - 2); // shallow: leakage Ql = 7
    expect(at(design.fp)).toBeLessThan(at(design.fp * 1.4) - 3);
  });

  it('asks for radiators moving twice the driver displacement', () => {
    expect(design.requiredXmax! * design.load.radiator.sd).toBeCloseTo(2 * d.sd * d.xmax!, 9);
  });

  it('computes the added mass for a real radiator', () => {
    const real = { sd: d.sd, mms: 0.02, cms: 0.5e-3, rms: 1, xmax: 0.012 };
    const withReal = designPassiveRadiator(d, { radiator: real });
    expect(withReal.addedMass!).toBeGreaterThan(0);
    expect(withReal.fb).toBeCloseTo(design.fb, 4);
  });
});

describe('maximum SPL', () => {
  const d = toSimDriver(w165());
  const r = simulate(d, designSealed(d).load);
  it('is power-limited in the passband and excursion-limited low down', () => {
    const m = maxSpl(d, r, { power: 60, portVelocity: 17 });
    const i = r.freq.findIndex((f) => f > 400);
    expect(m.limit[i]).toBe('power');
    expect(m.spl[i]).toBeCloseTo(r.spl[i]! + 20 * Math.log10(Math.sqrt(60 * 8) / 2.83), 6);
    expect(m.limit[0]).toBe('excursion');
  });

  it('sensitivity in the passband matches the datasheet value', () => {
    expect(passbandLevel(r, d.fs)).toBeGreaterThan(88);
    expect(passbandLevel(r, d.fs)).toBeLessThan(90);
  });
});

describe('recommendation', () => {
  it('compares the three loadings and explains the choice', () => {
    const d = toSimDriver(w165());
    const rec = recommend(d, { fLow: 45, spl: 95, power: 50, priority: 'extension' });
    expect(rec.candidates.map((c) => c.kind)).toEqual(['sealed', 'vented', 'passive-radiator']);
    expect(rec.candidates.every((c) => c.f3 !== undefined)).toBe(true);
    // A vented box goes deeper than the sealed Butterworth box with this driver.
    const [sealed, vented] = rec.candidates;
    expect(vented!.f3!).toBeLessThan(sealed!.f3!);
    expect(rec.best).not.toBe('sealed');
    expect(rec.explanation.at(-1)).toMatch(/Recommended/);
  });

  it('respects the volume limit', () => {
    const d = toSimDriver(
      fromBoxdex(JSON.parse(example('boxdex-audax-180040a-16.json')), {
        path: 'a/b.json',
        commit: 'c',
      }),
    );
    const rec = recommend(d, {
      fLow: 40,
      spl: 100,
      power: 100,
      maxVolume: 0.06,
      priority: 'compact',
    });
    for (const c of rec.candidates) expect(c.load.vb).toBeLessThanOrEqual(0.06 + 1e-12);
  });
});

describe('voice-coil semi-inductance', () => {
  it('is a plain inductor in the bass and rises far slower in the treble', () => {
    const le = 0.00038;
    const [r1, x1] = coilImpedance(le, 50);
    expect(r1).toBeCloseTo(0, 6);
    expect(x1).toBeCloseTo(2 * Math.PI * 50 * le, 9);
    const at1k = Math.hypot(...coilImpedance(le, 1000));
    expect(at1k).toBeCloseTo(2 * Math.PI * 1000 * le, 9);
    const pure20k = 2 * Math.PI * 20000 * le;
    expect(Math.hypot(...coilImpedance(le, 20000))).toBeLessThan(pure20k / 2.5);
    expect(Math.hypot(...coilImpedance(le, 20000, true))).toBeCloseTo(pure20k, 9);
  });
});
