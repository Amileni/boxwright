import type { ProjectResult } from './compute.ts';
import { WAY_LABELS } from './system.ts';
import type { CrossoverChoice, Project } from './types.ts';

/**
 * Ways to wire a speaker to its amplifiers (DESIGN.md, section 10.18): the
 * layouts Boxwright computes, and the other usual ideas, with what each costs
 * in DSP outputs and amplifier channels and whether it suits this project.
 */

export type Verdict = 'possible' | 'conditional' | 'not possible' | 'not applicable';

export interface WiringOption {
  id: string;
  title: string;
  verdict: Verdict;
  /** Why, for this project. */
  why: string;
  /** Amplifier channels per speaker (when it makes sense). */
  channels?: number;
  /** DSP outputs for all the speakers built (0: no DSP). */
  dspOutputs?: number;
  /** Hardware that fits. */
  hardware?: string;
  pros: string[];
  cons: string[];
  /** Crossover settings that select it, when Boxwright computes it. */
  apply?: Partial<CrossoverChoice> & { mode: CrossoverChoice['mode'] };
  /** The layout the project uses now. */
  current?: boolean;
}

/** A DSP that has `outputs` outputs for two inputs. */
export function dspFor(outputs: number, speakers: number): string {
  if (outputs === 0) return 'No DSP.';
  if (outputs <= 2) return 'Any stereo DSP or DSP amplifier board (2 outputs).';
  if (outputs <= 4)
    return 'A 2-in / 4-out DSP: an ADAU1701 board (SigmaStudio), a miniDSP 2x4, a 4-channel DSP amplifier board.';
  if (outputs <= 8)
    return `A 2-in / ${outputs <= 6 ? '6' : '8'}-out DSP (miniDSP 2x8, a car-audio DSP), or one DSP amplifier board with ${outputs / Math.max(1, speakers)} outputs inside each speaker.`;
  return 'A DSP per speaker, or a pro DSP with as many outputs.';
}

export function wiringOptions(project: Project, result: ProjectResult): WiringOption[] {
  const sys = result.system;
  const main = result.driver?.driver;
  if (!sys || !main) return [];
  const n = sys.ways.length;
  const speakers = project.build?.speakers ?? 2;
  const choice = project.crossover ?? { mode: 'active' as const, points: [] };
  const layout = sys.layout;
  const zOf = (i: number) => sys.ways[i]?.driver?.driver.electrical.zNominal?.value;
  const zw = zOf(0) ?? 8;
  const zt = zOf(n - 1) ?? 8;
  const top = sys.ways[n - 1]!;
  const fTop = sys.points.at(-1)?.freq ?? 3000;
  const fLow = sys.points[0]?.freq ?? fTop;
  const sens = sys.ways.map((w) => w.driver?.driver.electrical.sensitivity?.value);
  const out: WiringOption[] = [];

  out.push({
    id: 'active',
    title: 'Fully active: one DSP output and one amplifier channel per driver',
    verdict: 'possible',
    why: `${n} ways: ${n} channels per speaker, ${n * speakers} for ${speakers} speakers.`,
    channels: n,
    dspOutputs: n * speakers,
    hardware: dspFor(n * speakers, speakers),
    pros: [
      'The most exact: slopes, levels, delays and EQ set in the DSP, changed at will.',
      'No power lost in a network; each amplifier channel sees one driver only.',
      'Drivers of different impedances need nothing special.',
    ],
    cons: [
      'The most DSP outputs and amplifier channels.',
      'Nothing protects the tweeter if the DSP is misconfigured or starts without its preset.',
    ],
    apply: { mode: 'active' },
    current: layout === 'active',
  });

  out.push({
    id: 'passive',
    title: 'Passive crossover: all the drivers in parallel on one channel, each behind its filter',
    verdict: 'possible',
    why: 'This is the usual way to put several drivers on one amplifier channel: each way has its own network, and the networks are wired in parallel on the speaker terminals.',
    channels: 1,
    dspOutputs: 0,
    hardware: 'Any stereo amplifier; no DSP.',
    pros: [
      'One amplifier channel per speaker, any amplifier.',
      'The tweeter is protected by its own high-pass whatever the source does.',
    ],
    cons: [
      'Parts to buy and solder; a big coil in series with the woofer costs a little bass and damping.',
      'Level is matched by losing it (L-pads): a less sensitive speaker.',
      'Fixed once built.',
    ],
    apply: { mode: 'passive', dspEq: 0, biamp: false },
    current: layout === 'passive',
  });

  out.push({
    id: 'dsp-passive',
    title: 'DSP in front of the passive crossover (EQ only)',
    verdict: 'possible',
    why: `One DSP output per speaker (${speakers} in all): the DSP shapes the input (baffle step, bumps, room), the passive crossover splits it.`,
    channels: 1,
    dspOutputs: speakers,
    hardware: dspFor(speakers, speakers),
    pros: [
      'Same amplifier channels as passive, but the baffle step is corrected in the DSP instead of a lossy cell: no sensitivity lost for it.',
      'EQ can be changed later (placement, room) without touching the crossover.',
      'The tweeter stays protected by its passive high-pass.',
    ],
    cons: ['Still the passive crossover parts.', 'A DSP to buy and set up.'],
    apply: { mode: 'passive', dspEq: choice.dspEq || choice.eqBands || 5, biamp: false },
    current: layout === 'dsp-passive',
  });

  out.push(
    n === 3
      ? {
          id: 'biamp',
          title:
            'Bi-amp: woofer on its own DSP channel, midrange and tweeter on a passive crossover',
          verdict: 'possible',
          why: `2 channels per speaker instead of 3: ${2 * speakers} DSP outputs, which fits a 2-in / 4-out DSP.`,
          channels: 2,
          dspOutputs: 2 * speakers,
          hardware: dspFor(2 * speakers, speakers),
          pros: [
            `The woofer's low-pass (${Math.round(fLow)} Hz) and its EQ are in the DSP: no big coil, no baffle step cell.`,
            'The tweeter keeps a passive high-pass.',
          ],
          cons: ['A passive network between midrange and tweeter.'],
          apply: { mode: 'passive', biamp: true, dspEq: 0 },
          current: layout === 'biamp',
        }
      : {
          id: 'biamp',
          title: 'Bi-amp (woofer on the DSP, upper ways passive)',
          verdict: 'not applicable',
          why:
            n === 2
              ? 'With two ways, a woofer on its own channel and a tweeter on its own channel is the fully active layout.'
              : 'Needs at least three ways.',
          pros: [],
          cons: [],
        },
  );

  // Woofer and tweeter straight on the same channel.
  const share = zt / (zw + zt);
  const parallel = (zw * zt) / (zw + zt);
  out.push({
    id: 'direct',
    title: `${WAY_LABELS.main} and ${WAY_LABELS.tweeter.toLowerCase()} in series or in parallel on one channel, without a filter`,
    verdict: n > 1 ? 'not possible' : 'not applicable',
    why:
      n > 1
        ? `The ${WAY_LABELS.tweeter.toLowerCase()} would get the whole band: bass and mids at full level destroy a tweeter in seconds (its resonance is ${top.driver?.driver.ts.fs ? `at ${Math.round(top.driver.driver.ts.fs.value)} Hz` : 'far above the bass'}), and the woofer would play up into its breakup. In series the drivers also share the voltage by their impedances (here ${Math.round(share * 100)} % of the voltage on the ${WAY_LABELS.tweeter.toLowerCase()} and ${Math.round((1 - share) * 100)} % on the ${WAY_LABELS.main.toLowerCase()}, at every frequency); in parallel the amplifier sees ${parallel.toFixed(1)} Ω.`
        : 'One driver.',
    pros: [],
    cons: [],
  });

  out.push({
    id: 'series-crossover',
    title:
      'Series crossover: drivers in series, a capacitor across the woofer and a coil across the tweeter',
    verdict: n === 2 ? 'conditional' : 'not applicable',
    why:
      n === 2
        ? `It exists (first order, 6 dB/oct) but uses the same single channel as the parallel passive crossover: it saves no channel. It needs drivers of equal impedance (here ${zw} Ω and ${zt} Ω), each driver's impedance moves the other's filter, and a 6 dB/oct high-pass at ${Math.round(fTop)} Hz protects a tweeter poorly. Boxwright does not compute it; the parallel passive crossover does the same job better.`
        : 'Two-way speakers only.',
    pros: n === 2 ? ['Two parts.', 'The amplifier sees a fairly resistive load.'] : [],
    cons:
      n === 2
        ? ['First order only.', 'Equal impedances needed.', 'Interaction between drivers.']
        : [],
  });

  if (main.kind === 'fullrange' && n === 2) {
    const loud = sens[1] !== undefined && sens[0] !== undefined ? sens[1]! - sens[0]! : undefined;
    out.push({
      id: 'fullrange-cap',
      title: 'Full-range unfiltered, tweeter on a capacitor (super-tweeter)',
      verdict: 'conditional',
      why: `The ${main.model} is a full-range driver: it can play the whole band, and a tweeter behind a capacitor (and an L-pad${loud !== undefined && loud > 0 ? `: it is ${loud.toFixed(1)} dB more sensitive` : ''}) only adds the top octave. Cheapest two-way, one channel; the cost-optimised passive crossover is the closest computed design.`,
      channels: 1,
      dspOutputs: 0,
      pros: ['Two or three parts.', 'No coil in series with the full-range.'],
      cons: [
        'Both drivers play together above the tweeter point: lobing and comb filtering off axis.',
        'A first-order high-pass gives the tweeter little protection: keep the point high.',
      ],
      apply: { mode: 'passive', goal: 'cost', dspEq: 0, biamp: false },
    });
  }

  out.push({
    id: 'identical',
    title: 'Two identical drivers on one channel (dual woofer, MTM)',
    verdict: 'not applicable',
    why: `Fine for two identical drivers playing the same way: in parallel the load is halved (two ${zw} Ω: ${zw / 2} Ω) and the level rises 6 dB at the same voltage (3 dB of it from the doubled power); in series the load doubles (${zw * 2} Ω) and the level stays that of one driver at the same voltage, each taking half the power. Boxwright models one driver per way so far.`,
    pros: ['Halves the channels for that way.', 'More cone area: more output, less excursion.'],
    cons: ['Parallel: check the amplifier is stable at half the impedance.'],
  });

  out.push({
    id: 'mono-bass',
    title: 'Left and right woofers on one channel (mono bass)',
    verdict: fLow <= 120 ? 'conditional' : 'not possible',
    why:
      fLow <= 120
        ? `Below about 120 Hz the ear does not locate sound, so a shared bass channel (2.1) works if the woofers are crossed at ${Math.round(fLow)} Hz.`
        : `The ${WAY_LABELS.main.toLowerCase()} plays up to ${Math.round(fLow)} Hz: it carries the stereo image (voices, instruments), so left and right must stay separate. Mono bass only suits a subwoofer below ~120 Hz.`,
    pros: fLow <= 120 ? ['One channel less.'] : [],
    cons: fLow <= 120 ? ['The woofers must be wired with the same polarity and level.'] : [],
  });

  out.push({
    id: 'per-speaker-dsp',
    title: 'One DSP amplifier board inside each speaker (active speaker)',
    verdict: layout === 'passive' ? 'conditional' : 'possible',
    why: `Same channel count, but each speaker is self-contained: a mono input, a 1-in / ${Math.max(1, sys.channels.length)}-out DSP amplifier board, a power supply. Choose "Inside the box" in Electronics so the box keeps its net volume.`,
    channels: sys.channels.length,
    pros: [
      'Short speaker wires, one cable (or wireless) per speaker.',
      'The preset travels with the speaker.',
    ],
    cons: ['Mains power in each speaker.', 'Heat and vibration for the electronics.'],
  });

  out.push({
    id: 'bridged',
    title: 'Bridged amplifier channels (BTL)',
    verdict: 'conditional',
    why: `Two amplifier channels bridged act as one with about four times the power into twice the impedance: it reduces the channels of the amplifier, not the DSP outputs. Most bridged amplifiers want 8 Ω or more${zw < 8 ? `: the ${zw} Ω ${WAY_LABELS.main.toLowerCase()} may be too low` : ''}; check the datasheet.`,
    pros: ['More power for the woofer from a cheap multichannel amplifier.'],
    cons: ['Higher minimum impedance.', 'Uses two channels for one.'],
  });

  return out;
}
