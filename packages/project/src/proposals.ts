import { sizeClass, type Driver } from '@boxwright/drivers';
import type { Candidate, LoadKind, RadiatorDesign, SealedDesign, Targets } from '@boxwright/engine';
import type { BoxResult } from '@boxwright/geometry';
import { analyseDriver, designFor, sizeBox } from './compute.ts';
import type { Format } from './formats.ts';
import type { LoadChoice, RealRadiator } from './types.ts';

/** A complete build: driver + loading (+ radiators), ready to apply (DESIGN.md, 10.6). */
export interface BuildProposal {
  key: string;
  driver: Driver;
  kind: LoadKind;
  radiator?: Driver;
  radiatorCount?: number;
  /** What to store in the project. */
  load: LoadChoice;
  candidate: Candidate;
  box: BoxResult;
  /** Radiator displacement / driver displacement (Sd·Xmax), when known. */
  displacementRatio?: number;
  score: number;
  reason: string;
}

export interface ProposalResult {
  proposals: BuildProposal[];
  /** Why nothing (or little) fits, in plain words. */
  diagnosis: string[];
  considered: number;
}

/** Without a published maximum, added mass is allowed up to twice the radiator mass. */
const MAX_ADDED_MASS_RATIO = 2;
const MIN_DISPLACEMENT = 1.5;
/** Radiators much larger than the driver make no sense (and no small box). */
const MAX_AREA_RATIO = 4;
const MAX_DISPLACEMENT = 5;

export function radiatorFromDriver(r: Driver): RealRadiator | undefined {
  const { sd, mms, cms, qms, xmax } = r.ts;
  if (!sd || !mms || !cms || !qms) return undefined;
  return {
    sd: sd.value,
    mms: mms.value,
    cms: cms.value,
    qms: qms.value,
    ...(xmax ? { xmax: xmax.value } : {}),
    label: `${r.brand} ${r.model}`,
    id: r.id,
  };
}

const warnings = (c: Candidate) => c.notes.filter((n) => n.level !== 'info').length;
const litres = (m3: number) => `${(m3 * 1000).toFixed(m3 < 0.01 ? 1 : 0)} L`;

export function proposeBuilds(
  bank: Driver[],
  format: Format,
  targets: Targets,
  opts: { limit?: number; perDriver?: number } = {},
): ProposalResult {
  const drivers = bank.filter((d) => d.kind !== 'passive-radiator' && d.kind !== 'tweeter');
  const radiators = bank
    .filter((d) => d.kind === 'passive-radiator')
    .flatMap((d) => {
      const r = radiatorFromDriver(d);
      return r ? [{ driver: d, data: r }] : [];
    });
  const face = format.radiatorFace;
  const boxOpts = { thickness: format.thickness, ratios: format.ratios, face };
  const all: BuildProposal[] = [];
  const diagnosis: string[] = [];
  let sized = 0;

  for (const driver of drivers) {
    const cls = sizeClass(driver);
    if (!cls || !format.sizeClasses.includes(cls)) continue;
    const state = analyseDriver(driver);
    const sim = state.sim;
    if (!sim) continue;
    sized++;
    const base: LoadChoice = { radiatorFace: face };

    const push = (
      kind: LoadKind,
      candidate: Candidate,
      load: LoadChoice,
      extra: Partial<BuildProposal> = {},
    ) => {
      if (candidate.disqualified) return;
      const box = sizeBox(driver, candidate.load, boxOpts);
      if (box.portFit === 'too-long') return;
      all.push({
        key: `${driver.id}|${kind}|${extra.radiator?.id ?? ''}|${extra.radiatorCount ?? ''}`,
        driver,
        kind,
        load,
        candidate,
        box,
        score: 0,
        reason: '',
        ...extra,
      });
    };

    // Sealed: only reasonable alignments.
    const sealed = designFor(sim, 'sealed', { ...base, kind: 'sealed' }, targets);
    const qtc = (sealed.design as SealedDesign).qtc;
    if (qtc >= 0.6 && qtc <= 1.0) push('sealed', sealed, { ...base, kind: 'sealed' });

    // Vented: the port must fit and stay under the air-speed limit.
    const vented = designFor(sim, 'vented', { ...base, kind: 'vented' }, targets);
    if (!vented.notes.some((n) => n.message.startsWith('No port fits'))) {
      push('vented', vented, { ...base, kind: 'vented' });
    }

    // Passive radiators: best pairing from the bank.
    let best:
      | { c: Candidate; r: (typeof radiators)[number]; count: number; ratio?: number; cost: number }
      | undefined;
    for (const r of radiators) {
      for (const count of [1, 2]) {
        const choice: LoadChoice = {
          ...base,
          kind: 'passive-radiator',
          radiator: r.data,
          radiatorCount: count,
        };
        const c = designFor(sim, 'passive-radiator', choice, targets);
        const d = c.design as RadiatorDesign;
        if (c.notes.some((n) => n.message.includes('too heavy'))) continue;
        if ((d.addedMass ?? 0) > MAX_ADDED_MASS_RATIO * r.data.mms) continue;
        if (count * r.data.sd > MAX_AREA_RATIO * sim.sd) continue;
        let ratio: number | undefined;
        if (sim.xmax && r.data.xmax) {
          ratio = (count * r.data.sd * r.data.xmax) / (sim.sd * sim.xmax);
          if (ratio < MIN_DISPLACEMENT || ratio > MAX_DISPLACEMENT) continue;
        } else if (count * r.data.sd < MIN_DISPLACEMENT * sim.sd) continue;
        const cost = Math.abs((ratio ?? 2) - 2) + (count - 1) * 0.3;
        if (!best || cost < best.cost)
          best = { c, r, count, ...(ratio !== undefined ? { ratio } : {}), cost };
      }
    }
    if (best) {
      push(
        'passive-radiator',
        best.c,
        { ...base, kind: 'passive-radiator', radiator: best.r.data, radiatorCount: best.count },
        {
          radiator: best.r.driver,
          radiatorCount: best.count,
          ...(best.ratio !== undefined ? { displacementRatio: best.ratio } : {}),
        },
      );
    }
  }

  // Score by priority (DESIGN.md, 7.2), with a penalty per warning.
  const outside = (b: BoxResult) => b.external.width * b.external.height * b.external.depth;
  for (const p of all) {
    const c = p.candidate;
    const f3 = c.f3 ?? 1000;
    const w = warnings(c);
    // Bass that is deep but cannot play loud enough, or loud but cut too high,
    // is not a good build.
    const shortfall = Math.max(0, targets.spl - c.bassOutput);
    const tooHigh = Math.max(0, f3 - 1.5 * targets.fLow);
    if (targets.priority === 'output') {
      p.score = c.bassOutput - 2 * w - tooHigh;
      p.reason = `Loud: up to ${c.bassOutput.toFixed(0)} dB in the bass, F3 ${f3.toFixed(0)} Hz`;
    } else if (targets.priority === 'compact') {
      const reaches = f3 <= targets.fLow * 1.3;
      p.score = -outside(p.box) * 1000 - (reaches ? 0 : 1000) - w - 0.5 * shortfall;
      p.reason = reaches
        ? `Compact: ${litres(c.load.vb)} and still reaches ${f3.toFixed(0)} Hz`
        : `Compact, but bass stops at ${f3.toFixed(0)} Hz`;
    } else {
      p.score = -f3 - 8 * w - 2 * shortfall;
      p.reason = `Deep bass for the size: F3 ${f3.toFixed(0)} Hz in ${litres(c.load.vb)}`;
    }
  }
  all.sort((a, b) => b.score - a.score);

  const perDriver = opts.perDriver ?? 2;
  const limit = opts.limit ?? 6;
  const count = new Map<string, number>();
  const proposals: BuildProposal[] = [];
  for (const p of all) {
    const n = count.get(p.driver.id) ?? 0;
    if (n >= perDriver) continue;
    count.set(p.driver.id, n + 1);
    proposals.push(p);
    if (proposals.length >= limit) break;
  }

  if (sized === 0) {
    diagnosis.push(
      `No driver of the right size for ${format.label.toLowerCase()} in the bank. Import one, or pick another format.`,
    );
  } else if (proposals.length === 0) {
    diagnosis.push(
      `None of the ${sized} drivers of the right size gives a working ${format.label.toLowerCase()} box: the volume is too small for them. Try a larger format or a higher lowest frequency.`,
    );
  } else if (!proposals.some((p) => (p.candidate.f3 ?? Infinity) <= targets.fLow * 1.15)) {
    diagnosis.push(
      `No build reaches ${targets.fLow.toFixed(0)} Hz in this format: the best ones are shown. A larger format goes deeper.`,
    );
  }
  return { proposals, diagnosis, considered: sized };
}
