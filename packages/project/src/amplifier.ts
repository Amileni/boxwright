import { meanOver } from '@boxwright/engine';
import { computeProject, type ProjectResult } from './compute.ts';
import { speakerImpedance } from './impedance.ts';
import { WAY_LABELS } from './system.ts';
import type { Project } from './types.ts';

/**
 * Amplifier power (DESIGN.md, section 10.17): the voltage each amplifier
 * channel must deliver for the target level at the listening position, and
 * the power that takes into the load it drives.
 *
 * - The target is an average music level at the listener (Context targets),
 *   with a pair of speakers adding 3 dB and, indoors, 3 dB of reverberant
 *   field at the listening distance (none outdoors).
 * - Peaks: music peaks sit 10 dB above its average (6 dB for loud, compressed
 *   party music); the amplifier must not clip on them.
 * - Each channel needs the voltage of its loudest point in its band: DSP gains
 *   and EQ boosts raise it, a passive network's losses are already in the
 *   speaker's lower sensitivity. Worst case for a tweeter, whose band carries
 *   far less energy in real music.
 */

export interface AmpChannel {
  /** "Woofer", "Tweeter", "Speaker"… */
  label: string;
  /** Load the channel drives, Ω (rating). */
  impedance: number;
  /** Lowest impedance in the band, Ω, when known. */
  minImpedance?: number;
  /** Voltage at the target average level, V RMS. */
  voltage: number;
  /** Power at the target average level, W. */
  average: number;
  /** Power on the music peaks, W. */
  peak: number;
  /** Amplifier rating to look for, W into `impedance`. */
  recommended: number;
  /** Driver power handling, W RMS. */
  driverRms?: number;
  /** The rating was capped at twice the driver's: the peaks asked need more than it takes. */
  limitedByDriver?: boolean;
  /** Largest boost of the DSP on this channel, dB. */
  boost?: number;
  /** Average level at the listener the driver's rating allows, dB. */
  thermalLimit?: number;
}

export interface AmpPower {
  kind: 'active' | 'passive' | 'one-way';
  /** Average level asked at the listening position, dB SPL. */
  spl: number;
  distance: number;
  speakers: number;
  /** Headroom for music peaks, dB. */
  headroom: number;
  /** Speaker sensitivity as built, dB at 2.83 V / 1 m (input of the speaker or the DSP). */
  sensitivity: number;
  channels: AmpChannel[];
  notes: string[];
}

const RATINGS = [
  5, 10, 15, 20, 25, 30, 40, 50, 60, 80, 100, 120, 150, 200, 250, 300, 400, 500, 600, 800, 1000,
];
/** The first common amplifier rating at or above `w`. */
export const ratingFor = (w: number) => RATINGS.find((r) => r >= w) ?? Math.ceil(w / 100) * 100;

const db = (x: number) => 20 * Math.log10(Math.max(x, 1e-12));

export function amplifierPower(project: Project, result: ProjectResult): AmpPower | undefined {
  const sel = result.selected;
  const driver = result.driver;
  if (!sel || !driver) return undefined;
  const party = project.context.listening === 'party';
  const spl = result.targets.spl;
  const speakers = project.build?.speakers ?? 2;
  const sys = result.system;
  const distance = project.crossover?.distance ?? 2;
  const headroom = party ? 6 : 10;
  const room = project.context.environment === 'outdoor' ? 0 : 3;
  // Level asked of one speaker at 1 m, free field.
  const at1m = spl - (speakers >= 2 ? 3 : 0) - room + db(distance);
  const notes: string[] = [];

  const channel = (
    label: string,
    voltage: number,
    impedance: number,
    driverRms: number | undefined,
    minImpedance?: number,
    boost?: number,
  ): AmpChannel => {
    const average = voltage ** 2 / impedance;
    const peak = average * 10 ** (headroom / 10);
    const ch: AmpChannel = {
      label,
      impedance,
      voltage,
      average,
      peak,
      recommended: ratingFor(peak),
      ...(minImpedance ? { minImpedance } : {}),
      ...(boost && boost > 0.5 ? { boost } : {}),
    };
    if (driverRms) {
      ch.driverRms = driverRms;
      ch.thermalLimit = spl + 10 * Math.log10(driverRms / average);
    }
    return ch;
  };

  let out: AmpPower;
  if (sys && sys.ways.length > 1) {
    const passive = project.crossover?.mode === 'passive';
    const freq = sys.sum.freq;
    // The speaker's own level at 2.83 V: the expected curve's reference.
    const vIn = 2.83 * 10 ** ((at1m - sys.level) / 20);
    if (passive) {
      const z = speakerImpedance(project, result);
      const nominal = z?.nominal ?? sys.ways[0]!.driver?.driver.electrical.zNominal?.value ?? 8;
      const rms = sys.ways[0]!.driver?.driver.electrical.powerRms?.value;
      out = {
        kind: 'passive',
        spl,
        distance,
        speakers,
        headroom,
        sensitivity: sys.level,
        channels: [channel('Speaker', vIn, nominal, rms, sys.minImpedance?.value)],
        notes,
      };
      // The woofer takes nearly all the power; the tweeter's pad protects it.
    } else {
      const channels = sys.ways.map((w) => {
        // Loudest point of the output in its band: crossover, EQ and gain.
        const lo = w.highPass ? w.highPass.freq : 1.5 * (result.selected?.f3 ?? 40);
        const hi = w.lowPass ? w.lowPass.freq : 16000;
        let top = -Infinity;
        freq.forEach((f, k) => {
          if (f >= lo && f <= hi) top = Math.max(top, w.filterDb?.[k] ?? w.gain);
        });
        if (!Number.isFinite(top)) top = w.gain;
        const zRated = w.driver?.driver.electrical.zNominal?.value ?? 8;
        const zBand = w.impedance.filter((_, k) => freq[k]! >= lo && freq[k]! <= hi);
        return channel(
          WAY_LABELS[w.id],
          vIn * 10 ** (top / 20),
          zRated,
          w.driver?.driver.electrical.powerRms?.value,
          zBand.length ? Math.min(...zBand) : undefined,
          top - w.gain,
        );
      });
      out = {
        kind: 'active',
        spl,
        distance,
        speakers,
        headroom,
        sensitivity: sys.level,
        channels,
        notes,
      };
    }
  } else {
    // One driver: its level in the flat part of its band, through the filters.
    const r = sel.response;
    const f3 = sel.f3 ?? 50;
    const lo = Math.max(2 * f3, 100);
    const hi = Math.max(lo * 2, Math.min(driver.pistonLimit ?? 2000, 2000));
    const filters = result.filters;
    const level = filters
      ? meanOver(r.freq, filters.target, lo, hi)
      : meanOver(r.freq, r.spl, lo, hi);
    const vIn = 2.83 * 10 ** ((at1m - level) / 20);
    // Digital: the amplifier delivers the DSP output, boosts included. Passive
    // filter or none: the amplifier delivers the input voltage.
    let top = 0;
    if (filters?.mode === 'digital') {
      r.freq.forEach((f, k) => {
        if (f >= 1.2 * f3) top = Math.max(top, db(filters.ratio[k]!));
      });
    }
    const z = speakerImpedance(project, result);
    const rated = driver.driver.electrical.zNominal?.value;
    out = {
      kind: 'one-way',
      spl,
      distance,
      speakers,
      headroom,
      sensitivity: level,
      channels: [
        channel(
          'Speaker',
          vIn * 10 ** (top / 20),
          z?.nominal ?? rated ?? 8,
          driver.driver.electrical.powerRms?.value,
          z?.min,
          top,
        ),
      ],
      notes,
    };
  }

  for (const ch of out.channels) {
    if (ch.boost && ch.boost > 1) {
      notes.push(
        `${ch.label}: the DSP EQ lifts it by up to ${ch.boost.toFixed(1)} dB, which takes ${(10 ** (ch.boost / 10)).toFixed(1)} × the power it would need without it.`,
      );
    }
    if (ch.thermalLimit !== undefined && ch.thermalLimit < spl - 0.5) {
      notes.push(
        `${ch.label}: its ${ch.driverRms} W rating allows about ${Math.round(ch.thermalLimit)} dB average at the listener, below the ${Math.round(spl)} dB asked. A bigger amplifier will not help: lower the target or choose a stronger driver.`,
      );
    }
    if (ch.driverRms && ch.recommended > 2 * ch.driverRms) {
      ch.recommended = ratingFor(2 * ch.driverRms);
      ch.limitedByDriver = true;
    }
    if (ch.minImpedance && ch.minImpedance < 0.7 * ch.impedance) {
      notes.push(
        `${ch.label}: the load dips to ${ch.minImpedance.toFixed(1)} Ω; take an amplifier rated for it.`,
      );
    }
  }
  return out;
}

export interface AmpOption {
  /** "Active (DSP)", "Passive crossover", "No filter"… */
  label: string;
  power: AmpPower;
  /** Amplifier channels for the pair (or the speakers built). */
  channels: number;
  /** Sum of the recommended ratings over all channels, W. */
  total: number;
}

/**
 * The same speaker with each kind of filtering: active or passive crossover
 * for several ways; no filter, DSP or passive filter for one driver.
 */
export function compareAmplifiers(
  project: Project,
  densityOf: (materialId: string) => number | undefined = () => undefined,
): AmpOption[] {
  const multi = (project.ways ?? []).length > 0;
  const speakers = project.build?.speakers ?? 2;
  const variants: [string, Project][] = multi
    ? [
        [
          'Active (DSP)',
          { ...project, crossover: { ...(project.crossover ?? { points: [] }), mode: 'active' } },
        ],
        [
          'Passive crossover',
          { ...project, crossover: { ...(project.crossover ?? { points: [] }), mode: 'passive' } },
        ],
      ]
    : (['none', 'digital', 'passive'] as const).map((mode) => [
        { none: 'No filter', digital: 'DSP filters', passive: 'Passive filter' }[mode],
        {
          ...project,
          filters: { ...(project.filters ?? { electronics: 'outside' as const }), mode },
        },
      ]);
  return variants.flatMap(([label, p]) => {
    const r = computeProject(p, densityOf);
    const power = amplifierPower(p, r);
    if (!power) return [];
    return [
      {
        label,
        power,
        channels: power.channels.length * speakers,
        total: power.channels.reduce((a, c) => a + c.recommended, 0) * speakers,
      },
    ];
  });
}
