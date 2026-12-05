import {
  designPassiveRadiator,
  designSealed,
  designVented,
  type DesignNote,
  type RadiatorDesign,
  type SealedDesign,
  type VentedDesign,
} from './align.ts';
import { LOAD_LABELS, type Load, type LoadKind } from './load.ts';
import { DEFAULT_PORT_VELOCITY, cutoff, maxSpl, meanOver, type MaxSpl } from './metrics.ts';
import type { SimDriver } from './params.ts';
import { simulate, type Response } from './simulate.ts';

export type Priority = 'extension' | 'output' | 'compact';

export interface Targets {
  /** Lowest frequency the user wants, Hz. */
  fLow: number;
  /** Target SPL at the listening position, dB. */
  spl: number;
  /** Amplifier power per driver, W. */
  power: number;
  /** Maximum net volume, m³ (optional). */
  maxVolume?: number;
  priority: Priority;
}

export interface Candidate {
  kind: LoadKind;
  load: Load;
  design: SealedDesign | VentedDesign | RadiatorDesign;
  /** Response at 2.83 V. */
  response: Response;
  maxSpl: MaxSpl;
  f3?: number;
  f10?: number;
  /** Mean maximum SPL between fLow and 2·fLow. */
  bassOutput: number;
  notes: DesignNote[];
  disqualified: boolean;
}

export interface Recommendation {
  ebp: number;
  ebpHint: LoadKind | 'either';
  candidates: Candidate[];
  best: LoadKind;
  explanation: string[];
}

export function evaluate(
  d: SimDriver,
  kind: LoadKind,
  design: SealedDesign | VentedDesign | RadiatorDesign,
  targets: Pick<Targets, 'fLow' | 'power'>,
): Candidate {
  const load = design.load;
  const response = simulate(d, load);
  const limits = {
    power: targets.power,
    portVelocity: DEFAULT_PORT_VELOCITY,
    ...(load.kind === 'passive-radiator' && load.radiator.xmax
      ? { radiatorXmax: load.radiator.xmax }
      : {}),
  };
  const ms = maxSpl(d, response, limits);
  const f3 = cutoff(response, d.fs, 3);
  const f10 = cutoff(response, d.fs, 10);
  const candidate: Candidate = {
    kind,
    load,
    design,
    response,
    maxSpl: ms,
    bassOutput: meanOver(ms.freq, ms.spl, targets.fLow, 2 * targets.fLow),
    notes: [...design.notes],
    disqualified: design.notes.some((n) => n.level === 'error'),
  };
  if (f3 !== undefined) candidate.f3 = f3;
  if (f10 !== undefined) candidate.f10 = f10;
  return candidate;
}

/** Simulate sealed, vented and passive-radiator designs and pick one (DESIGN.md, 7.2). */
export function recommend(d: SimDriver, targets: Targets): Recommendation {
  const ebp = d.fs / d.qes;
  const ebpHint: Recommendation['ebpHint'] = ebp < 50 ? 'sealed' : ebp > 100 ? 'vented' : 'either';
  const maxVolume = targets.maxVolume;
  const opt = maxVolume ? { maxVolume } : {};

  const candidates: Candidate[] = [
    evaluate(d, 'sealed', designSealed(d, opt), targets),
    evaluate(d, 'vented', designVented(d, { ...opt, power: targets.power }), targets),
    evaluate(d, 'passive-radiator', designPassiveRadiator(d, opt), targets),
  ];

  const usable = candidates.filter((c) => !c.disqualified);
  const warnings = (c: Candidate) => c.notes.filter((n) => n.level === 'warning').length;
  const f3 = (c: Candidate) => c.f3 ?? Infinity;
  const ranked = [...usable].sort((a, b) => {
    const w = warnings(a) - warnings(b);
    if (targets.priority === 'extension') return f3(a) - f3(b) || w;
    if (targets.priority === 'output') return b.bassOutput - a.bassOutput || w;
    // compact: smallest box among those reaching the target, else the deepest
    const okA = f3(a) <= targets.fLow * 1.25;
    const okB = f3(b) <= targets.fLow * 1.25;
    if (okA !== okB) return okA ? -1 : 1;
    return okA ? a.load.vb - b.load.vb || w : f3(a) - f3(b);
  });
  // A warning-free design beats one with warnings unless it is clearly worse.
  let best = ranked[0] ?? candidates[0]!;
  const clean = ranked.find((c) => warnings(c) === 0);
  if (clean && clean !== best && warnings(best) > 0) {
    const closeEnough =
      targets.priority === 'output'
        ? best.bassOutput - clean.bassOutput < 3
        : f3(clean) - f3(best) < 0.15 * f3(best);
    if (closeEnough) best = clean;
  }

  const fmtHz = (f?: number) => (f === undefined ? '—' : `${f.toFixed(0)} Hz`);
  const explanation: string[] = [];
  explanation.push(
    `EBP = Fs/Qes = ${ebp.toFixed(0)}: ${
      ebpHint === 'sealed'
        ? 'this driver leans towards a sealed box'
        : ebpHint === 'vented'
          ? 'this driver leans towards a vented box'
          : 'this driver works with either loading'
    } (rule of thumb).`,
  );
  for (const c of candidates) {
    explanation.push(
      `${LOAD_LABELS[c.kind]}: ${(c.load.vb * 1000).toFixed(1)} L, F3 ${fmtHz(c.f3)}, max output ${c.bassOutput.toFixed(0)} dB between ${targets.fLow.toFixed(0)} and ${(2 * targets.fLow).toFixed(0)} Hz.`,
    );
  }
  const reason =
    targets.priority === 'extension'
      ? 'the deepest bass'
      : targets.priority === 'output'
        ? 'the highest bass output'
        : 'the smallest box that reaches your target';
  explanation.push(`Recommended: ${LOAD_LABELS[best.kind].toLowerCase()}, for ${reason}.`);
  if (best.kind !== 'sealed' && targets.spl < 90) {
    explanation.push('At low listening levels a sealed box is also a good, simpler choice.');
  }
  return { ebp, ebpHint, candidates, best: best.kind, explanation };
}
