import type { Driver, Sourced } from '../types.ts';
import { slug } from './slug.ts';

/** Boxdex cone driver file (https://github.com/blamas/boxdex, docs/data-model.md). */
export interface BoxdexCone {
  type?: string;
  brand: string;
  model: string;
  sizeInch?: number;
  impedanceOhm?: number;
  peW?: number;
  datasheetUrl?: string;
  fsHz?: number;
  qts?: number;
  qes?: number;
  qms?: number;
  vasL?: number;
  sdCm2?: number;
  xmaxMm?: number;
  reOhm?: number;
  bl?: number;
  mmsG?: number;
  sensitivityDb?: number;
}

export interface BoxdexOrigin {
  /** Repository path of the file, e.g. data/drivers/cone/audax/audax-180040a-16.json */
  path: string;
  /** Commit the file was read from. */
  commit: string;
  retrievedAt?: string;
}

/** Map a Boxdex cone driver to the Boxwright model. Values are converted to SI. */
export function fromBoxdex(input: BoxdexCone, origin: BoxdexOrigin): Driver {
  const fileId =
    origin.path
      .split('/')
      .pop()
      ?.replace(/\.json$/, '') ?? slug(input.model);
  const sources: Driver['sources'] = {
    boxdex: {
      type: 'database',
      label: 'Boxdex (CC0-1.0), mostly from third-party aggregators',
      url: `https://github.com/blamas/boxdex/blob/${origin.commit}/${origin.path}`,
      ...(origin.retrievedAt ? { retrievedAt: origin.retrievedAt } : {}),
    },
  };
  if (input.datasheetUrl) {
    sources.datasheet = { type: 'manufacturer', label: 'Datasheet', url: input.datasheetUrl };
  }
  const v = (value: number | undefined, factor: number, unit: string): Sourced | undefined =>
    value === undefined || !Number.isFinite(value)
      ? undefined
      : { value: value * factor, unit, source: 'boxdex', status: 'published' };

  const pick = <T extends Record<string, Sourced | undefined>>(o: T) =>
    Object.fromEntries(Object.entries(o).filter(([, s]) => s !== undefined)) as {
      [K in keyof T]?: Sourced;
    };

  return {
    schemaVersion: 1,
    id: `boxdex/${fileId}`,
    brand: input.brand,
    model: input.model,
    kind: 'woofer',
    license: 'CC0-1.0',
    sources,
    ts: pick({
      fs: v(input.fsHz, 1, 'Hz'),
      qts: v(input.qts, 1, ''),
      qes: v(input.qes, 1, ''),
      qms: v(input.qms, 1, ''),
      vas: v(input.vasL, 1e-3, 'm^3'),
      sd: v(input.sdCm2, 1e-4, 'm^2'),
      xmax: v(input.xmaxMm, 1e-3, 'm'),
      re: v(input.reOhm, 1, 'ohm'),
      bl: v(input.bl, 1, 'T*m'),
      mms: v(input.mmsG, 1e-3, 'kg'),
    }),
    electrical: pick({
      zNominal: v(input.impedanceOhm, 1, 'ohm'),
      powerRms: v(input.peW, 1, 'W'),
      sensitivity: v(input.sensitivityDb, 1, 'dB'),
    }),
    mechanical: pick({
      nominalSize: v(input.sizeInch, 0.0254, 'm'),
    }),
  };
}
