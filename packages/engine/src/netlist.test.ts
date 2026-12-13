import { describe, expect, it } from 'vitest';
import {
  abs,
  add,
  arg,
  c,
  checkNetlist,
  designPassiveWay,
  designZobel,
  ladderResponse,
  ladderToNetlist,
  netlistToLadder,
  logspace,
  solveNetlist,
  type Complex,
  type Ladder,
  type NetElement,
  type NetPart,
  type WayNetlist,
} from './index.ts';

const db = (x: Complex) => 20 * Math.log10(abs(x));
const freqs = logspace(10, 40000, 300);
/** A driver: Re 6 Ω, Le 0.5 mH, a resonance at 40 Hz. */
const driver = freqs.map((f) => {
  const w = 2 * Math.PI * f;
  const motional = 30 / (1 + 4 * Math.abs(Math.log2(f / 40)) ** 2);
  return add(c(6 + motional, w * 0.5e-3), c(0, 0));
});

/** Largest difference between two complex curves, dB and degrees. */
function gap(a: Complex[], b: Complex[]) {
  let mag = 0;
  let phase = 0;
  a.forEach((x, i) => {
    mag = Math.max(mag, Math.abs(db(x) - db(b[i]!)));
    let d = ((arg(x) - arg(b[i]!)) * 180) / Math.PI;
    d = ((d + 540) % 360) - 180;
    phase = Math.max(phase, Math.abs(d));
  });
  return { mag, phase };
}

function same(ladder: Ladder) {
  const a = ladderResponse(ladder, freqs, driver);
  const b = solveNetlist(ladderToNetlist(ladder), freqs, driver)!;
  expect(b).toBeDefined();
  const h = gap(a.h, b.h);
  const z = gap(a.zin, b.zin);
  expect(h.mag).toBeLessThan(1e-6);
  expect(h.phase).toBeLessThan(1e-6);
  expect(z.mag).toBeLessThan(1e-6);
  expect(z.phase).toBeLessThan(1e-6);
}

describe('netlist solver', () => {
  it('divides like resistors and reports the input impedance', () => {
    const net: WayNetlist = {
      parts: [{ id: 'R1', kind: 'R', value: 8, nodes: ['in', 'spk+'] }],
      blocks: [],
      wires: [['spk-', 'gnd']],
    };
    const r = solveNetlist(net, [100, 1000], [c(8), c(8)])!;
    expect(db(r.h[0]!)).toBeCloseTo(-6.02, 2);
    expect(abs(r.zin[0]!)).toBeCloseTo(16, 9);
  });

  it('gives a first-order RC its −3 dB corner', () => {
    // Series C into an 8 Ω resistive driver: corner at 1/(2π·8·C).
    const C = 10e-6;
    const fc = 1 / (2 * Math.PI * 8 * C);
    const net: WayNetlist = {
      parts: [{ id: 'C1', kind: 'C', value: C, nodes: ['in', 'spk+'], loss: 0 }],
      blocks: [],
      wires: [['spk-', 'gnd']],
    };
    const r = solveNetlist(net, [fc], [c(8)])!;
    expect(db(r.h[0]!)).toBeCloseTo(-3.01, 2);
    expect((arg(r.h[0]!) * 180) / Math.PI).toBeCloseTo(45, 6);
  });

  it('accepts a part in the driver’s return leg', () => {
    // 8 Ω between spk− and gnd divides like 8 Ω in the hot leg.
    const net: WayNetlist = {
      parts: [{ id: 'R1', kind: 'R', value: 8, nodes: ['spk-', 'gnd'] }],
      blocks: [],
      wires: [['in', 'spk+']],
    };
    const r = solveNetlist(net, [1000], [c(8)])!;
    expect(db(r.h[0]!)).toBeCloseTo(-6.02, 2);
  });

  it('solves a bridged circuit no ladder can hold', () => {
    // Wheatstone bridge, balanced: no current in the middle resistor.
    const net: WayNetlist = {
      parts: [
        { id: 'R1', kind: 'R', value: 4, nodes: ['in', 'a'] },
        { id: 'R2', kind: 'R', value: 4, nodes: ['a', 'gnd'] },
        { id: 'R3', kind: 'R', value: 8, nodes: ['in', 'spk+'] },
        { id: 'R4', kind: 'R', value: 100, nodes: ['a', 'spk+'] },
      ],
      blocks: [],
      wires: [['spk-', 'gnd']],
    };
    const r = solveNetlist(net, [1000], [c(8)])!;
    expect(abs(r.h[0]!)).toBeCloseTo(0.5, 9);
    // 16 Ω (R3 + driver) in parallel with 8 Ω (R1 + R2).
    expect(abs(r.zin[0]!)).toBeCloseTo(16 / 3, 9);
  });
});

describe('ladders as netlists', () => {
  const ser = (...parts: NetPart[]): NetElement => ({ place: 'series', parts, role: 'filter' });
  const sh = (...parts: NetPart[]): NetElement => ({ place: 'shunt', parts, role: 'filter' });

  it('give the same response as the ladder solver', () => {
    // Zaph|Audio ZRT tweeter network: series R, C, shunt L, series C, notch.
    same({
      elements: [
        { place: 'series', parts: [{ kind: 'R', value: 6 }], role: 'pad' },
        ser({ kind: 'C', value: 30e-6 }),
        sh({ kind: 'L', value: 0.25e-3 }),
        ser({ kind: 'C', value: 10e-6 }),
        sh({ kind: 'L', value: 1e-3 }, { kind: 'R', value: 4.7 }, { kind: 'C', value: 80e-6 }),
      ],
      core: 'air',
    });
    // Woofer: baffle step cell, low-pass, Zobel, iron coil.
    const zobel = designZobel(6, 0.5e-3);
    same({
      elements: [
        {
          place: 'series',
          join: 'parallel',
          parts: [
            { kind: 'L', value: 2.2e-3, core: 'iron' },
            { kind: 'R', value: 6.8 },
          ],
          role: 'baffle',
        },
        ser({ kind: 'L', value: 1.5e-3 }),
        sh({ kind: 'C', value: 8.2e-6 }),
        {
          place: 'shunt',
          parts: [
            { kind: 'R', value: zobel.r },
            { kind: 'C', value: zobel.c },
          ],
          role: 'zobel',
        },
      ],
      core: 'air',
    });
    // Shunts only, and nothing at all.
    same({ elements: [sh({ kind: 'C', value: 4.7e-6 })], core: 'air' });
    same({ elements: [], core: 'air' });
  });

  it('give the same response for fitted networks', () => {
    const flat = freqs.map(() => 88);
    for (const input of [
      { highPass: { family: 'LR', order: 4, freq: 2500 } },
      { lowPass: { family: 'LR', order: 2, freq: 2000 }, baffleStep: true },
      {
        highPass: { family: 'BW', order: 2, freq: 400 },
        lowPass: { family: 'LR', order: 2, freq: 3000 },
      },
    ] as const) {
      const way = designPassiveWay({
        freqs,
        driverDb: flat,
        load: driver,
        targetLevel: 85,
        core: 'air',
        ...input,
      });
      same(way.ladder);
    }
  });

  it('are cut into named blocks', () => {
    const net = ladderToNetlist({
      elements: [
        { place: 'series', parts: [{ kind: 'R', value: 2 }], role: 'pad' },
        { place: 'shunt', parts: [{ kind: 'R', value: 8 }], role: 'pad' },
        ser({ kind: 'C', value: 10e-6 }),
        sh({ kind: 'L', value: 0.5e-3 }),
        ser({ kind: 'L', value: 0.2e-3 }),
      ],
      core: 'air',
    });
    expect(net.blocks.map((b) => [b.name, b.parts])).toEqual([
      ['L-pad', ['R1', 'R2']],
      ['High-pass', ['C1', 'L1']],
      ['Low-pass', ['L2']],
    ]);
    expect(net.parts.at(-1)!.nodes).toEqual(['n2', 'spk+']);
    expect(checkNetlist(net)).toEqual([]);
  });
});

describe('netlists as ladders, for the drawing', () => {
  it('find the ladder back, with the same response', () => {
    const zobel = designZobel(6, 0.5e-3);
    const ladder: Ladder = {
      elements: [
        {
          place: 'series',
          join: 'parallel',
          parts: [
            { kind: 'L', value: 2.2e-3 },
            { kind: 'R', value: 6.8 },
          ],
          role: 'baffle',
        },
        { place: 'series', parts: [{ kind: 'L', value: 1.5e-3 }], role: 'filter' },
        { place: 'shunt', parts: [{ kind: 'C', value: 8.2e-6 }], role: 'filter' },
        {
          place: 'shunt',
          parts: [
            { kind: 'R', value: zobel.r },
            { kind: 'C', value: zobel.c },
          ],
          role: 'zobel',
        },
      ],
      core: 'air',
    };
    const net = ladderToNetlist(ladder);
    const back = netlistToLadder(net)!;
    expect(back.elements.map((e) => [e.place, e.parts.length])).toEqual([
      ['series', 2],
      ['series', 1],
      ['shunt', 1],
      ['shunt', 2],
    ]);
    // The ladder holds the netlist's own parts.
    expect(back.elements[1]!.parts[0]).toBe(net.parts[2]);
    const a = ladderResponse(ladder, freqs, driver).h;
    const b = ladderResponse(back, freqs, driver).h;
    expect(gap(a, b).mag).toBeLessThan(1e-9);
  });

  it('give up on circuits that are not ladders', () => {
    const bridge: WayNetlist = {
      parts: [
        { id: 'R1', kind: 'R', value: 4, nodes: ['in', 'a'] },
        { id: 'R2', kind: 'R', value: 4, nodes: ['a', 'gnd'] },
        { id: 'R3', kind: 'R', value: 8, nodes: ['in', 'spk+'] },
        { id: 'R4', kind: 'R', value: 100, nodes: ['a', 'spk+'] },
      ],
      blocks: [],
      wires: [['spk-', 'gnd']],
    };
    expect(netlistToLadder(bridge)).toBeUndefined();
    const returnLeg: WayNetlist = {
      parts: [{ id: 'R1', kind: 'R', value: 8, nodes: ['spk-', 'gnd'] }],
      blocks: [],
      wires: [['in', 'spk+']],
    };
    expect(netlistToLadder(returnLeg)).toBeUndefined();
    expect(netlistToLadder(ladderToNetlist({ elements: [], core: 'air' }))!.elements).toEqual([]);
  });
});

describe('wiring checks', () => {
  const base = (parts: WayNetlist['parts'], wires: WayNetlist['wires'] = [['spk-', 'gnd']]) => ({
    parts,
    blocks: [],
    wires,
  });
  const kinds = (net: WayNetlist) => checkNetlist(net).map((i) => i.kind);

  it('find a shorted amplifier, a lonely driver and a dead end', () => {
    expect(kinds(base([{ id: 'R1', kind: 'R', value: 0, nodes: ['in', 'gnd'] }]))).toEqual([
      'short',
    ]);
    expect(kinds(base([{ id: 'R1', kind: 'R', value: 8, nodes: ['in', 'n1'] }]))).toEqual([
      'driver',
      'floating',
    ]);
    expect(
      kinds(
        base([
          { id: 'R1', kind: 'R', value: 8, nodes: ['in', 'spk+'] },
          { id: 'C1', kind: 'C', value: 1e-6, nodes: ['spk+', 'n7'] },
        ]),
      ),
    ).toEqual(['floating']);
    expect(
      kinds(base([{ id: 'R1', kind: 'R', value: 8, nodes: ['in', 'spk+'] }], [['spk+', 'spk-']])),
    ).toContain('driver');
    expect(
      solveNetlist(base([{ id: 'R1', kind: 'R', value: 8, nodes: ['in', 'n1'] }]), [100], [c(8)]),
    ).toBeUndefined();
  });

  it('is fast enough to edit live', () => {
    // 15 parts, 300 frequencies.
    const els: NetElement[] = [];
    for (let k = 0; k < 15; k++) {
      els.push(k % 2 ? sh0({ kind: 'C', value: 4.7e-6 }) : ser0({ kind: 'L', value: 0.3e-3 }));
    }
    const net = ladderToNetlist({ elements: els, core: 'air' });
    const t = performance.now();
    for (let k = 0; k < 10; k++) solveNetlist(net, freqs, driver);
    expect((performance.now() - t) / 10).toBeLessThan(20);
  });
});

function ser0(p: NetPart): NetElement {
  return { place: 'series', parts: [p], role: 'filter' };
}
function sh0(p: NetPart): NetElement {
  return { place: 'shunt', parts: [p], role: 'filter' };
}
