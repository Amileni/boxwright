import type { FilterFamily, Ladder, NetElement } from '@boxwright/engine';

/**
 * Ready-made passive crossover boards (DESIGN.md, section 10.15). Their part
 * values are not published: they are modelled as what they are, textbook
 * second-order networks calculated for a resistive load at their rated
 * impedance, and simulated with the real drivers. Specifications from the
 * makers' and retailers' pages (retrieved 2026-12-06).
 */
export interface CrossoverKit {
  id: string;
  brand: string;
  model: string;
  ways: 2 | 3;
  /** Crossover points, low to high. */
  points: { freq: number; family: FilterFamily; order: 2 }[];
  /** Load each way was designed for, Ω; several values when the board has a switch or versions. */
  impedance: { woofer: number[]; mid?: number[]; tweeter: number[] };
  url: string;
  /** What is assumed beyond the published data. */
  note: string;
}

const xo2w = (freq: number, url: string): CrossoverKit => ({
  id: `dayton-xo2w-${freq / 1000}k`,
  brand: 'Dayton Audio',
  model: `XO2W-${freq / 1000}K`,
  ways: 2,
  points: [{ freq, family: 'LR', order: 2 }],
  impedance: { woofer: [4, 8], tweeter: [8] },
  url,
  note: 'Linkwitz-Riley 12 dB/oct (published); tweeter section for 8 Ω, woofer section 4 or 8 Ω.',
});

export const CROSSOVER_KITS: CrossoverKit[] = [
  xo2w(2000, 'https://daytonaudio.com/product/592/xo2w-2k-2-way-crossover-2-000-hz'),
  xo2w(2500, 'https://www.daytonaudio.com/product/593/xo2w-2-5k-2-way-crossover-2-500-hz'),
  xo2w(3000, 'https://www.parts-express.com/Dayton-Audio-XO2W-3K-2-Way-Crossover-3-000-Hz-260-144'),
  xo2w(
    3500,
    'https://www.parts-express.com/Dayton-Audio-XO2W-3.5K-2-Way-Crossover-3-500-Hz-260-146',
  ),
  xo2w(
    4500,
    'https://www.parts-express.com/Dayton-Audio-XO2W-4.5K-2-Way-Crossover-4-500-Hz-260-148',
  ),
  {
    id: 'visaton-hw-2-70-ng',
    brand: 'Visaton',
    model: 'HW 2/70 NG',
    ways: 2,
    points: [{ freq: 3000, family: 'BW', order: 2 }],
    impedance: { woofer: [4, 8], tweeter: [4, 8] },
    url: 'https://www.buerklin.com/en/p/visaton/accessories-for-signal-transmitters/hw-2-70-ng-8-ohm/43M910',
    note: '12 dB/oct at 3 kHz (published), 4 Ω and 8 Ω versions; Butterworth alignment assumed.',
  },
  {
    id: 'monacor-dn-20',
    brand: 'Monacor',
    model: 'DN-20',
    ways: 2,
    points: [{ freq: 2000, family: 'BW', order: 2 }],
    impedance: { woofer: [8], tweeter: [8] },
    url: 'https://www.thomann.de/ie/monacor_dn_20.htm',
    note: '12 dB/oct at 2 kHz for 8 Ω (published); Butterworth alignment assumed.',
  },
  {
    id: 'visaton-hw-3-120-ng',
    brand: 'Visaton',
    model: 'HW 3/120 NG',
    ways: 3,
    points: [
      { freq: 800, family: 'BW', order: 2 },
      { freq: 5000, family: 'BW', order: 2 },
    ],
    impedance: { woofer: [4, 8], mid: [4, 8], tweeter: [4, 8] },
    url: 'https://www.conrad.com/en/p/visaton-hw-3-120-ng-8-ohm-3-way-crossover-8-300281.html',
    note: '12 dB/oct at 800 Hz and 5 kHz (published), 4 Ω and 8 Ω versions; Butterworth alignment assumed.',
  },
];

export const kitById = (id: string | undefined) => CROSSOVER_KITS.find((k) => k.id === id);

/** The rating of the board (or its switch) closest to the driver's. */
export function kitLoad(options: number[], driver: number | undefined): number {
  const z = driver ?? options[0]!;
  return options.reduce((a, b) => (Math.abs(b - z) < Math.abs(a - z) ? b : a));
}

/**
 * The network of one way of a board: high-pass (series C, shunt L) and/or
 * low-pass (series L, shunt C), second order, for a resistive load R.
 * Q = 0.5 (Linkwitz-Riley) or 0.707 (Butterworth): C = Q / (ω0·R), L = R / (ω0·Q).
 */
export function kitLadder(kit: CrossoverKit, way: number, load: number): Ladder {
  const els: NetElement[] = [];
  const hp = kit.points[way - 1];
  const lp = kit.points[way];
  const q = (p: { family: FilterFamily }) => (p.family === 'LR' ? 0.5 : Math.SQRT1_2);
  if (hp) {
    const w0 = 2 * Math.PI * hp.freq;
    els.push(
      { place: 'series', parts: [{ kind: 'C', value: q(hp) / (w0 * load) }], role: 'filter' },
      { place: 'shunt', parts: [{ kind: 'L', value: load / (w0 * q(hp)) }], role: 'filter' },
    );
  }
  if (lp) {
    const w0 = 2 * Math.PI * lp.freq;
    els.push(
      { place: 'series', parts: [{ kind: 'L', value: load / (w0 * q(lp)) }], role: 'filter' },
      { place: 'shunt', parts: [{ kind: 'C', value: q(lp) / (w0 * load) }], role: 'filter' },
    );
  }
  return { elements: els, core: 'air' };
}
