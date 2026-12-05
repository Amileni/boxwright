import { estimateMechanical } from '@boxwright/drivers';
import {
  baffleCorrection,
  meanOver,
  minimumPhase,
  pistonLimit,
  resample,
  simulate,
  spliceResponse,
  sumWays,
  type CrossoverFilter,
  type FilterFamily,
  type SystemResponse,
} from '@boxwright/engine';
import type { BaffleLayout, BoxResult } from '@boxwright/geometry';
import { analyseDriver, type DriverState } from './compute.ts';
import { pairScore } from './pairing.ts';
import type { CrossoverChoice, Project, WayChoice, WayMeasurements, WayRole } from './types.ts';

/**
 * Multi-way system (DESIGN.md, section 10.9): each way's response (box
 * simulation joined to its FRD, baffle diffraction at its own position,
 * minimum phase), the active crossover, and the complex sum at the listening
 * point.
 */

export type WayId = 'main' | WayRole;

export interface WayResult {
  id: WayId;
  label: string;
  driver?: DriverState;
  /** Response of the driver alone on the baffle, 2.83 V / 1 m, dB. */
  db: number[];
  phase: number[];
  /** Where the curve comes from. */
  source: 'model' | 'frd' | 'model+frd';
  /** Splice frequency used, Hz (with an FRD). */
  splice?: number;
  /** Impedance from the ZMA when imported, else simulated, Ω. */
  impedance: number[];
  impedanceSource: 'model' | 'zma';
  /** Acoustic centre depth, m. */
  offset: number;
  /** Centre on the front from the left and from the top, m. */
  position: { x: number; y: number };
  highPass?: CrossoverFilter;
  lowPass?: CrossoverFilter;
  gain: number;
  inverted: boolean;
  delay: number;
}

export interface SystemResult {
  ways: WayResult[];
  /** Crossover points as used (defaults filled in), low to high. */
  points: CrossoverFilter[];
  sum: SystemResponse;
  distance: number;
  notes: string[];
}

export const WAY_LABELS: Record<WayId, string> = {
  main: 'Woofer',
  mid: 'Midrange',
  tweeter: 'Tweeter',
};

/** Ways in the order of the sum, low to high. */
export function orderedWays(project: Project): WayChoice[] {
  const ways = project.ways ?? [];
  return [...ways.filter((w) => w.role === 'mid'), ...ways.filter((w) => w.role === 'tweeter')];
}

/** Closed chamber of a midrange: Qtc 0.707, between 0.5 and 4 L. */
export function midChamber(way: WayChoice): number {
  if (way.chamber) return way.chamber;
  const sim = way.driver ? analyseDriver(way.driver).sim : undefined;
  if (!sim) return 0.0015;
  const ratio = (0.707 / sim.qts) ** 2 - 1;
  const vb = ratio > 0 ? sim.vas / ratio : 0.004;
  return Math.min(0.004, Math.max(0.0005, vb));
}

/** Default acoustic centre depth: a dome near the baffle, a cone about a third of its depth in. */
function defaultOffset(id: WayId, depth: number | undefined): number {
  if (id === 'tweeter') return 0.003;
  return (depth ?? 0.06) * 0.35;
}

/**
 * Closed-back tweeter from its datasheet: the sensitivity at 2.83 V and a
 * second-order high-pass at Fs with Q = Qts; impedance from Re, Le and the
 * resonance (Qms, Qes). Few tweeters publish Mms or Bl, all publish these.
 */
export function tweeterModel(
  driver: DriverState['driver'],
  freq: number[],
): { spl: number[]; impedance: number[] } | undefined {
  const ts = driver.ts;
  const sens = driver.electrical.sensitivity;
  if (!ts.fs || !ts.qts || !ts.re || !sens) return undefined;
  const fs = ts.fs.value;
  const q = ts.qts.value;
  const re = ts.re.value;
  const z = driver.electrical.zNominal?.value ?? re * 1.25;
  // Sensitivity per watt into the nominal impedance → at 2.83 V.
  const at283 = /1\s*W/i.test(sens.unit) ? sens.value + 10 * Math.log10(8 / z) : sens.value;
  const qms = ts.qms?.value;
  const qes = ts.qes?.value;
  const le = ts.le?.value ?? 0;
  return {
    spl: freq.map((f) => {
      const x = f / fs;
      const mag = (x * x) / Math.hypot(1 - x * x, x / q);
      return at283 + 20 * Math.log10(mag);
    }),
    impedance: freq.map((f) => {
      const w = 2 * Math.PI * f;
      if (!qms || !qes) return Math.hypot(re, w * le);
      const res = (re * qms) / qes;
      const d = qms * (f / fs - fs / f);
      // Res / (1 + jd)
      const zr = res / (1 + d * d);
      const zi = (-res * d) / (1 + d * d);
      return Math.hypot(re + zr, w * le + zi);
    }),
  };
}

/** Nice crossover frequency: two significant figures. */
const nice = (f: number) => Number(f.toPrecision(2));

/** Default crossover points from the drivers' ranges. */
export function defaultPoints(
  ways: { id: WayId; driver?: DriverState }[],
): { freq: number; family: FilterFamily; order: number }[] {
  const points: { freq: number; family: FilterFamily; order: number }[] = [];
  for (let i = 0; i + 1 < ways.length; i++) {
    const low = ways[i]!;
    const high = ways[i + 1]!;
    const lowLimit = low.driver?.sim ? pistonLimit(low.driver.sim) : 1000;
    let freq: number;
    const pair =
      low.driver && high.driver && high.id !== 'main'
        ? pairScore(low.driver.driver, high.driver.driver, high.id)
        : undefined;
    if (pair) {
      // Inside the window the pairing found (DESIGN.md, section 10.10).
      freq = pair.freq;
    } else if (high.id === 'tweeter') {
      // At least 2.2 × Fs of the tweeter, at most where the cone below beams.
      const fs = high.driver?.sim?.fs ?? high.driver?.driver.ts.fs?.value ?? 800;
      freq = Math.min(Math.max(2.2 * fs, 1500), Math.max(2.5 * lowLimit, 1200));
    } else {
      // Woofer to midrange.
      freq = Math.min(500, Math.max(250, 0.4 * lowLimit));
    }
    points.push({ freq: nice(freq), family: 'LR', order: 4 });
  }
  return points;
}

export interface SystemInput {
  project: Project;
  main: DriverState;
  /** Simulated response of the main driver in its box, 2.83 V / 1 m. */
  mainSpl: number[];
  mainImpedance: number[];
  freq: number[];
  box: BoxResult;
  layout: BaffleLayout;
  edgeRadius: number;
}

/** Response of one way on its baffle position. */
function wayResponse(
  id: WayId,
  input: SystemInput,
  driver: DriverState | undefined,
  meas: WayMeasurements,
  position: { x: number; y: number },
  simSpl: number[] | undefined,
  simZ: number[] | undefined,
): Omit<WayResult, 'highPass' | 'lowPass' | 'gain' | 'inverted' | 'delay'> | undefined {
  const { freq, box } = input;
  const baffle = baffleCorrection(freq, {
    width: box.external.width,
    height: box.external.height,
    x: position.x,
    y: position.y,
    edgeRadius: input.edgeRadius,
  });
  let half: number[];
  let source: WayResult['source'];
  let splice: number | undefined;
  if (meas.frd && simSpl) {
    const f0 = meas.frd.freq[0]!;
    splice = meas.splice ?? (id === 'main' ? 300 : id === 'mid' ? 200 : Math.max(300, f0 * 1.3));
    half = spliceResponse(freq, simSpl, { freq: meas.frd.freq, db: meas.frd.magnitude }, splice).db;
    source = 'model+frd';
  } else if (meas.frd) {
    half = resample(meas.frd.freq, meas.frd.magnitude, freq);
    source = 'frd';
  } else if (simSpl) {
    half = simSpl;
    source = 'model';
  } else {
    return undefined;
  }
  const db = half.map((v, i) => v + baffle[i]!);
  const mech = driver ? estimateMechanical(driver.driver).mechanical : undefined;
  const zma = meas.zma;
  return {
    id,
    label: driver
      ? `${WAY_LABELS[id]}: ${driver.driver.brand} ${driver.driver.model}`
      : WAY_LABELS[id],
    ...(driver ? { driver } : {}),
    db,
    phase: minimumPhase(freq, db),
    source,
    ...(splice !== undefined ? { splice } : {}),
    impedance: zma ? resample(zma.freq, zma.magnitude, freq) : (simZ ?? freq.map(() => NaN)),
    impedanceSource: zma ? 'zma' : 'model',
    offset: meas.acousticOffset ?? defaultOffset(id, mech?.depth?.value),
    position,
  };
}

const memo = new Map<string, SystemResult | undefined>();

export function computeSystem(input: SystemInput): SystemResult | undefined {
  const { project } = input;
  const key = JSON.stringify([
    project.main,
    project.ways,
    project.crossover,
    input.main.driver.id,
    input.mainSpl,
    input.box.external,
    input.layout,
    input.edgeRadius,
  ]);
  if (memo.has(key)) return memo.get(key);
  const out = system(input);
  if (memo.size > 8) memo.delete(memo.keys().next().value!);
  memo.set(key, out);
  return out;
}

function system(input: SystemInput): SystemResult | undefined {
  const { project, freq, layout } = input;
  const extra = orderedWays(project);
  const notes: string[] = [];
  const ways: Omit<WayResult, 'highPass' | 'lowPass' | 'gain' | 'inverted' | 'delay'>[] = [];

  const main = wayResponse(
    'main',
    input,
    input.main,
    project.main ?? {},
    layout.driver,
    input.mainSpl,
    input.mainImpedance,
  );
  if (!main) return undefined;
  ways.push(main);

  // Front drivers in the layout are stacked top first: tweeter, then midrange.
  const topFirst = [...extra].reverse();
  for (const way of extra) {
    const state = way.driver ? analyseDriver(way.driver) : undefined;
    let simSpl: number[] | undefined;
    let simZ: number[] | undefined;
    const tw = way.role === 'tweeter' && state ? tweeterModel(state.driver, freq) : undefined;
    if (tw) {
      simSpl = tw.spl;
      simZ = tw.impedance;
    } else if (state?.sim) {
      // Tweeter: closed back, as on its datasheet. Midrange: its own chamber.
      const vb = way.role === 'mid' ? midChamber(way) : Math.max(0.05, 50 * state.sim.vas);
      const r = simulate(state.sim, { kind: 'sealed', vb }, { freqs: freq });
      simSpl = r.spl;
      simZ = r.impedance;
    }
    const position = layout.fronts[topFirst.indexOf(way)] ?? layout.driver;
    const w = wayResponse(way.role, input, state, way, position, simSpl, simZ);
    if (!w) {
      notes.push(`${WAY_LABELS[way.role]}: choose a driver with complete data or import its FRD.`);
      continue;
    }
    if (w.source === 'model') {
      notes.push(
        `${WAY_LABELS[way.role]}: no FRD imported, the curve is the piston model (no breakup, no dome resonance). Import the manufacturer's FRD for a real result.`,
      );
    }
    ways.push(w);
  }
  if (main.source === 'model' && ways.length > 1) {
    notes.push(
      "Woofer: no FRD imported, above the piston limit the curve ignores cone breakup. Import the manufacturer's FRD.",
    );
  }

  const choice: CrossoverChoice = project.crossover ?? { mode: 'active', points: [] };
  const defaults = defaultPoints(ways);
  const points: CrossoverFilter[] = defaults.map((d, i) => {
    const c = choice.points[i] ?? {};
    const family = c.family ?? d.family;
    const order = c.order ?? d.order;
    return {
      freq: c.freq ?? d.freq,
      family,
      // Linkwitz-Riley only exists in even orders.
      order: family === 'LR' && order % 2 ? order + 1 : order,
    };
  });

  // Levels: every way matched to the main driver's level below the first point.
  const f1 = points[0]?.freq ?? 1000;
  const ref = meanOver(freq, main.db, Math.min(200, f1 / 4), f1 / 1.6);
  const listenY = ways.at(-1)!.position.y;
  const full: WayResult[] = ways.map((w, i) => {
    const lo = points[i - 1];
    const hi = points[i];
    const band = [lo ? lo.freq * 1.6 : 200, hi ? hi.freq / 1.6 : lo ? lo.freq * 4 : 2000];
    const level = meanOver(freq, w.db, band[0]!, Math.min(band[1]!, 16000));
    const autoGain = i === 0 ? 0 : Math.round((ref - level) * 2) / 2;
    const g = choice.gains?.[i];
    return {
      ...w,
      ...(lo ? { highPass: lo } : {}),
      ...(hi ? { lowPass: hi } : {}),
      gain: g === null || g === undefined ? autoGain : g,
      inverted: choice.inverted?.[i] ?? false,
      delay: choice.delays?.[i] ?? 0,
    };
  });

  const distance = choice.distance ?? 2;
  const signals = (ws: WayResult[]) =>
    ws.map((w) => ({
      db: w.db,
      phase: w.phase,
      ...(w.highPass ? { highPass: w.highPass } : {}),
      ...(w.lowPass ? { lowPass: w.lowPass } : {}),
      gain: w.gain,
      inverted: w.inverted,
      delay: w.delay,
      position: { x: 0, y: w.position.y - listenY, z: w.offset },
    }));
  // Spread of the sum over two octaves around each crossover point.
  const roughness = (ws: WayResult[]) => {
    const s = sumWays(freq, signals(ws), distance);
    let e = 0;
    for (const p of points) {
      const band = s.db.filter((_, i) => freq[i]! > p.freq / 2 && freq[i]! < p.freq * 2);
      const m = band.reduce((a, b) => a + b, 0) / (band.length || 1);
      e += band.reduce((a, b) => a + (b - m) ** 2, 0) / (band.length || 1);
    }
    return e;
  };
  // Polarity left to the tool: keep whichever sums flatter.
  for (let i = 1; i < full.length; i++) {
    if (choice.inverted?.[i] !== undefined) continue;
    const flipped = full.map((w, k) => (k === i ? { ...w, inverted: true } : w));
    if (roughness(flipped) < roughness(full)) full[i] = flipped[i]!;
  }
  const sum = sumWays(freq, signals(full), distance);

  // A deep notch near a crossover point usually means a polarity or a delay to change.
  for (const p of points) {
    const near = sum.db.filter((_, i) => freq[i]! > p.freq / 1.5 && freq[i]! < p.freq * 1.5);
    const around = meanOver(freq, sum.db, p.freq / 3, p.freq * 3);
    if (Math.min(...near) < around - 6) {
      notes.push(
        `Dip near the ${Math.round(p.freq)} Hz crossover: try another polarity, a delay on one way, or another crossover frequency.`,
      );
    }
  }
  if (choice.mode === 'passive') {
    notes.push('Passive crossovers come next in lot 3: the curves show the active (DSP) version.');
  }
  return { ways: full, points, sum, distance, notes };
}
