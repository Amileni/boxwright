import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { parseDriver, type Driver } from '@boxwright/drivers';
import {
  NODE_GND,
  NODE_IN,
  NODE_SPK_P,
  abs,
  add,
  c,
  div,
  inv,
  mul,
  isStock,
  netPartType,
  netlistToLadder,
  type Complex,
} from '@boxwright/engine';
import {
  adaptWays,
  addPart,
  blankCircuit,
  computeProject,
  crossoverParts,
  customBasis,
  customOutdated,
  customise,
  insertTemplate,
  newProject,
  optimiseCustom,
  recalculateCustom,
  recalculatedWays,
  removeWire,
  resolveChange,
  targetProfileDb,
  updatePart,
  withSnapshot,
  type Project,
  type SystemResult,
  type WayCircuit,
} from './index.ts';

const driver = (path: string): Driver => {
  const r = parseDriver(
    JSON.parse(readFileSync(new URL(`../../../data/drivers/${path}`, import.meta.url), 'utf8')),
  );
  if (!r.ok) throw new Error(path);
  return r.driver;
};

const twoWay = (woofer: string, tweeter: string): Project => {
  const p = newProject('custom');
  p.driver = driver(woofer);
  p.ways = [{ role: 'tweeter', driver: driver(tweeter) }];
  p.load = { kind: 'vented', radiatorFace: 'rear' };
  p.crossover = { mode: 'passive', points: [] };
  return p;
};

const maxGap = (a: number[], b: number[]) =>
  a.reduce((m, v, i) => (Number.isFinite(v) ? Math.max(m, Math.abs(v - b[i]!)) : m), 0);

/** A ladder computed by hand, from the load back to the amplifier. */
type Z = (w: number) => Complex;
const R =
  (r: number): Z =>
  () =>
    c(r);
const L =
  (l: number, dcr: number): Z =>
  (w) =>
    c(dcr, w * l);
const C =
  (f: number, esr = 0): Z =>
  (w) =>
    c(esr, -1 / (w * f));
const ser =
  (...zs: Z[]): Z =>
  (w) =>
    zs.reduce((a, z) => add(a, z(w)), c(0));
function handLadder(els: { shunt?: boolean; z: Z }[], sys: SystemResult, way: number) {
  const w0 = sys.ways[way]!;
  return sys.sum.freq.map((f, i) => {
    const w = 2 * Math.PI * f;
    const load = c(
      w0.impedance[i]! * Math.cos((w0.impedancePhase[i]! * Math.PI) / 180),
      w0.impedance[i]! * Math.sin((w0.impedancePhase[i]! * Math.PI) / 180),
    );
    let v = c(1);
    let cur = inv(load);
    for (let k = els.length - 1; k >= 0; k--) {
      const z = els[k]!.z(w);
      if (els[k]!.shunt) cur = add(cur, div(v, z));
      else v = add(v, mul(cur, z));
    }
    return 20 * Math.log10(abs(inv(v)));
  });
}
const wayDb = (sys: SystemResult, way: number) =>
  sys.ways[way]!.transfer!.map((t) => 20 * Math.log10(abs(t)));

/** One part, as in the editor: added, then given its value, nodes and loss. */
function place(
  ways: WayCircuit[],
  way: number,
  kind: 'L' | 'C' | 'R',
  value: number,
  nodes: [string, string],
  loss?: number,
) {
  ways = addPart(ways, way, kind, 'shunt', value);
  const id = ways[way]!.parts.at(-1)!.id;
  return updatePart(ways, way, id, { nodes, ...(loss === undefined ? {} : { loss }) });
}

describe('custom crossover', () => {
  it('starts from the calculated network with the same response and polarities', () => {
    const p = twoWay('dayton-audio/pc83-4.json', 'dayton-audio/dc28f-8.json');
    const before = computeProject(p).system!;
    p.crossover = customise(p, before, 'current');
    const after = computeProject(p).system!;
    expect(maxGap(after.sum.db, before.sum.db)).toBeLessThan(0.01);
    expect(after.ways.map((w) => w.inverted)).toEqual(before.ways.map((w) => w.inverted));
    // Labels across the speaker, as in the parts list.
    expect(crossoverParts(after).map((x) => x.ref)).toEqual(
      crossoverParts(before).map((x) => x.ref),
    );
  });

  it('simulates the ZRT crossover entered by hand, notch included', () => {
    // Zaph|Audio ZRT: Scan-Speak 18W/8531G00 + R2904/700000, 38 L vented.
    const p = twoWay('scan-speak/18w-8531g00.json', 'scan-speak/r2904-700000.json');
    p.load = { kind: 'vented', vb: 0.038, fb: 30, radiatorFace: 'rear' };
    const auto = computeProject(p).system!;
    let ways: WayCircuit[] = [blankCircuit(), blankCircuit()];
    // The parts replace the straight wire from the amplifier.
    ways = removeWire(removeWire(ways, 0, 0), 1, 0);
    // Woofer: 2.7 mH (0.168 Ω) in series, 12 µF across the driver.
    ways = place(ways, 0, 'L', 2.7e-3, [NODE_IN, NODE_SPK_P], 0.168);
    ways = place(ways, 0, 'C', 12e-6, [NODE_SPK_P, NODE_GND]);
    // Tweeter: 6 Ω, 30 µF, 0.25 mH (0.2 Ω) to the ground, 10 µF; a notch across it.
    ways = place(ways, 1, 'R', 6, [NODE_IN, 'n1']);
    ways = place(ways, 1, 'C', 30e-6, ['n1', 'n2'], 0);
    ways = place(ways, 1, 'L', 0.25e-3, ['n2', NODE_GND], 0.2);
    ways = place(ways, 1, 'C', 10e-6, ['n2', NODE_SPK_P], 0);
    ways = insertTemplate(ways, 1, 'notch', { r0: 6, freq: 5000 });
    const notch = ways[1]!.parts.slice(-3);
    expect(notch.map((x) => x.kind)).toEqual(['L', 'C', 'R']);
    ways = updatePart(ways, 1, notch[0]!.id, { value: 1e-3, loss: 0 });
    ways = updatePart(ways, 1, notch[1]!.id, { value: 80e-6, loss: 0 });
    ways = updatePart(ways, 1, notch[2]!.id, { value: 4.7 });
    p.crossover = { ...customise(p, auto, 'blank'), inverted: [false, false] };
    p.crossover.custom!.ways = ways;
    const r = computeProject(p);
    const sys = r.system!;
    expect(r.system!.notes.filter((n) => n.level === 'error')).toEqual([]);
    const woofer = handLadder(
      [{ z: L(2.7e-3, 0.168) }, { shunt: true, z: C(12e-6, 0.01) }],
      sys,
      0,
    );
    const tweeter = handLadder(
      [
        { z: R(6) },
        { z: C(30e-6) },
        { shunt: true, z: L(0.25e-3, 0.2) },
        { z: C(10e-6) },
        { shunt: true, z: ser(L(1e-3, 0), R(4.7), C(80e-6)) },
      ],
      sys,
      1,
    );
    expect(maxGap(wayDb(sys, 0), woofer)).toBeLessThan(1e-6);
    expect(maxGap(wayDb(sys, 1), tweeter)).toBeLessThan(1e-6);
    // Drawn as a ladder, 9 parts listed.
    expect(netlistToLadder(sys.ways[1]!.netlist!)).toBeDefined();
    expect(crossoverParts(sys)).toHaveLength(9);
  });

  it('simulates the Classix II crossover entered by hand, tweeter inverted', () => {
    // Dayton DC160-8 + DC28F-8, 15 L vented.
    const p = twoWay('dayton-audio/dc160-8.json', 'dayton-audio/dc28f-8.json');
    p.load = { kind: 'vented', vb: 0.015, fb: 40, radiatorFace: 'rear' };
    const auto = computeProject(p).system!;
    let ways: WayCircuit[] = [blankCircuit(), blankCircuit()];
    // Woofer: 1.2 mH in series (added in front of the driver), 10 µF across,
    // 100 µF + 10 Ω across (through a node named by the user).
    ways = addPart(ways, 0, 'L', 'series', 1.2e-3);
    ways = place(ways, 0, 'C', 10e-6, [NODE_SPK_P, NODE_GND]);
    ways = place(ways, 0, 'C', 100e-6, [NODE_SPK_P, 'rc']);
    ways = place(ways, 0, 'R', 10, ['rc', NODE_GND]);
    // Tweeter: 4.7 µF, 0.25 mH across, 6.8 µF, 0.5 mH across, 6 Ω, 4 Ω across.
    ways = removeWire(ways, 1, 0);
    ways = place(ways, 1, 'C', 4.7e-6, [NODE_IN, 'a']);
    ways = place(ways, 1, 'L', 0.25e-3, ['a', NODE_GND]);
    ways = place(ways, 1, 'C', 6.8e-6, ['a', 'b']);
    ways = place(ways, 1, 'L', 0.5e-3, ['b', NODE_GND]);
    ways = place(ways, 1, 'R', 6, ['b', NODE_SPK_P]);
    ways = place(ways, 1, 'R', 4, [NODE_SPK_P, NODE_GND]);
    // Labels run across the speaker.
    expect(ways[1]!.parts.map((x) => x.label)).toEqual(['C3', 'L2', 'C4', 'L3', 'R2', 'R3']);
    p.crossover = { ...customise(p, auto, 'blank'), inverted: [false, true] };
    p.crossover.custom!.ways = ways;
    const r = computeProject(p);
    const sys = r.system!;
    expect(r.system!.notes.filter((n) => n.level === 'error')).toEqual([]);
    expect(sys.ways[1]!.inverted).toBe(true);
    // Coils on air 18 AWG by default, capacitors MKP (ESR 0.01 Ω).
    const dcr = (mh: number) => 0.5 * mh ** 0.59;
    const woofer = handLadder(
      [
        { z: L(1.2e-3, dcr(1.2)) },
        { shunt: true, z: C(10e-6, 0.01) },
        { shunt: true, z: ser(C(100e-6, 0.3), R(10)) },
      ],
      sys,
      0,
    );
    expect(maxGap(wayDb(sys, 0), woofer)).toBeLessThan(0.05);
    const tweeter = handLadder(
      [
        { z: C(4.7e-6, 0.01) },
        { shunt: true, z: L(0.25e-3, dcr(0.25)) },
        { z: C(6.8e-6, 0.01) },
        { shunt: true, z: L(0.5e-3, dcr(0.5)) },
        { z: R(6) },
        { shunt: true, z: R(4) },
      ],
      sys,
      1,
    );
    expect(maxGap(wayDb(sys, 1), tweeter)).toBeLessThan(0.05);
    expect(Number.isFinite(sys.sum.db[100]!)).toBe(true);
  });

  it('reports wiring problems instead of simulating them', () => {
    const p = twoWay('dayton-audio/pc83-4.json', 'dayton-audio/dc28f-8.json');
    const auto = computeProject(p).system!;
    p.crossover = customise(p, auto, 'blank');
    // The tweeter's wire to the amplifier removed: it is not connected.
    p.crossover.custom!.ways[1] = { ...blankCircuit(), wires: [['spk-', 'gnd']] };
    const r = computeProject(p);
    expect(
      r.system!.notes.some(
        (n) => n.level === 'error' && /Tweeter.*cannot be simulated/.test(n.message),
      ),
    ).toBe(true);
  });

  describe('optimise, recalculate, changes upstream', () => {
    const rms = (sys: SystemResult) => {
      let e = 0;
      let n = 0;
      sys.sum.db.forEach((v, i) => {
        const f = sys.sum.freq[i]!;
        if (f < 200 || f > 15000) return;
        e += (v - sys.target[i]!) ** 2;
        n++;
      });
      return Math.sqrt(e / n);
    };

    it('improves a partly locked circuit and keeps every value in stock', () => {
      const p = twoWay('dayton-audio/pc83-4.json', 'dayton-audio/dc28f-8.json');
      p.crossover = customise(p, computeProject(p).system!, 'current');
      // Values pushed off by hand (special values), two of them locked.
      const custom = p.crossover.custom!;
      custom.ways = custom.ways.map((w) => ({
        ...w,
        parts: w.parts.map((x, i) => ({
          ...x,
          value: x.value * (i % 2 ? 1.7 : 0.6),
          edited: true,
          ...(i === 0 ? { locked: true } : {}),
        })),
      }));
      const off = computeProject(p).system!;
      const r = optimiseCustom(p, off, custom);
      expect(r.after).toBeLessThan(r.before);
      expect(r.moved).toBeGreaterThan(0);
      r.ways.forEach((w, k) =>
        w.parts.forEach((x, i) => {
          const was = custom.ways[k]!.parts[i]!;
          if (was.locked) expect(x.value).toBe(was.value);
          else expect(isStock(netPartType(x), x.value)).toBe(true);
          expect(x.nodes).toEqual(was.nodes);
          expect(x.type).toBe(was.type);
        }),
      );
      custom.ways = r.ways;
      const fixed = computeProject(p).system!;
      expect(rms(fixed)).toBeLessThan(rms(off));
      // The impedance floor (80 % of the 4 Ω rating) holds.
      expect(fixed.minImpedance!.value).toBeGreaterThan(0.8 * 4 - 0.15);
    });

    it('aims the sum at the target profile', () => {
      const p = twoWay('dayton-audio/pc83-4.json', 'dayton-audio/dc28f-8.json');
      const flat = computeProject(p).system!;
      p.crossover = customise(p, flat, 'current');
      p.crossover.custom!.target = { kind: 'tilt', slope: -1, pivot: 1000, offset: -1 };
      const tilted = computeProject(p).system!;
      const i = tilted.sum.freq.findIndex((f) => f >= 8000);
      // The target: 1 dB lower, then 3 dB per three octaves.
      expect(tilted.target[i]! - flat.target[i]!).toBeCloseTo(
        -1 - Math.log2(tilted.sum.freq[i]! / 1000),
        1,
      );
      // Recalculated for it, the network follows.
      p.crossover.custom!.ways = recalculatedWays(p, p.crossover.custom!);
      const fitted = computeProject(p).system!;
      expect(rms(fitted)).toBeLessThan(rms(tilted));
      expect(rms(fitted)).toBeLessThan(1);
      const dip = targetProfileDb({ kind: 'presence-dip', depth: -1.5 }, [3000, 300, 30000]);
      expect(dip[0]).toBeCloseTo(-1.5, 1);
      expect(Math.abs(dip[1]!)).toBeLessThan(0.2);
    });

    it('snapshots before recalculating, the oldest automatic one making room', () => {
      const p = twoWay('dayton-audio/pc83-4.json', 'dayton-audio/dc28f-8.json');
      p.crossover = customise(p, computeProject(p).system!, 'blank');
      let custom = p.crossover.custom!;
      for (let k = 0; k < 7; k++) custom = recalculateCustom(p, custom)!;
      expect(custom.snapshots).toHaveLength(5);
      expect(custom.snapshots[0]!.ways[0]!.parts).toEqual(custom.ways[0]!.parts);
      expect(custom.basedOn).toBe('calculated');
      const mine = {
        ...custom,
        snapshots: custom.snapshots.map((s) => ({ ...s, automatic: false })),
      };
      expect(withSnapshot(mine, 'x', true)).toBeUndefined();
    });

    it('knows when the circuit was made for other drivers or points', () => {
      const p = twoWay('dayton-audio/pc83-4.json', 'dayton-audio/dc28f-8.json');
      p.crossover = customise(p, computeProject(p).system!, 'current');
      expect(customOutdated(p)).toBe(false);
      // A continuous change: not asked.
      p.enclosure = { ...p.enclosure, thickness: 0.022 };
      expect(customOutdated(p)).toBe(false);
      p.crossover.points = [{ freq: 2500, family: 'LR', order: 2 }];
      expect(customOutdated(p)).toBe(true);
      const sys = computeProject(p).system!;
      const kept = resolveChange(p, sys, 'nothing')!;
      expect(kept.ways).toEqual(p.crossover.custom!.ways);
      p.crossover.custom = kept;
      expect(customOutdated(p)).toBe(false);
      // Keep the edits: the hand-changed part stays, the rest follows 2.5 kHz.
      p.crossover.points = [{ freq: 2000, family: 'LR', order: 2 }];
      const c1 = p.crossover.custom!.ways[0]!.parts[0]!;
      p.crossover.custom!.ways[0]!.parts[0] = { ...c1, value: c1.value * 1.3, edited: true };
      const next = resolveChange(p, computeProject(p).system!, 'keep-edits')!;
      expect(next.ways[0]!.parts[0]!.value).toBe(c1.value * 1.3);
      expect(next.basis).toBe(customBasis(p));
      // A way added: the woofer and tweeter keep their circuits.
      const a: WayCircuit[] = [blankCircuit(), { ...blankCircuit(), nodeNames: { n9: 'tw' } }];
      const fresh = [blankCircuit(), blankCircuit(), blankCircuit()];
      expect(adaptWays(a, fresh)[2]).toBe(a[1]);
      expect(adaptWays([...fresh], [blankCircuit(), a[1]!])[1]).toBe(fresh[2]);
    });
  });
});
