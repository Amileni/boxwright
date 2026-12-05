import type {
  Driver,
  DriverKind,
  ElectricalParam,
  MechanicalParam,
  Sourced,
  TsParam,
} from '../types.ts';
import { driverId } from './slug.ts';

/**
 * CSV import. One driver per row. Column names carry their unit, e.g.
 * `vas_l`, `sd_cm2`, `xmax_mm` (see data/examples/drivers-simple.csv).
 * Empty cells are missing values: they are left out, never filled in.
 */

type Target =
  | { group: 'ts'; param: TsParam; factor: number; unit: string }
  | { group: 'electrical'; param: ElectricalParam; factor: number; unit: string }
  | { group: 'mechanical'; param: MechanicalParam; factor: number; unit: string };

const COLUMNS: Record<string, Target> = {
  fs_hz: { group: 'ts', param: 'fs', factor: 1, unit: 'Hz' },
  qts: { group: 'ts', param: 'qts', factor: 1, unit: '' },
  qes: { group: 'ts', param: 'qes', factor: 1, unit: '' },
  qms: { group: 'ts', param: 'qms', factor: 1, unit: '' },
  vas_l: { group: 'ts', param: 'vas', factor: 1e-3, unit: 'm^3' },
  vas_m3: { group: 'ts', param: 'vas', factor: 1, unit: 'm^3' },
  re_ohm: { group: 'ts', param: 're', factor: 1, unit: 'ohm' },
  le_mh: { group: 'ts', param: 'le', factor: 1e-3, unit: 'H' },
  sd_cm2: { group: 'ts', param: 'sd', factor: 1e-4, unit: 'm^2' },
  sd_m2: { group: 'ts', param: 'sd', factor: 1, unit: 'm^2' },
  xmax_mm: { group: 'ts', param: 'xmax', factor: 1e-3, unit: 'm' },
  bl_tm: { group: 'ts', param: 'bl', factor: 1, unit: 'T*m' },
  mms_g: { group: 'ts', param: 'mms', factor: 1e-3, unit: 'kg' },
  cms_mm_per_n: { group: 'ts', param: 'cms', factor: 1e-3, unit: 'm/N' },
  z_nominal_ohm: { group: 'electrical', param: 'zNominal', factor: 1, unit: 'ohm' },
  power_w: { group: 'electrical', param: 'powerRms', factor: 1, unit: 'W' },
  sensitivity_db: { group: 'electrical', param: 'sensitivity', factor: 1, unit: 'dB' },
  nominal_size_in: { group: 'mechanical', param: 'nominalSize', factor: 0.0254, unit: 'm' },
  outer_diameter_mm: { group: 'mechanical', param: 'outerDiameter', factor: 1e-3, unit: 'm' },
  cutout_diameter_mm: { group: 'mechanical', param: 'cutoutDiameter', factor: 1e-3, unit: 'm' },
  depth_mm: { group: 'mechanical', param: 'depth', factor: 1e-3, unit: 'm' },
  magnet_diameter_mm: { group: 'mechanical', param: 'magnetDiameter', factor: 1e-3, unit: 'm' },
};

const KINDS: DriverKind[] = ['woofer', 'midrange', 'tweeter', 'fullrange', 'passive-radiator'];

/** Minimal RFC 4180 parser: quotes, escaped quotes, commas or semicolons. */
export function parseCsvRows(text: string): string[][] {
  const firstLine = text.split(/\r?\n/, 1)[0] ?? '';
  const sep =
    (firstLine.match(/;/g)?.length ?? 0) > (firstLine.match(/,/g)?.length ?? 0) ? ';' : ',';
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]!;
    if (quoted) {
      if (ch === '"' && text[i + 1] === '"') {
        cell += '"';
        i++;
      } else if (ch === '"') quoted = false;
      else cell += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === sep) {
      row.push(cell);
      cell = '';
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && text[i + 1] === '\n') i++;
      row.push(cell);
      rows.push(row);
      row = [];
      cell = '';
    } else cell += ch;
  }
  if (cell !== '' || row.length) {
    row.push(cell);
    rows.push(row);
  }
  return rows.filter((r) => r.some((c) => c.trim() !== ''));
}

export interface CsvImportResult {
  drivers: Driver[];
  errors: string[];
  warnings: string[];
}

export function importCsv(text: string, fileName = 'CSV file'): CsvImportResult {
  const rows = parseCsvRows(text);
  const errors: string[] = [];
  const warnings: string[] = [];
  const drivers: Driver[] = [];
  const header = rows[0]?.map((h) => h.trim().toLowerCase());
  if (!header) return { drivers, errors: ['Empty file.'], warnings };

  const iBrand = header.indexOf('brand');
  const iModel = header.indexOf('model');
  if (iBrand < 0 || iModel < 0) {
    return { drivers, errors: ['Columns "brand" and "model" are required.'], warnings };
  }
  const unknown = header.filter(
    (h) => !(h in COLUMNS) && !['brand', 'model', 'kind', 'source_url', 'back'].includes(h),
  );
  if (unknown.length) warnings.push(`Ignored columns: ${unknown.join(', ')}`);

  const today = new Date().toISOString().slice(0, 10);

  rows.slice(1).forEach((cells, r) => {
    const line = r + 2;
    const get = (name: string) => {
      const i = header.indexOf(name);
      return i >= 0 ? (cells[i] ?? '').trim() : '';
    };
    const brand = get('brand');
    const model = get('model');
    if (!brand || !model) {
      errors.push(`Line ${line}: brand and model are required.`);
      return;
    }
    const kindText = get('kind').toLowerCase();
    const kind = (KINDS as string[]).includes(kindText) ? (kindText as DriverKind) : 'woofer';
    const url = get('source_url');
    const back = get('back').toLowerCase();

    const driver: Driver = {
      schemaVersion: 1,
      id: driverId(brand, model),
      brand,
      model,
      kind,
      license: 'LicenseRef-Local',
      sources: {
        file: {
          type: 'file',
          label: fileName,
          retrievedAt: today,
          ...(url ? { url } : {}),
        },
      },
      ts: {},
      electrical: {},
      mechanical: {},
      ...(back === 'closed' || back === 'open' ? { back } : {}),
    };

    header.forEach((name, i) => {
      const target = COLUMNS[name];
      const text = (cells[i] ?? '').trim();
      if (!target || text === '') return;
      const n = Number(text.replace(',', '.'));
      if (!Number.isFinite(n)) {
        errors.push(`Line ${line}: "${name}" is not a number ("${text}").`);
        return;
      }
      const value: Sourced = {
        value: n * target.factor,
        unit: target.unit,
        source: 'file',
        status: 'published',
      };
      (driver[target.group] as Record<string, Sourced>)[target.param] = value;
    });
    drivers.push(driver);
  });

  return { drivers, errors, warnings };
}
