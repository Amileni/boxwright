import { estimateMechanical } from '@boxwright/drivers';
import {
  abs,
  c,
  designPassiveWay,
  designZobel,
  ladderResponse,
  PART_TYPES,
  isStock,
  checkNetlist,
  ladderToNetlist,
  nearestStock,
  netlistStress,
  netPartType,
  partLoss,
  stockPair,
  typeLoss,
  typeOfPart,
  type PartStress,
  type PartTypeId,
  type StockPair,
  type WayDrive,
  solveNetlist,
  parallelImpedance,
  type Complex,
  type ElementRole,
  type EqBand,
  type Ladder,
  type WayNetlist,
  type NetPart,
  biquad,
  biquadAt,
  coilImpedance,
  fitEq,
  butterworthHighPassDb,
  filterAt,
  mul,
  coilCoreFor,
  ladderCost,
  CHEAP_STOCK,
  costWeight,
  type CrossoverGoal,
  TOLERANCES,
  STOCK,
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
import type { BaffleLayout, BoxResult, Chamber } from '@boxwright/geometry';
import { noteAdder, type DesignNote } from './notes.ts';
import { analyseDriver, type DriverState } from './compute.ts';
import { pairScore } from './pairing.ts';
import { COMPENSATION, baffleStep } from './filters.ts';
import { targetImpedance } from './impedance.ts';
import { blankCircuit, targetProfileDb } from './custom-crossover.ts';
import type { AmpPower } from './amplifier.ts';
import { kitById, kitLadder, kitLoad, kitPad, type CrossoverKit } from './kits.ts';
import type {
  CrossoverChoice,
  ImportedCurve,
  Project,
  WayChoice,
  WayMeasurements,
  WayRole,
} from './types.ts';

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
  /** Degrees (ZMA phase, else minimum phase of the ZMA, else the model). */
  impedancePhase: number[];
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
  /** Bi-amped midrange: the filter its DSP output adds before the network. */
  dsp?: { highPass?: CrossoverFilter; lowPass?: CrossoverFilter };
  /** Passive crossover: the network of this way, its transfer and input impedance. */
  network?: Ladder;
  /** The same network as a netlist (CUSTOM_CROSSOVER.md, section 3). */
  netlist?: WayNetlist;
  /** Fit of the acoustic slope, RMS dB. */
  networkError?: number;
  /** Indicative price of its parts, €. */
  networkCost?: number;
  transfer?: Complex[];
  /** Impedance the amplifier sees for this way, Ω. */
  inputImpedance?: number[];
  /** Active: EQ bands of this way (baffle step of the woofer). */
  eq?: EqBand[];
  /** Electrical transfer of the crossover for this way, dB (gain included). */
  filterDb?: number[];
  /** Acoustic response this way should have, dB. */
  targetDb?: number[];
}

/** How the amplification is laid out (DESIGN.md, section 10.18). */
export type AmpLayout = 'active' | 'passive' | 'dsp-passive' | 'biamp';

/** One amplifier channel of one speaker, and the DSP output feeding it. */
export interface ChannelPlan {
  label: string;
  /** Ways it drives, indices in `ways`. */
  ways: number[];
  /** Through a passive network. */
  passive: boolean;
  /** What the amplifier channel sees, Ω, on the response grid. */
  impedance: number[];
  /** The DSP output feeding it; absent when the amplifier takes the source directly. */
  dsp?: {
    highPass?: CrossoverFilter;
    lowPass?: CrossoverFilter;
    eq: EqBand[];
    gain: number;
    delay: number;
    inverted: boolean;
    /** Transfer of the DSP output (filters, EQ, gain), dB. */
    db: number[];
  };
}

export interface SystemResult {
  layout: AmpLayout;
  /** Amplifier channels of one speaker, low to high. */
  channels: ChannelPlan[];
  /** Passive with a DSP in front: EQ bands on the speaker input. */
  inputEq?: EqBand[];
  ways: WayResult[];
  /** Crossover points as used (defaults filled in), low to high. */
  points: CrossoverFilter[];
  sum: SystemResponse;
  distance: number;
  notes: DesignNote[];
  /** A ready-made crossover board, when one is used. */
  kit?: CrossoverKit;
  /** Expected sum: flat at the reference level, with the box roll-off, dB. */
  target: number[];
  /** Reference level, dB at 2.83 V / 1 m. */
  level: number;
  /** Passive: the whole speaker as the amplifier sees it. */
  totalImpedance?: number[];
  minImpedance?: { value: number; freq: number };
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
): { spl: number[]; impedance: number[]; impedancePhase: number[] } | undefined {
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
  const zc = freq.map((f) => {
    const [lr, lx] = coilImpedance(le, f);
    if (!qms || !qes) return [re + lr, lx] as const;
    const res = (re * qms) / qes;
    const d = qms * (f / fs - fs / f);
    // Re + jωLe + Res / (1 + jd)
    return [re + lr + res / (1 + d * d), lx - (res * d) / (1 + d * d)] as const;
  });
  return {
    spl: freq.map((f) => {
      const x = f / fs;
      const mag = (x * x) / Math.hypot(1 - x * x, x / q);
      return at283 + 20 * Math.log10(mag);
    }),
    impedance: zc.map(([a, b]) => Math.hypot(a, b)),
    impedancePhase: zc.map(([a, b]) => (Math.atan2(b, a) * 180) / Math.PI),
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
  mainImpedancePhase: number[];
  /** Midrange chamber as built (its air volume drives the midrange simulation). */
  chamber?: Chamber;
  /** F3 of the box and the order of its roll-off (2 sealed, 4 vented / radiator). */
  mainF3?: number;
  mainOrder?: number;
  freq: number[];
  box: BoxResult;
  layout: BaffleLayout;
  edgeRadius: number;
}

/** An imported FRD as a half-space response, on its own frequencies. */
function halfSpaceFrd(
  frd: ImportedCurve,
  measured: WayMeasurements['frdBaffle'],
  freq: number[],
  baffle: number[],
): { freq: number[]; db: number[] } {
  if (measured !== 'in-box') return { freq: frd.freq, db: frd.magnitude };
  // On the computation grid, within the FRD's range, so the baffle ripple is exact.
  const lo = frd.freq[0]!;
  const hi = frd.freq.at(-1)!;
  const idx = freq.flatMap((f, i) => (f >= lo && f <= hi ? [i] : []));
  const on = idx.map((i) => freq[i]!);
  const db = resample(frd.freq, frd.magnitude, on);
  return { freq: on, db: db.map((v, k) => v - baffle[idx[k]!]!) };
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
  simZPhase: number[] | undefined,
): BareWay | undefined {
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
  // An FRD measured in this box already holds the baffle: take it back to half-space.
  const frd = meas.frd && halfSpaceFrd(meas.frd, meas.frdBaffle, freq, baffle);
  if (frd && simSpl) {
    const f0 = frd.freq[0]!;
    splice = meas.splice ?? (id === 'main' ? 300 : id === 'mid' ? 200 : Math.max(300, f0 * 1.3));
    half = spliceResponse(freq, simSpl, frd, splice).db;
    source = 'model+frd';
  } else if (frd) {
    half = resample(frd.freq, frd.db, freq);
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
  const zmaMag = zma ? resample(zma.freq, zma.magnitude, freq) : undefined;
  const zmaPhase = zma
    ? zma.phase
      ? resample(zma.freq, zma.phase, freq)
      : // An impedance is minimum phase: rebuild it from the magnitude.
        minimumPhase(
          freq,
          zmaMag!.map((z) => 20 * Math.log10(z)),
        ).map((p) => (p * 180) / Math.PI)
    : undefined;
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
    impedance: zmaMag ?? simZ ?? freq.map(() => NaN),
    impedancePhase: zmaPhase ?? simZPhase ?? freq.map(() => 0),
    impedanceSource: zma ? 'zma' : 'model',
    offset: meas.acousticOffset ?? defaultOffset(id, mech?.depth?.value),
    position,
  };
}

/** Driver impedance as complex numbers. */
/** A way as the sum takes it. Passive: the network replaces the filters. Active: filters, plus the EQ. */
function wayToSignal(w: WayResult, listenY: number, transfer?: Complex[]) {
  const t = transfer ?? w.transfer;
  return {
    db: w.db,
    phase: w.phase,
    ...(t ? { transfer: t } : {}),
    ...(w.network || w.netlist
      ? {
          ...(w.dsp?.highPass ? { highPass: w.dsp.highPass } : {}),
          ...(w.dsp?.lowPass ? { lowPass: w.dsp.lowPass } : {}),
        }
      : {
          ...(w.highPass ? { highPass: w.highPass } : {}),
          ...(w.lowPass ? { lowPass: w.lowPass } : {}),
        }),
    gain: w.gain,
    inverted: w.inverted,
    delay: w.delay,
    position: { x: 0, y: w.position.y - listenY, z: w.offset },
  };
}

/**
 * The sum of a computed speaker with other network transfers (one per way,
 * on the frequencies `idx` of the system grid): what Optimise evaluates.
 */
export function sumWithTransfers(sys: SystemResult, transfers: Complex[][], idx?: number[]) {
  const listenY = sys.ways.at(-1)!.position.y;
  const pick = <T>(a: T[]) => (idx ? idx.map((i) => a[i]!) : a);
  return sumWays(
    pick(sys.sum.freq),
    sys.ways.map((w, k) =>
      wayToSignal({ ...w, db: pick(w.db), phase: pick(w.phase) }, listenY, transfers[k]),
    ),
    sys.distance,
  );
}

export const complexZ = (mag: number[], deg: number[]): Complex[] =>
  mag.map((m, i) =>
    c(m * Math.cos((deg[i]! * Math.PI) / 180), m * Math.sin((deg[i]! * Math.PI) / 180)),
  );

type BareWay = Omit<
  WayResult,
  | 'highPass'
  | 'lowPass'
  | 'gain'
  | 'inverted'
  | 'delay'
  | 'network'
  | 'networkError'
  | 'transfer'
  | 'inputImpedance'
>;

const memo = new Map<string, SystemResult | undefined>();

export function computeSystem(input: SystemInput): SystemResult | undefined {
  const { project } = input;
  const key = JSON.stringify([
    project.main,
    project.ways,
    project.crossover,
    project.filters?.placement,
    project.targets.impedance,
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
  const notes: DesignNote[] = [];
  const say = noteAdder(notes);
  const ways: BareWay[] = [];

  const main = wayResponse(
    'main',
    input,
    input.main,
    project.main ?? {},
    layout.driver,
    input.mainSpl,
    input.mainImpedance,
    input.mainImpedancePhase,
  );
  if (!main) return undefined;
  ways.push(main);

  // Front drivers in the layout are stacked top first: tweeter, then midrange.
  const topFirst = [...extra].reverse();
  for (const way of extra) {
    const state = way.driver ? analyseDriver(way.driver) : undefined;
    let simSpl: number[] | undefined;
    let simZ: number[] | undefined;
    let simZPhase: number[] | undefined;
    const tw = way.role === 'tweeter' && state ? tweeterModel(state.driver, freq) : undefined;
    if (tw) {
      simSpl = tw.spl;
      simZ = tw.impedance;
      simZPhase = tw.impedancePhase;
    } else if (state?.sim) {
      // Tweeter: closed back, as on its datasheet. Midrange: its own chamber as
      // built, or none if its back is closed (measured that way: infinite baffle).
      const free = Math.max(0.05, 50 * state.sim.vas);
      const vb =
        way.role === 'mid'
          ? way.driver?.back === 'closed'
            ? free
            : (input.chamber?.volume ?? midChamber(way))
          : free;
      const r = simulate(state.sim, { kind: 'sealed', vb }, { freqs: freq });
      simSpl = r.spl;
      simZ = r.impedance;
      simZPhase = r.impedancePhase;
    }
    const position = layout.fronts[topFirst.indexOf(way)] ?? layout.driver;
    const w = wayResponse(way.role, input, state, way, position, simSpl, simZ, simZPhase);
    if (!w) {
      say.error(`${WAY_LABELS[way.role]}: choose a driver with complete data or import its FRD.`);
      continue;
    }
    if (w.source === 'model') {
      say.info(
        `${WAY_LABELS[way.role]}: no FRD imported, the curve is the piston model (no breakup, no dome resonance). Import the manufacturer's FRD for a real result.`,
      );
    }
    ways.push(w);
  }
  if (main.source === 'model' && ways.length > 1) {
    say.info(
      "Woofer: no FRD imported, above the piston limit the curve ignores cone breakup. Import the manufacturer's FRD.",
    );
  }

  const choice: CrossoverChoice = project.crossover ?? { mode: 'active', points: [] };

  // Rear of the drivers (DESIGN.md, section 10.12).
  for (const way of extra) {
    const d = way.driver;
    if (!d) continue;
    if (way.role === 'tweeter' && d.back === 'open') {
      say.warning(
        `${d.brand} ${d.model} has an open back: give it its own small sealed chamber (see its datasheet), never the woofer's box${extra.some((w) => w.role === 'mid') ? ' or the midrange chamber' : ''}.`,
      );
    }
    if (way.role === 'tweeter' && d.back === undefined) {
      say.info(
        `${d.brand} ${d.model}: closed back assumed (most dome tweeters); check its datasheet.`,
      );
    }
    if (way.role === 'mid' && d.back === 'closed') {
      say.info(`${d.brand} ${d.model} has a closed back: it needs no chamber in the box.`);
    }
  }
  const passive = choice.mode === 'passive';
  // Passive with a DSP in front (EQ only), or bi-amped (woofer on the DSP): the
  // DSP can lift the bass, so the level reference is the active one.
  const biamp = passive && !!choice.biamp && ways.length === 3 && !choice.kit;
  const dspFront = passive && !biamp && (choice.dspEq ?? 0) > 0;
  const dspLifts = biamp || dspFront;
  if (passive && choice.biamp && !biamp) {
    say.warning(
      ways.length !== 3
        ? 'Bi-amping splits a three-way speaker (woofer on the DSP, midrange and tweeter passive); with two ways it would be the fully active crossover.'
        : 'Bi-amping is not available with a ready-made board.',
    );
  }
  // Floor of the finished speaker: 80 % of its rated impedance (IEC 60268-5).
  const zTarget = targetImpedance(project);
  // A passive network cannot raise the woofer's impedance without burning power
  // in a series resistor: past what the woofer allows, keep the curve instead.
  const wooferRating = project.driver?.electrical.zNominal?.value;
  let zFloor = zTarget ? 0.8 * zTarget : undefined;
  if (passive && zTarget && wooferRating && zTarget > wooferRating) {
    zFloor = 0.8 * wooferRating;
    say.warning(
      `A ${wooferRating} Ω woofer cannot make a ${zTarget} Ω speaker with a passive crossover (only a series resistor would, wasting power): the crossover keeps ${wooferRating} Ω. Pick ${zTarget} Ω drivers for a ${zTarget} Ω speaker.`,
    );
  }
  const goal: CrossoverGoal = choice.goal ?? 'precision';
  // Passive: 12 dB/oct by default (fewer, cheaper parts); active: 24 dB/oct.
  const defaults = defaultPoints(ways).map((d) => (passive ? { ...d, order: 2 } : d));
  // A ready-made board sets its own points (DESIGN.md, section 10.15).
  const kitAsked = passive && !choice.custom ? kitById(choice.kit) : undefined;
  const kit = kitAsked && kitAsked.ways === ways.length ? kitAsked : undefined;
  if (kitAsked && !kit) {
    say.error(
      `${kitAsked.brand} ${kitAsked.model} is a ${kitAsked.ways}-way board: it does not fit this speaker.`,
    );
  }
  const points: CrossoverFilter[] = kit
    ? kit.points.map((p) => ({ ...p }))
    : defaults.map((d, i) => {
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

  // Midrange chamber: does it fit, and where is its first standing wave?
  const ch = input.chamber;
  if (ch) {
    if (!ch.fits) say.error(`Midrange chamber: ${ch.reason ?? 'it does not fit.'}`);
    else if (ch.reason) say.warning(`Midrange chamber: ${ch.reason}`);
    const lo = points[0]?.freq ?? 300;
    const hi = points[1]?.freq ?? 3000;
    say.info(
      ch.resonance > lo / 1.5 && ch.resonance < hi * 1.5
        ? `Midrange chamber: its first standing wave (${Math.round(ch.resonance)} Hz) falls in the midrange band; fill it loosely with wool or polyester fibre, not packed.`
        : `Midrange chamber: line its walls with wool or felt (first standing wave ${Math.round(ch.resonance)} Hz, outside the midrange band).`,
    );
  }

  // Baffle step: the expected curve keeps the share the placement leaves in
  // (near a wall, half: the wall gives the rest back), like single-driver filters.
  const k = COMPENSATION[project.filters?.placement ?? 'wall'];
  const mainBaffle = baffleCorrection(freq, {
    width: input.box.external.width,
    height: input.box.external.height,
    x: layout.driver.x,
    y: layout.driver.y,
    edgeRadius: input.edgeRadius,
  });
  const stepPart = baffleStep(freq, mainBaffle).map((s) => (1 - k) * s);
  // Custom passive crossover: the target profile and level offset the user
  // chose shape what the sum aims at (CUSTOM_CROSSOVER.md, section 7).
  const profile = passive && !biamp ? choice.custom?.target : undefined;
  const profileDb = profile ? targetProfileDb(profile, freq) : freq.map(() => 0);
  const shapePart = stepPart.map((s, i) => s + profileDb[i]!);

  // Level reference. Active: the woofer just below the first point; the DSP
  // lifts the bass to it. Passive: a network can only take level away, so the
  // reference is where the woofer is lowest in its passband, just above the box
  // roll-off, and everything else comes down to it.
  const f1 = points[0]?.freq ?? 1000;
  const f3 = input.main.sim ? Math.max(150, 3 * input.main.sim.fs) : 200;
  const lfLo = Math.max(60, 1.5 * (input.mainF3 ?? 50));
  const lfHi = Math.max(lfLo * 1.5, Math.min(2.5 * lfLo, f1 / 4));
  const ref =
    passive && !dspLifts
      ? meanOver(freq, main.db, lfLo, lfHi) - meanOver(freq, stepPart, lfLo, lfHi)
      : meanOver(freq, main.db, f1 / 4, f1 / 1.6) - meanOver(freq, stepPart, f1 / 4, f1 / 1.6);
  const lowEnd = (f: number) =>
    input.mainF3 ? butterworthHighPassDb(f, input.mainF3, input.mainOrder ?? 2) : 0;
  // The expected sum: flat at the reference, the share of the baffle step the
  // placement leaves in, and the box roll-off.
  const expected = freq.map((f, i) => ref + shapePart[i]! + lowEnd(f));
  const listenY = ways.at(-1)!.position.y;
  const autoGains: number[] = [];
  const full: WayResult[] = ways.map((w, i) => {
    const lo = points[i - 1];
    const hi = points[i];
    const band = [lo ? lo.freq * 1.6 : 200, hi ? hi.freq / 1.6 : lo ? lo.freq * 4 : 2000];
    const level = meanOver(freq, w.db, band[0]!, Math.min(band[1]!, 16000));
    const autoGain = i === 0 ? 0 : Math.round((ref - level) * 2) / 2;
    autoGains[i] = autoGain;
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
  const signals = (ws: WayResult[]) => ws.map((w) => wayToSignal(w, listenY));

  // Active: each DSP output gets parametric EQ bands fitted to what its way
  // should give: the expected curve through its crossover filters, at its
  // automatic level (a level the user sets on top stays theirs). Above what the
  // curve can be trusted (the piston limit without an FRD) the EQ stays flat;
  // the stop bands are weighted lightly so no band boosts what a filter cuts
  // (DESIGN.md, section 10.9).
  const eqBands = (passive && !biamp) || choice.baffleEq === false ? 0 : (choice.eqBands ?? 5);
  const eqCandidates: ({ bands: EqBand[]; transfer: Complex[] } | undefined)[] = [];
  if (eqBands > 0 && full.length > 1) {
    full.forEach((w, i) => {
      // Bi-amped: only the woofer has its own DSP output.
      if (biamp && i > 0) return;
      const trusted = w.source === 'model' ? (w.driver?.pistonLimit ?? 20000) : 20000;
      const lo = w.highPass ? w.highPass.freq / 1.5 : Math.max(40, 1.5 * (input.mainF3 ?? 30));
      const hi = Math.min(w.lowPass ? w.lowPass.freq * 1.5 : 20000, trusted, 20000);
      if (hi <= lo * 1.2) return;
      const shape = (f: number) => {
        let t = c(1);
        if (w.highPass) t = mul(t, filterAt('hp', w.highPass, f));
        if (w.lowPass) t = mul(t, filterAt('lp', w.lowPass, f));
        return 20 * Math.log10(abs(t) || 1e-12);
      };
      const target = freq.map(
        (f, k) => ref - autoGains[i]! + stepPart[k]! + shape(f) + (i === 0 ? lowEnd(f) : 0),
      );
      const filtered = w.db.map((v, k) => v + shape(freq[k]!));
      const stopLo = w.highPass ? w.highPass.freq / 4 : lo;
      const stopHi = Math.min(w.lowPass ? w.lowPass.freq * 4 : hi, trusted);
      const weight = freq.map((f) =>
        f >= lo && f <= hi ? 1 : f >= stopLo && f <= stopHi ? 0.3 : 0,
      );
      const fit = fitEq(freq, filtered, target, weight, {
        bands: eqBands,
        maxBoost: choice.eqBoost ?? 6,
        fMin: lo,
        fMax: hi,
        flatAbove: hi,
      });
      if (fit.bands.length && fit.errorAfter < fit.errorBefore - 0.2) {
        fit.bands.sort((a, b) => a.freq - b.freq);
        const qs = fit.bands.map((b) => biquad(b));
        eqCandidates[i] = {
          bands: fit.bands,
          transfer: freq.map((f) => qs.reduce((h, q) => mul(h, biquadAt(q, f)), c(1))),
        };
      }
    });
  }

  let totalImpedance: number[] | undefined;
  // A hand-edited network replaces the calculated one (CUSTOM_CROSSOVER.md).
  // A circuit without ways is the calculated network with the custom target
  // (Recalculate asks for it).
  const custom = passive && !biamp && choice.custom?.ways.length ? choice.custom : undefined;
  if (custom) {
    const zins: Complex[][] = [];
    full.forEach((w, i) => {
      // A copy: the computation marks tolerances on the parts.
      const netlist = structuredClone(custom.ways[i] ?? blankCircuit());
      const issues = checkNetlist(netlist);
      const r = issues.length
        ? undefined
        : solveNetlist(netlist, freq, complexZ(w.impedance, w.impedancePhase));
      if (!r) {
        say.error(
          `${WAY_LABELS[w.id]}: the custom crossover cannot be simulated. ${issues.map((x) => x.message).join(' ')}`,
        );
        full[i] = {
          ...w,
          gain: 0,
          delay: 0,
          netlist,
          transfer: freq.map(() => c(1e-6)),
          inputImpedance: freq.map(() => NaN),
        };
        return;
      }
      full[i] = {
        ...w,
        gain: 0,
        delay: 0,
        netlist,
        transfer: r.h,
        inputImpedance: r.zin.map((z) => abs(z)),
      };
      zins.push(r.zin);
    });
    if (zins.length) totalImpedance = parallelImpedance(zins).map((z) => abs(z));
    const board = /^board:(.+)$/.exec(custom.basedOn)?.[1];
    const from = board ? kitById(board) : undefined;
    say.info(
      from
        ? `Custom crossover, based on the ${from.brand} ${from.model} board: its part values are modelled from its description, not published.`
        : 'Custom crossover: the network is yours, simulated with the drivers in the box.',
    );
  } else if (kit) {
    // The board as it is: no fitting, no stock values to choose.
    const ratings = [
      kit.impedance.woofer,
      ...(kit.ways === 3 ? [kit.impedance.mid ?? kit.impedance.woofer] : []),
      kit.impedance.tweeter,
    ];
    full.forEach((w, i) => {
      const load = kitLoad(ratings[i]!, w.driver?.driver.electrical.zNominal?.value);
      const zLoad = complexZ(w.impedance, w.impedancePhase);
      let ladder = kitLadder(kit, i, load);
      if (i > 0) {
        // The board has no level adjustment: an L-pad after it on a louder way.
        const hp = kit.points[i - 1]!.freq;
        const lp = kit.points[i]?.freq;
        const level = ref + (choice.gains?.[i] ?? 0);
        const pad = kitPad({
          ladder,
          freqs: freq,
          driverDb: w.db,
          load: zLoad,
          target: freq.map((_, k) => level + shapePart[k]!),
          band: [hp * 1.5, lp ? lp / 1.5 : 16000],
          rating: load,
        });
        ladder = pad.ladder;
        if (pad.padDb > 0) {
          say.info(
            `${WAY_LABELS[w.id]}: ${pad.padDb.toFixed(1)} dB louder than the woofer: an L-pad of two stock resistors goes between the board output and the driver (parts list).`,
          );
        }
      }
      const r = ladderResponse(ladder, freq, zLoad);
      full[i] = {
        ...w,
        gain: 0,
        delay: 0,
        network: ladder,
        transfer: r.h,
        inputImpedance: r.zin.map((z) => abs(z)),
      };
      const rated = w.driver?.driver.electrical.zNominal?.value;
      if (rated && rated !== load) {
        say.warning(
          `${WAY_LABELS[w.id]}: the board's section is for ${load} Ω, the driver is ${rated} Ω: its crossover point moves.`,
        );
      }
    });
    totalImpedance = parallelImpedance(
      full.map(
        (w) => ladderResponse(w.network!, freq, complexZ(w.impedance, w.impedancePhase)).zin,
      ),
    ).map((z) => abs(z));
    say.info(
      `Ready-made board ${kit.brand} ${kit.model}: modelled as a textbook network for a resistive load (${kit.note}) and simulated with the real drivers.`,
    );
  } else if (passive) {
    // Each way: a ladder fitted to its acoustic target (DESIGN.md, section 10.11).
    full.forEach((w, i) => {
      // Bi-amped: the woofer is on its own DSP output; the midrange's high-pass
      // is in the DSP too, its network only does the low-pass.
      if (biamp && i === 0) return;
      const dspHp = biamp && i === 1 ? w.highPass : undefined;
      const re = w.driver?.sim?.re ?? w.driver?.driver.ts.re?.value;
      const le = w.driver?.sim?.le ?? w.driver?.driver.ts.le?.value;
      const zobel =
        i === 0 && w.lowPass && choice.zobel !== false && re && le
          ? designZobel(re, le)
          : undefined;
      const way = designPassiveWay({
        freqs: freq,
        driverDb: dspHp
          ? w.db.map((v, k) => v + 20 * Math.log10(abs(filterAt('hp', dspHp, freq[k]!)) || 1e-12))
          : w.db,
        load: complexZ(w.impedance, w.impedancePhase),
        ...(w.highPass && !dspHp ? { highPass: w.highPass } : {}),
        ...(w.lowPass ? { lowPass: w.lowPass } : {}),
        targetLevel: ref + (choice.gains?.[i] ?? 0),
        targetShape: shapePart,
        allowPad: i > 0,
        ...(zFloor ? { minImpedance: zFloor } : {}),
        core: choice.coil ?? 'air',
        ...(zobel ? { zobel } : {}),
        // A DSP in front corrects the baffle step without losing sensitivity.
        ...(i === 0 && (choice.baffleStep ?? !dspFront) ? { baffleStep: true } : {}),
        bandLow: dspHp ? dspHp.freq / 2 : f3,
        goal,
      });
      full[i] = {
        ...w,
        gain: 0,
        delay: 0,
        ...(dspHp ? { dsp: { highPass: dspHp } } : {}),
        network: way.ladder,
        networkError: way.error,
        networkCost: way.cost,
        transfer: way.h,
        inputImpedance: way.zin.map((z) => abs(z)),
      };
      if (w.impedanceSource === 'model' && !w.impedance.every(Number.isFinite)) {
        say.warning(`${WAY_LABELS[w.id]}: no impedance, import its ZMA.`);
      }
    });
    // Then the whole speaker: polarity first, then each part may move to a
    // neighbouring stock value if the sum gets closer to the expected curve,
    // never taking a branch's load below 90 % of its driver's lowest impedance.
    const loads = full.map((w) => complexZ(w.impedance, w.impedancePhase));
    const floors = loads.map((l) => 0.9 * Math.min(...l.map((z) => abs(z))));
    const lowest = (zin: Complex[]) =>
      Math.min(...zin.filter((_, i) => freq[i]! >= 20).map((z) => abs(z)));
    const flatness = () => {
      const s = sumWays(freq, signals(full), choice.distance ?? 2);
      let e = 0;
      let n = 0;
      s.db.forEach((v, i) => {
        if (freq[i]! < f3 || freq[i]! > 15000) return;
        e += (v - expected[i]!) ** 2;
        n++;
      });
      return Math.sqrt(e / (n || 1));
    };
    for (let i = 1; i < full.length; i++) {
      if (choice.inverted?.[i] !== undefined) continue;
      const before = flatness();
      full[i]!.inverted = true;
      if (flatness() >= before) full[i]!.inverted = false;
    }
    // Cost goal: the price counts too, in the cheap value series.
    const stock = goal === 'cost' ? CHEAP_STOCK : STOCK;
    // The speaker as the amplifier sees it must stay above its floor.
    const branches = full.map((w, i) =>
      w.network ? ladderResponse(w.network, freq, loads[i]!).zin : undefined,
    );
    const lowestTotal = () =>
      lowest(parallelImpedance(branches.filter((b): b is Complex[] => !!b)));
    const total = () =>
      flatness() +
      costWeight(goal) * full.reduce((s, w) => s + (w.network ? ladderCost(w.network) : 0), 0) +
      (zFloor ? 20 * Math.max(0, zFloor - lowestTotal()) ** 2 : 0);
    let score = total();
    for (let pass = 0; pass < 3; pass++) {
      let changed = false;
      full.forEach((w, k) => {
        if (!w.network) return;
        for (const e of w.network.elements) {
          if (e.role === 'zobel') continue;
          for (const p of e.parts) {
            const list = stock[p.kind];
            const at = list.indexOf(p.value);
            for (const j of [at - 1, at + 1]) {
              if (at < 0 || j < 0 || j >= list.length) continue;
              const old = p.value;
              const oldCore = p.core;
              p.value = list[j]!;
              if (p.kind === 'L') p.core = coilCoreFor(goal, p.value, w.network!.core);
              const r = ladderResponse(w.network!, freq, loads[k]!);
              const prev = w.transfer;
              const prevZ = branches[k]!;
              w.transfer = r.h;
              branches[k] = r.zin;
              const sc = total();
              const zOk =
                lowest(r.zin) >= floors[k]! || lowest(r.zin) >= Math.min(...w.inputImpedance!);
              if (zOk && sc < score - 1e-4) {
                score = sc;
                changed = true;
                w.inputImpedance = r.zin.map((z) => abs(z));
              } else {
                p.value = old;
                if (oldCore) p.core = oldCore;
                else delete p.core;
                w.transfer = prev!;
                branches[k] = prevZ;
              }
            }
          }
        }
      });
      if (!changed) break;
    }
    const zt = parallelImpedance(
      full.flatMap((w) =>
        w.network
          ? [ladderResponse(w.network, freq, complexZ(w.impedance, w.impedancePhase)).zin]
          : [],
      ),
    ).map((z) => abs(z));
    totalImpedance = zt;
  }

  // Every passive way is simulated through its netlist (CUSTOM_CROSSOVER.md,
  // section 5): the same circuit as the ladder, solved by nodal analysis.
  if (!custom && full.some((w) => w.network)) {
    const zins: Complex[][] = [];
    full.forEach((w, i) => {
      if (!w.network) return;
      const netlist = ladderToNetlist(w.network);
      const r = solveNetlist(netlist, freq, complexZ(w.impedance, w.impedancePhase));
      if (!r) return;
      full[i] = { ...w, netlist, transfer: r.h, inputImpedance: r.zin.map((z) => abs(z)) };
      zins.push(r.zin);
    });
    if (zins.length) totalImpedance = parallelImpedance(zins).map((z) => abs(z));
  }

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
  // Each way's EQ matches its own target, but the ways overlap around the
  // crossover points: keep the set of EQs, and the polarities left to the
  // tool, whose sum is closest to the expected curve (150 Hz to 15 kHz).
  const eqSearch = eqCandidates.some(Boolean);
  if (eqSearch) {
    const inBand = freq.map((f) => f >= 150 && f <= 15000);
    const deviation = (ws: WayResult[]) => {
      const s = sumWays(freq, signals(ws), distance);
      let e = 0;
      let n = 0;
      s.db.forEach((v, k) => {
        if (!inBand[k]) return;
        e += (v - expected[k]!) ** 2;
        n++;
      });
      return e / (n || 1);
    };
    let best = { ws: full, e: deviation(full) };
    const free = full.flatMap((_, i) => (i > 0 && choice.inverted?.[i] === undefined ? [i] : []));
    for (let mask = 0; mask < 1 << full.length; mask++) {
      if (full.some((_, i) => mask & (1 << i) && !eqCandidates[i])) continue;
      for (let flips = 0; flips < 1 << free.length; flips++) {
        const ws = full.map((w, i) => {
          const eq = mask & (1 << i) ? eqCandidates[i] : undefined;
          const at = free.indexOf(i);
          const inverted = at >= 0 ? !!(flips & (1 << at)) : w.inverted;
          return eq ? { ...w, eq: eq.bands, transfer: eq.transfer, inverted } : { ...w, inverted };
        });
        const e = deviation(ws);
        if (e < best.e - 1e-3) best = { ws, e };
      }
    }
    best.ws.forEach((w, i) => (full[i] = w));
  }
  // Polarity left to the tool: keep whichever sums flatter.
  for (let i = 1; i < full.length && !eqSearch; i++) {
    if (choice.inverted?.[i] !== undefined) continue;
    const flipped = full.map((w, k) => (k === i ? { ...w, inverted: true } : w));
    if (roughness(flipped) < roughness(full)) full[i] = flipped[i]!;
  }
  // Passive with a DSP in front: EQ bands on the speaker input, fitted on the
  // sum and applied to every way (DESIGN.md, section 10.18).
  let inputEq: EqBand[] | undefined;
  let inputH: Complex[] | undefined;
  if (dspFront) {
    const before = sumWays(freq, signals(full), distance);
    const top = full.at(-1)!;
    const trusted = top.source === 'model' ? (top.driver?.pistonLimit ?? 20000) : 20000;
    const lo = Math.max(40, 1.5 * (input.mainF3 ?? 30));
    const hi = Math.min(15000, trusted);
    const fit = fitEq(
      freq,
      before.db,
      expected,
      freq.map((f) => (f >= lo && f <= hi ? 1 : 0)),
      { bands: choice.dspEq!, maxBoost: choice.eqBoost ?? 6, fMin: lo, fMax: hi, flatAbove: hi },
    );
    if (fit.bands.length && fit.errorAfter < fit.errorBefore - 0.2) {
      fit.bands.sort((a, b) => a.freq - b.freq);
      const qs = fit.bands.map((b) => biquad(b));
      const h = freq.map((f) => qs.reduce((acc, q) => mul(acc, biquadAt(q, f)), c(1)));
      inputEq = fit.bands;
      inputH = h;
      full.forEach((w, i) => {
        full[i] = {
          ...w,
          transfer: (w.transfer ?? freq.map(() => c(1))).map((t, k) => mul(t, h[k]!)),
        };
      });
    }
  }
  const sum = sumWays(freq, signals(full), distance);
  if (custom) {
    // Continuous changes (box, positions, port) never rewrite the circuit; say
    // when the sum has drifted from its target (section 8).
    let off = 0;
    sum.db.forEach((v, i) => {
      if (freq[i]! >= 200 && freq[i]! <= 15000 && Number.isFinite(v)) {
        off = Math.max(off, Math.abs(v - expected[i]!));
      }
    });
    if (off > 2) {
      say.warning(
        `The custom crossover no longer matches the target: the sum is up to ${off.toFixed(1)} dB off between 200 Hz and 15 kHz. Optimise or recalculate it (Customise tab).`,
      );
    }
  }

  // Passive: how loose may each part be? The loosest stock tolerance for
  // which neither extreme moves the sum by more than 0.5 dB (150 Hz – 15 kHz).
  if (passive && !kit) {
    const band = freq.map((f) => f >= 150 && f <= 15000);
    const loads = full.map((w) => complexZ(w.impedance, w.impedancePhase));
    const shift = () => {
      const s = sumWays(freq, signals(full), distance);
      let m = 0;
      s.db.forEach((v, i) => {
        if (band[i]) m = Math.max(m, Math.abs(v - sum.db[i]!));
      });
      return m;
    };
    full.forEach((w, k) => {
      if (!w.network) {
        // Custom: the same test on the way's netlist.
        const net = custom ? w.netlist : undefined;
        if (!net || checkNetlist(net).length) return;
        const base = w.transfer!;
        for (const p of net.parts) {
          const v = p.value;
          let ok = TOLERANCES.at(-1)!;
          for (const t of TOLERANCES) {
            let worst = 0;
            for (const sgn of [1, -1]) {
              p.value = v * (1 + sgn * t);
              const h = solveNetlist(net, freq, loads[k]!)?.h ?? base;
              w.transfer = inputH ? h.map((x, j) => mul(x, inputH![j]!)) : h;
              worst = Math.max(worst, shift());
            }
            p.value = v;
            w.transfer = base;
            if (worst <= 0.5) {
              ok = t;
              break;
            }
          }
          p.tolerance = ok;
        }
        return;
      }
      const base = w.transfer!;
      for (const e of w.network.elements) {
        for (const p of e.parts) {
          const v = p.value;
          let ok = TOLERANCES.at(-1)!;
          for (const t of TOLERANCES) {
            let worst = 0;
            for (const sgn of [1, -1]) {
              p.value = v * (1 + sgn * t);
              const h = ladderResponse(w.network!, freq, loads[k]!).h;
              w.transfer = inputH ? h.map((x, j) => mul(x, inputH![j]!)) : h;
              worst = Math.max(worst, shift());
            }
            p.value = v;
            w.transfer = base;
            if (worst <= 0.5) {
              ok = t;
              break;
            }
          }
          p.tolerance = ok;
        }
      }
    });
  }

  // A deep notch near a crossover point usually means a polarity or a delay to change.
  for (const p of points) {
    const near = sum.db.filter((_, i) => freq[i]! > p.freq / 1.5 && freq[i]! < p.freq * 1.5);
    const around = meanOver(freq, sum.db, p.freq / 3, p.freq * 3);
    if (Math.min(...near) < around - 6) {
      say.warning(
        `Dip near the ${Math.round(p.freq)} Hz crossover: try another polarity, a delay on one way, or another crossover frequency.`,
      );
    }
  }
  // What the crossover should give: each way's slope at the reference level,
  // the sum flat down to the box roll-off.
  const target = expected;
  full.forEach((w, i) => {
    const offset = passive ? (choice.gains?.[i] ?? 0) : 0;
    w.targetDb = freq.map((f) => {
      let t = c(1);
      if (w.highPass) t = mul(t, filterAt('hp', w.highPass, f));
      if (w.lowPass) t = mul(t, filterAt('lp', w.lowPass, f));
      return (
        ref +
        offset +
        shapePart[freq.indexOf(f)]! +
        20 * Math.log10(abs(t)) +
        (i === 0 ? lowEnd(f) : 0)
      );
    });
    w.filterDb = freq.map((f, k) => {
      let t = w.transfer ? w.transfer[k]! : c(1);
      const net = w.network || w.netlist;
      if (net && w.dsp?.highPass) t = mul(t, filterAt('hp', w.dsp.highPass, f));
      if (!net) {
        if (w.highPass) t = mul(t, filterAt('hp', w.highPass, f));
        if (w.lowPass) t = mul(t, filterAt('lp', w.lowPass, f));
      }
      return 20 * Math.log10(abs(t) || 1e-12) + w.gain;
    });
  });
  // The amplifier channels of one speaker and what feeds them.
  const dspOf = (w: WayResult): NonNullable<ChannelPlan['dsp']> => ({
    ...(w.highPass ? { highPass: w.highPass } : {}),
    ...(w.lowPass ? { lowPass: w.lowPass } : {}),
    eq: w.eq ?? [],
    gain: w.gain,
    delay: w.delay,
    inverted: w.inverted,
    db: w.filterDb!,
  });
  const flat = freq.map(() => 0);
  const channels: ChannelPlan[] = [];
  if (!passive) {
    full.forEach((w, i) =>
      channels.push({
        label: WAY_LABELS[w.id],
        ways: [i],
        passive: false,
        impedance: w.impedance,
        dsp: dspOf(w),
      }),
    );
  } else if (biamp) {
    const woofer = full[0]!;
    channels.push({
      label: WAY_LABELS[woofer.id],
      ways: [0],
      passive: false,
      impedance: woofer.impedance,
      dsp: dspOf(woofer),
    });
    const hp = full[1]!.dsp?.highPass;
    channels.push({
      label: `${WAY_LABELS.mid} + ${WAY_LABELS.tweeter}`,
      ways: [1, 2],
      passive: true,
      impedance: totalImpedance ?? flat,
      dsp: {
        ...(hp ? { highPass: hp } : {}),
        eq: [],
        gain: 0,
        delay: 0,
        inverted: false,
        db: hp ? freq.map((f) => 20 * Math.log10(abs(filterAt('hp', hp, f)) || 1e-12)) : flat,
      },
    });
  } else {
    channels.push({
      label: 'Speaker',
      ways: full.map((_, i) => i),
      passive: true,
      impedance: totalImpedance ?? flat,
      ...(dspFront
        ? {
            dsp: {
              eq: inputEq ?? [],
              gain: 0,
              delay: 0,
              inverted: false,
              db: inputH ? inputH.map((x) => 20 * Math.log10(abs(x) || 1e-12)) : flat,
            },
          }
        : {}),
    });
  }
  const out: SystemResult = {
    layout: !passive ? 'active' : biamp ? 'biamp' : dspFront ? 'dsp-passive' : 'passive',
    channels,
    ...(inputEq ? { inputEq } : {}),
    ways: full,
    points,
    sum,
    distance,
    notes,
    target,
    level: ref,
    ...(kit ? { kit } : {}),
  };
  if (totalImpedance) {
    // Lowest point in the audible band (20 Hz – 20 kHz).
    let at = freq.findIndex((f) => f >= 20);
    totalImpedance.forEach((z, i) => {
      if (freq[i]! >= 20 && freq[i]! <= 20000 && z < totalImpedance![at]!) at = i;
    });
    out.totalImpedance = totalImpedance;
    out.minImpedance = { value: totalImpedance[at]!, freq: freq[at]! };
    const floor = zFloor ?? 3.2;
    if (out.minImpedance.value < floor - 0.05) {
      say.warning(
        `The speaker falls to ${out.minImpedance.value.toFixed(1)} Ω near ${Math.round(out.minImpedance.freq)} Hz, below ${floor.toFixed(1)} Ω (80 % of ${zTarget ?? 4} Ω): a driver of higher impedance, a higher crossover point or a smaller tweeter pad would help.`,
      );
    }
  }
  return out;
}

export interface CrossoverPart {
  /** L1, C2, R3… numbered across the speaker. */
  ref: string;
  /** Index of the way in `SystemResult.ways`. */
  way: number;
  /** Id of the part in the way's netlist. */
  id: string;
  part: NetPart;
  role: ElementRole;
  /** Catalogue type (CUSTOM_CROSSOVER.md, section 4). */
  type: PartTypeId;
  spec: string;
  /** Coil DCR or capacitor ESR, Ω. */
  loss: number;
  /** Indicative price, €. */
  price: number;
  /** Tolerance the part needs (0.05 = ±5 %). */
  tolerance: number;
  /** Not a stock value of its type: the nearest one, and a closer pair when there is one. */
  special?: { nearest: number; pair?: StockPair };
  /** At the target level (CUSTOM_CROSSOVER.md, section 5), when the drive is known. */
  stress?: PartStress;
  /** The stress exceeds the part's rating. */
  overload?: string;
}

/**
 * What the amplifier puts on each way at the target level: the average voltage
 * of the channel driving it (DESIGN.md, section 10.17) and its peaks, a sine at
 * the peak power.
 */
export function wayDrives(sys: SystemResult, amp: AmpPower | undefined): (WayDrive | undefined)[] {
  return sys.ways.map((_, i) => {
    const c = sys.channels.findIndex((ch) => ch.ways.includes(i));
    const ch = amp?.channels[c];
    if (!ch || !amp) return undefined;
    return { vAvg: ch.voltage, vPeak: ch.voltage * 10 ** (amp.headroom / 20) * Math.SQRT2 };
  });
}

/** Parts list of a passive crossover, numbered from the woofer up (one speaker). */
export function crossoverParts(sys: SystemResult, amp?: AmpPower): CrossoverPart[] {
  // A ready-made board is bought whole: only the parts added to it (L-pads) are listed.
  const added = (role: ElementRole) => !sys.kit || role === 'pad';
  const count: Record<string, number> = { L: 0, C: 0, R: 0 };
  const drives = wayDrives(sys, amp);
  const out: CrossoverPart[] = [];
  sys.ways.forEach((w, k) => {
    const stress =
      w.netlist && drives[k] && !checkNetlist(w.netlist).length
        ? netlistStress(
            w.netlist,
            sys.sum.freq,
            complexZ(w.impedance, w.impedancePhase),
            drives[k]!,
          )
        : undefined;
    const entry = (
      p: NetPart,
      id: string,
      ref: string,
      role: ElementRole,
      type: PartTypeId,
      loss: number,
    ) => {
      const t = PART_TYPES[type];
      let spec = t.label;
      if (p.kind === 'L') spec += ` (about ${loss.toFixed(2)} Ω DC)`;
      else if (p.kind === 'C') spec += `, ${t.volts} V or more`;
      else if (role === 'pad') spec += ' (level)';
      const st = stress?.[id];
      let overload: string | undefined;
      if (st && t.watts && st.power > t.watts) {
        overload = `dissipates about ${st.power.toFixed(1)} W, more than its ${t.watts} W`;
      } else if (st && t.volts && st.voltagePeak > t.volts) {
        overload = `sees ${st.voltagePeak.toFixed(0)} V peaks, more than its ${t.volts} V`;
      }
      const stocked = p.value > 0 && isStock(type, p.value);
      const pair = stocked || p.value <= 0 ? undefined : stockPair(type, p.value);
      out.push({
        ref,
        id,
        way: k,
        part: p,
        role,
        type,
        spec,
        loss,
        price: PART_TYPES[type].price(p.value),
        tolerance: p.tolerance ?? 0.05,
        ...(stocked
          ? {}
          : { special: { nearest: nearestStock(type, p.value), ...(pair ? { pair } : {}) } }),
        ...(st ? { stress: st } : {}),
        ...(overload ? { overload } : {}),
      });
    };
    if (!w.network && w.netlist) {
      // Custom: the netlist itself, labelled by the user's editor.
      for (const p of w.netlist.parts) {
        const block = w.netlist.blocks.find((b) => b.parts.includes(p.id));
        const role: ElementRole =
          block?.role === 'pad' || block?.role === 'zobel' || block?.role === 'baffle'
            ? block.role
            : 'filter';
        const label = (p as { label?: string }).label || p.id;
        entry(p, p.id, label, role, netPartType(p), partLoss(p));
      }
      return;
    }
    // Netlist ids follow the ladder, numbered by kind within the way.
    const inWay: Record<string, number> = { L: 0, C: 0, R: 0 };
    for (const e of w.network?.elements ?? []) {
      for (const p of e.parts) {
        const id = `${p.kind}${++inWay[p.kind]!}`;
        if (!added(e.role)) continue;
        count[p.kind]!++;
        const type = typeOfPart(p, p.core ?? w.network?.core ?? 'air');
        entry(p, id, `${p.kind}${count[p.kind]}`, e.role, type, typeLoss(type, p.value));
      }
    }
  });
  return out;
}
