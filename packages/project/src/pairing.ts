import { estimateMechanical, type Driver } from '@boxwright/drivers';
import { SPEED_OF_SOUND } from '@boxwright/units';
import { analyseDriver } from './compute.ts';

/**
 * Do two drivers suit each other in a multi-way speaker? (DESIGN.md, section 10.10)
 *
 * Four checks between neighbouring ways, from datasheet values only:
 *
 * 1. Crossover window: the lower driver should be crossed before its cone gets
 *    as wide as the wavelength (f = c / cone diameter: it starts to beam), the
 *    upper one no lower than 2 × Fs (tweeter) or 2 × its closed-chamber
 *    resonance (midrange) with a 24 dB/oct slope. The wider the window between
 *    the two, the easier the crossover (one octave or more is comfortable).
 * 2. Sensitivity: the upper driver should be as loud as the lower one, or up to
 *    6 dB louder (a passive network can lose level, never gain it; a DSP can
 *    boost but loses headroom).
 * 3. Spacing: centre-to-centre distance below the wavelength at the crossover,
 *    else the vertical lobe narrows.
 * 4. Power: the upper driver handles at least a quarter of the lower one's power.
 */

export type PairGrade = 'excellent' | 'good' | 'fair' | 'poor';

export interface PairCheck {
  ok: boolean;
  text: string;
}

export interface PairScore {
  /** 0–100. */
  score: number;
  grade: PairGrade;
  /** Suggested crossover frequency, Hz. */
  freq: number;
  /** Usable crossover window, Hz (low > high when there is none). */
  window: [number, number];
  checks: PairCheck[];
}

export const GRADE_LABELS: Record<PairGrade, string> = {
  excellent: 'Excellent match',
  good: 'Good match',
  fair: 'Fair match',
  poor: 'Poor match',
};

/** Sensitivity at 2.83 V / 1 m, dB: datasheet, else from the T/S efficiency. */
export function sensitivity283(d: Driver): number | undefined {
  const s = d.electrical.sensitivity;
  const z = d.electrical.zNominal?.value ?? (d.ts.re ? d.ts.re.value * 1.25 : 8);
  if (s) return /1\s*W/i.test(s.unit) ? s.value + 10 * Math.log10(8 / z) : s.value;
  const sim = analyseDriver(d).sim;
  if (!sim) return undefined;
  const eta = (4 * Math.PI ** 2 * sim.fs ** 3 * sim.vas) / (SPEED_OF_SOUND ** 3 * sim.qes);
  return 112.1 + 10 * Math.log10(eta) + 10 * Math.log10(8 / sim.re);
}

const coneRadius = (d: Driver) => {
  const sd = d.ts.sd?.value;
  if (sd) return Math.sqrt(sd / Math.PI);
  const outer = estimateMechanical(d).mechanical.outerDiameter?.value ?? 0.1;
  return outer * 0.4;
};

/** Highest comfortable crossover for a cone: its diameter equals the wavelength. */
export const upperLimit = (d: Driver) => SPEED_OF_SOUND / (2 * coneRadius(d));

/** Lowest comfortable crossover (24 dB/oct): 2 × Fs, or 2 × Fc in a small chamber. */
export function lowerLimit(d: Driver, role: 'mid' | 'tweeter'): number {
  const fs = d.ts.fs?.value ?? (role === 'tweeter' ? 1000 : 80);
  if (role === 'tweeter') return 2 * fs;
  const sim = analyseDriver(d).sim;
  // A midrange in a closed chamber of about Vas / 2 resonates near Fs·√3.
  const fc = sim ? sim.fs * Math.sqrt(3) : fs * 1.7;
  return Math.max(2 * fc, 200);
}

const nice = (f: number) => Number(f.toPrecision(2));
const fmtHz = (f: number) => (f >= 1000 ? `${(f / 1000).toFixed(1)} kHz` : `${Math.round(f)} Hz`);

/** How well `high` (midrange or tweeter) suits `low` (woofer or midrange). */
export function pairScore(low: Driver, high: Driver, role: 'mid' | 'tweeter'): PairScore {
  const checks: PairCheck[] = [];
  const hi = upperLimit(low);
  const lo = lowerLimit(high, role);
  const octaves = Math.log2(hi / lo);
  // Crossover: geometric middle of the window, nearer the bottom for a midrange
  // (keeps the woofer out of its upper range).
  const freq = nice(
    octaves > 0
      ? role === 'mid'
        ? Math.min(Math.max(lo, 250), Math.sqrt(lo * hi))
        : Math.sqrt(lo * hi)
      : Math.sqrt(lo * hi),
  );

  // 1. Window, 40 points.
  let s = 0;
  if (octaves >= 1) s += 40;
  else if (octaves >= 0) s += 15 + 25 * octaves;
  else s += Math.max(0, 15 + 30 * octaves);
  checks.push({
    ok: octaves >= 0.5,
    text:
      octaves >= 0
        ? `Crossover window ${fmtHz(lo)}–${fmtHz(hi)} (${octaves.toFixed(1)} octave): cross near ${fmtHz(freq)}.`
        : `No overlap: the ${role} needs at least ${fmtHz(lo)}, the lower driver beams above ${fmtHz(hi)}.`,
  });

  // 2. Sensitivity, 30 points.
  const sl = sensitivity283(low);
  const sh = sensitivity283(high);
  if (sl !== undefined && sh !== undefined) {
    const d = sh - sl;
    let p: number;
    if (d >= 0 && d <= 6) p = 30;
    else if (d > 6) p = Math.max(15, 30 - 2.5 * (d - 6));
    else p = Math.max(0, 30 + 6.7 * d);
    s += p;
    checks.push({
      ok: d >= -1 && d <= 9,
      text:
        d >= 0
          ? `The ${role} is ${d.toFixed(1)} dB more sensitive (${sh.toFixed(1)} vs ${sl.toFixed(1)} dB): ${d <= 6 ? 'room to pad it down and to correct the baffle step.' : 'a lot of level to throw away.'}`
          : `The ${role} is ${(-d).toFixed(1)} dB less sensitive (${sh.toFixed(1)} vs ${sl.toFixed(1)} dB): a passive crossover cannot catch up; a DSP must boost it.`,
    });
  } else {
    s += 15;
    checks.push({ ok: false, text: 'Sensitivity unknown for one of the drivers.' });
  }

  // 3. Spacing, 15 points.
  const outer = (d: Driver) => estimateMechanical(d).mechanical.outerDiameter?.value ?? 0.1;
  const spacing = (outer(low) + outer(high)) / 2 + 0.012;
  const ratio = spacing / (SPEED_OF_SOUND / freq);
  s += ratio <= 0.8 ? 15 : Math.max(0, 15 * (1 - (ratio - 0.8) / 0.7));
  checks.push({
    ok: ratio <= 1,
    text: `Centres ${Math.round(spacing * 1000)} mm apart, ${ratio.toFixed(2)} wavelength at ${fmtHz(freq)}${ratio <= 1 ? '' : ': the vertical lobe narrows'}.`,
  });

  // 4. Power, 15 points.
  const pl = low.electrical.powerRms?.value;
  const ph = high.electrical.powerRms?.value;
  if (pl && ph) {
    const need = pl / 4;
    s += Math.min(15, (15 * ph) / need);
    checks.push({
      ok: ph >= need,
      text: `${ph} W for the ${role}, ${pl} W for the lower driver${ph >= need ? '' : ': the upper one may be the first to give up'}.`,
    });
  } else {
    s += 10;
  }

  const zl = low.electrical.zNominal?.value;
  const zh = high.electrical.zNominal?.value;
  if (zl && zh && zl !== zh) {
    checks.push({
      ok: true,
      text: `Impedances differ (${zl} Ω and ${zh} Ω): fine with a DSP; a passive network pads it anyway.`,
    });
  }

  // Without a usable window nothing else saves the pair.
  if (octaves < 0) s = Math.min(s, 40);
  else if (octaves < 0.3) s = Math.min(s, 64);
  const score = Math.round(s);
  const grade: PairGrade =
    score >= 80 ? 'excellent' : score >= 65 ? 'good' : score >= 45 ? 'fair' : 'poor';
  return { score, grade, freq, window: [lo, hi], checks };
}

export type PartnerRole = 'main' | 'mid' | 'tweeter';

export interface Partner {
  driver: Driver;
  /** The weaker of its pairs. */
  score: PairScore;
  /** Every pair it forms with the chosen drivers, low to high. */
  pairs: PairScore[];
}

/** A midrange: a cone of 5.5″ or less (by area). */
export const isMidrange = (d: Driver) =>
  (d.kind === 'midrange' || d.kind === 'woofer' || d.kind === 'fullrange') &&
  (d.ts.sd?.value ?? 1) <= 0.009;

/**
 * Drivers of the bank that suit the ones already chosen, best first. For the
 * main driver (woofer), it is paired with the next way up; a midrange with both
 * its neighbours (the weaker pair counts).
 */
export function suggestPartners(
  role: PartnerRole,
  chosen: { main?: Driver; mid?: Driver; tweeter?: Driver },
  bank: Driver[],
  limit = 5,
  accept: (d: Driver) => boolean = () => true,
): Partner[] {
  const candidates = bank.filter((d) => {
    if (!accept(d)) return false;
    if (role === 'tweeter') return d.kind === 'tweeter';
    if (role === 'mid') return isMidrange(d) && !!analyseDriver(d).sim;
    // Woofer: not a small full-range (under 4″), which gives up the bass a
    // second way is there to bring.
    if (d.kind === 'tweeter' || d.kind === 'passive-radiator') return false;
    if (d.kind === 'fullrange' && (d.ts.sd?.value ?? 0) < 0.0055) return false;
    return !!analyseDriver(d).sim;
  });
  const scored = candidates.flatMap((d): Partner[] => {
    const pairs: PairScore[] = [];
    if (role === 'tweeter') {
      const below = chosen.mid ?? chosen.main;
      if (below) pairs.push(pairScore(below, d, 'tweeter'));
    } else if (role === 'mid') {
      if (chosen.main) pairs.push(pairScore(chosen.main, d, 'mid'));
      if (chosen.tweeter) pairs.push(pairScore(d, chosen.tweeter, 'tweeter'));
    } else {
      if (chosen.mid) pairs.push(pairScore(d, chosen.mid, 'mid'));
      else if (chosen.tweeter) pairs.push(pairScore(d, chosen.tweeter, 'tweeter'));
    }
    if (!pairs.length) return [];
    const worst = pairs.reduce((a, b) => (b.score < a.score ? b : a));
    return [{ driver: d, score: worst, pairs }];
  });
  // Close scores: for the woofer, the larger cone first (more bass).
  const sd = (d: Driver) => d.ts.sd?.value ?? 0;
  return scored
    .sort((a, b) =>
      role === 'main' && Math.abs(a.score.score - b.score.score) <= 2
        ? sd(b.driver) - sd(a.driver)
        : b.score.score - a.score.score,
    )
    .slice(0, limit);
}
