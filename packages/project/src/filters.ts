import {
  logspace,
  biquad,
  butterworthHighPassDb,
  designBsc,
  designZobel,
  eqResponse,
  fitEq,
  passiveResponse,
  spread,
  coilResistance,
  voltageForPower,
  type Biquad,
  type Candidate,
  type CoilCore,
  type EqBand,
  type PassiveNetwork,
  type SimDriver,
} from '@boxwright/engine';
import { noteAdder, type DesignNote } from './notes.ts';
import type { FilterChoice } from './types.ts';

/** Volume of the electronics when they go inside the box, m³ (typical boards). */
export const ELECTRONICS_VOLUME = { digital: 0.0004, passive: 0.00015, none: 0.0001 } as const;

export const DEFAULT_FILTERS: FilterChoice = { mode: 'none', electronics: 'outside' };

export interface DigitalFilters {
  /** Fixed high-pass (subsonic), not counted in the adjustable bands. */
  highPass?: EqBand;
  /** Fitted bands, in DSP-ready values. */
  bands: EqBand[];
  /** Input gain that keeps the EQ below 0 dBFS, dB (≤ 0). */
  preamp: number;
  sampleRate: number;
  coefficients: Biquad[];
  targetF3: number;
  naturalF3?: number;
}

export interface PassivePart {
  ref: string;
  kind: 'inductor' | 'resistor' | 'capacitor';
  /** SI value. */
  value: number;
  spec: string;
}

export interface PassiveFilters {
  network: PassiveNetwork;
  parts: PassivePart[];
  /** Level lost in the treble, dB (positive). */
  loss: number;
}

export interface FilterResult {
  mode: 'digital' | 'passive';
  /** Gain added by the filters, dB, on the response grid (digital: without preamp). */
  gain: number[];
  /** Ratio of driver voltage to input voltage, for the excursion. */
  ratio: number[];
  impedance?: number[];
  impedancePhase?: number[];
  /** Spread around the desired shape in the corrected band, dB. */
  errorBefore: number;
  errorAfter: number;
  /**
   * Expected response with the filters, dB on the response grid (baffle
   * included): flat, the share of the baffle step kept for the placement, the
   * bass roll-off of the box (or the asked F3).
   */
  target: number[];
  /** Band where the filters are fitted, Hz. */
  band: [number, number];
  digital?: DigitalFilters;
  passive?: PassiveFilters;
  notes: DesignNote[];
}

/** Share of the baffle step to compensate for each placement. */
export const COMPENSATION = { free: 1, wall: 0.5 } as const;

/** Smooth the baffle correction over 1/3 octave, keeping only the step. */
export function baffleStep(freqs: number[], baffle: number[]): number[] {
  const step = Math.log(freqs[1]! / freqs[0]!);
  const half = Math.max(1, Math.round(Math.log(2) / 6 / step));
  return baffle.map((_, i) => {
    let s = 0;
    let n = 0;
    for (let j = Math.max(0, i - half); j <= Math.min(baffle.length - 1, i + half); j++) {
      s += baffle[j]!;
      n++;
    }
    return s / n;
  });
}

export interface FilterInput {
  choice: FilterChoice;
  sim: SimDriver;
  selected: Candidate;
  /** Baffle correction, dB (undefined before the box exists). */
  baffle?: number[];
  pistonLimit?: number;
  power: number;
  /**
   * The driver as measured (its FRD joined to the box simulation, baffle
   * included, dB) and its impedance (ZMA or model): the filters are then fitted
   * on it over the whole band, not only up to the piston limit.
   */
  measured?: { db: number[]; impedance: number[]; impedancePhase: number[]; top: number };
}

/**
 * Filters for the chosen design (DESIGN.md, section 10.8). The desired shape is
 * flat, minus the part of the baffle step left uncompensated for the placement,
 * with the natural (or the asked) low-frequency roll-off.
 */
const memo = new Map<string, FilterResult | undefined>();

export function designFilters(input: FilterInput): FilterResult | undefined {
  // Fitting takes tens of milliseconds; the project is recomputed on every edit.
  const r = input.selected.response;
  const key = JSON.stringify([
    input.choice,
    input.sim,
    input.selected.kind,
    r.spl,
    input.baffle,
    input.pistonLimit,
    input.power,
    input.measured,
  ]);
  if (memo.has(key)) return memo.get(key);
  const out = design(input);
  if (memo.size > 16) memo.delete(memo.keys().next().value!);
  memo.set(key, out);
  return out;
}

function design(input: FilterInput): FilterResult | undefined {
  const { choice, sim, selected } = input;
  if (choice.mode === 'none') return undefined;
  const r = selected.response;
  const freqs = r.freq;
  const baffle = input.baffle && input.baffle.length === freqs.length ? input.baffle : undefined;
  const measured =
    input.measured && input.measured.db.length === freqs.length ? input.measured : undefined;
  const raw = measured ? measured.db : r.spl.map((v, i) => v + (baffle?.[i] ?? 0));
  const zMag = measured?.impedance ?? r.impedance;
  const zPhase = measured?.impedancePhase ?? r.impedancePhase;
  const step = baffle ? baffleStep(freqs, baffle) : freqs.map(() => 0);
  const k = COMPENSATION[choice.placement ?? 'wall'];
  // With a measurement, the whole band (up to 16 kHz or the end of the FRD);
  // with the model alone, up to the piston limit, beyond which it only guesses.
  const fHi = measured
    ? Math.min(16000, measured.top * 0.9, freqs.at(-1)! * 0.9)
    : Math.min(freqs.at(-1)! * 0.9, input.pistonLimit ?? Infinity);
  const naturalF3 = selected.f3;
  const order = selected.kind === 'sealed' ? 2 : 4;
  const notes: DesignNote[] = [];
  const say = noteAdder(notes);
  if (!measured && fHi < 15000) {
    say.info(
      `Above ${Math.round(fHi)} Hz the curve is the driver model, which cannot see cone breakup or a dome and usually underestimates the treble: the filters leave it alone. Import the driver's FRD (Drivers step) and they correct the whole band.`,
    );
  }

  if (choice.mode === 'digital') {
    const sampleRate = choice.sampleRate ?? 48000;
    const f3 = choice.targetF3 ?? naturalF3 ?? sim.fs;
    // Below the natural F3 the EQ only works when more bass is asked for.
    const extend = choice.targetF3 !== undefined;
    const fLo = extend ? f3 * 0.6 : f3;
    const weight = freqs.map((f) => (f < fLo || f > fHi ? 0 : f < f3 ? 0.4 : 1));
    // High-pass: protects the driver below the tuning (vented, radiator) or
    // below the boosted bass (sealed).
    const wantsHp = choice.highPass ?? selected.kind !== 'sealed';
    const fb = r.fb;
    const highPass: EqBand | undefined = wantsHp
      ? {
          type: 'highPass',
          freq: Math.round(Math.min(0.8 * (fb ?? f3), 0.7 * f3)),
          gain: 0,
          q: 0.71,
        }
      : undefined;
    const hp = highPass ? eqResponse([highPass], freqs, sampleRate).db : freqs.map(() => 0);
    const base = raw.map((v, i) => v + hp[i]!);
    // The high-pass is part of the wanted shape: the EQ must not undo it.
    const shape = freqs.map(
      (f, i) => (1 - k) * step[i]! + butterworthHighPassDb(f, f3, order) + hp[i]!,
    );
    // Level: the mean of the corrected band, so cuts and boosts balance.
    let sw = 0;
    let level = 0;
    freqs.forEach((_, i) => {
      if (weight[i]! >= 1) {
        sw++;
        level += base[i]! - shape[i]!;
      }
    });
    level /= sw || 1;
    const target = shape.map((s) => s + level);
    // Fit on a grid extended to 20 kHz, where the EQ must stay flat.
    const top = freqs.at(-1)!;
    const ext = top < 19000 ? logspace(top, 20000, 24).slice(1) : [];
    const pad = (a: number[]) => [...a, ...ext.map(() => a.at(-1)!)];
    const fit = fitEq(
      [...freqs, ...ext],
      pad(base),
      pad(target),
      [...weight, ...ext.map(() => 0)],
      {
        bands: choice.bands ?? 5,
        maxBoost: choice.maxBoost ?? 6,
        fMin: Math.max(15, fLo),
        fMax: fHi,
        sampleRate,
        flatAbove: fHi,
      },
    );
    // Low to high, as DSP tools list them.
    fit.bands.sort((a, b) => a.freq - b.freq);
    const all = highPass ? [highPass, ...fit.bands] : fit.bands;
    const eq = eqResponse(all, freqs, sampleRate).db;
    const peak = Math.max(0, ...eq.filter((_, i) => freqs[i]! <= fHi));
    const preamp = -Math.ceil(peak * 10) / 10;
    const ratio = eq.map((g) => 10 ** ((g + preamp) / 20));

    // Excursion at full power with the EQ (input at full scale).
    if (sim.xmax) {
      const v = voltageForPower(
        sim,
        sim.powerRms ? Math.min(input.power, sim.powerRms) : input.power,
      );
      const scale = v / r.voltage;
      const before = Math.max(...r.excursion.map((x) => x * scale));
      const after = Math.max(...r.excursion.map((x, i) => x * scale * ratio[i]!));
      if (after > sim.xmax && after > before * 1.05) {
        say.warning(
          `At ${Math.round(input.power)} W the EQ drives the cone to ${(after * 1000).toFixed(1)} mm, past Xmax (${(sim.xmax * 1000).toFixed(1)} mm): ask for less bass extension or play lower.`,
        );
      }
    }
    if (preamp < -0.05) {
      say.info(
        `Set the input gain (preamp) to ${preamp.toFixed(1)} dB so the boosts never clip the DSP.`,
      );
    }
    if (choice.targetF3 && naturalF3 && choice.targetF3 < naturalF3 * 0.98 && fit.bands.length) {
      say.info(
        `Bass extended from ${Math.round(naturalF3)} Hz to about ${Math.round(choice.targetF3)} Hz by boosting: the cone moves more, check the excursion chart.`,
      );
    }
    const errorAfter = spread(
      raw.map((v, i) => v + eq[i]! - target[i]!),
      weight,
    );
    return {
      mode: 'digital',
      gain: eq,
      ratio,
      target,
      errorBefore: spread(
        raw.map((v, i) => v - target[i]!),
        weight,
      ),
      errorAfter,
      band: [fLo, fHi],
      digital: {
        ...(highPass ? { highPass } : {}),
        bands: fit.bands,
        preamp,
        sampleRate,
        coefficients: all.map((b) => biquad(b, sampleRate)),
        targetF3: f3,
        ...(naturalF3 ? { naturalF3 } : {}),
      },
      notes,
    };
  }

  // Passive: baffle step network and Zobel, from standard parts.
  const core: CoilCore = choice.coil ?? 'air';
  const f3 = naturalF3 ?? sim.fs;
  const fLo = Math.max(1.5 * f3, (r.fb ?? 0) * 1.5);
  const weight = freqs.map((f) => (f < fLo || f > fHi ? 0 : 1));
  const desired = step.map((s) => (1 - k) * s);
  const zobel = choice.zobel === false ? undefined : designZobel(sim.re, sim.le);
  const before = spread(
    raw.map((v, i) => v - desired[i]!),
    weight,
  );
  const bsc =
    baffle && choice.baffleCompensation !== false
      ? designBsc(freqs, raw, desired, weight, zMag, zPhase, core, zobel)
      : undefined;
  // A network that barely helps is not worth building.
  const useBsc = bsc && bsc.error < before - 0.25 ? bsc : undefined;
  if (baffle && choice.baffleCompensation !== false && !useBsc) {
    say.info('The baffle step is already small here: no compensation network needed.');
  }
  if (!baffle) say.warning('Size the box first: the baffle step depends on its front.');
  const network: PassiveNetwork = {
    ...(useBsc ? { bsc: { l: useBsc.l, r: useBsc.r, core } } : {}),
    ...(zobel ? { zobel } : {}),
  };
  const p = passiveResponse(network, freqs, zMag, zPhase);
  const parts: PassivePart[] = [];
  if (network.bsc) {
    const { l, r: rb } = network.bsc;
    // Worst case in the resistor at full amplifier power, halved for music.
    const v = voltageForPower(sim, input.power);
    const pr = Math.max(...p.bscResistorCurrent.map((a) => (a * v) ** 2 * rb));
    const rating = [5, 10, 20, 50].find((w) => w >= pr / 2) ?? 50;
    parts.push(
      {
        ref: 'L1',
        kind: 'inductor',
        value: l,
        spec: `${core === 'air' ? 'Air-core' : 'Iron-core'} coil, 18 AWG (about ${coilResistance(l, core).toFixed(2)} Ω DC)`,
      },
      {
        ref: 'R1',
        kind: 'resistor',
        value: rb,
        spec: `${rating} W cement resistor, in parallel with L1`,
      },
    );
  }
  if (network.zobel) {
    parts.push(
      { ref: 'R2', kind: 'resistor', value: network.zobel.r, spec: '10 W cement resistor' },
      {
        ref: 'C1',
        kind: 'capacitor',
        value: network.zobel.c,
        spec: 'Film capacitor (MKT or MKP), 100 V or more, in series with R2',
      },
    );
  }
  const hiBand = freqs.map((f): number => (f > fHi / 2 && f <= fHi ? 1 : 0));
  const loss = -(
    p.db.reduce((s, v, i) => s + v * hiBand[i]!, 0) / (hiBand.reduce((a, b) => a + b, 0) || 1)
  );
  if (network.bsc) {
    say.info(
      `The network lowers the treble by about ${loss.toFixed(1)} dB to match the bass: the speaker needs that much more amplifier power for the same level.`,
    );
  }
  // Expected: the desired shape at the level the network reaches, with the
  // natural bass roll-off of the box.
  let lw = 0;
  let lsum = 0;
  weight.forEach((w, i) => {
    lw += w;
    lsum += w * (raw[i]! + p.db[i]! - desired[i]!);
  });
  const level = lsum / (lw || 1);
  const target = freqs.map(
    (f, i) => level + desired[i]! + butterworthHighPassDb(f, naturalF3 ?? sim.fs, order),
  );
  return {
    mode: 'passive',
    gain: p.db,
    target,
    ratio: p.ratio,
    impedance: p.impedance,
    impedancePhase: p.impedancePhase,
    errorBefore: before,
    errorAfter: spread(
      raw.map((v, i) => v + p.db[i]! - desired[i]!),
      weight,
    ),
    band: [fLo, fHi],
    passive: { network, parts, loss },
    notes,
  };
}
