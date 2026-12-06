import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseCurve, parseDriver, type Driver } from '@boxwright/drivers';
import {
  CROSSOVER_KITS,
  amplifierPower,
  computeProject,
  crossoverParts,
  newProject,
  pairScore,
  parseProject,
  portRouteText,
  speakerImpedance,
  suggestPartners,
  type FormatId,
  type Project,
  type ProjectResult,
} from '@boxwright/project';

/**
 * What the MCP tools work with: the curated driver bank and materials read
 * from the repository, and compact summaries of computed projects.
 */

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');

let bankCache: Driver[] | undefined;
/** The curated bank (data/drivers), example drivers left out. */
export function bank(): Driver[] {
  if (bankCache) return bankCache;
  const dir = join(ROOT, 'data', 'drivers');
  const out: Driver[] = [];
  for (const brand of readdirSync(dir)) {
    for (const file of readdirSync(join(dir, brand))) {
      if (!file.endsWith('.json')) continue;
      const r = parseDriver(JSON.parse(readFileSync(join(dir, brand, file), 'utf8')));
      if (r.ok && !r.driver.brand.startsWith('Example')) out.push(r.driver);
    }
  }
  bankCache = out;
  return out;
}

interface Material {
  id: string;
  name: string;
  density: number;
}
let materialsCache: Material[] | undefined;
export function materials(): Material[] {
  materialsCache ??= (
    JSON.parse(readFileSync(join(ROOT, 'data', 'materials.json'), 'utf8')) as {
      materials: Material[];
    }
  ).materials;
  return materialsCache;
}
export const densityOf = (id: string) => materials().find((m) => m.id === id)?.density;

/** A driver by id ("dayton-audio/rs150-8") or by model ("RS150-8"), case ignored. */
export function findDriver(ref: string): Driver | undefined {
  const r = ref.trim().toLowerCase();
  return bank().find((d) => d.id === r || d.model.toLowerCase() === r);
}

export function driverLine(d: Driver) {
  return {
    id: d.id,
    brand: d.brand,
    model: d.model,
    kind: d.kind,
    impedance: d.electrical.zNominal?.value,
    fs: d.ts.fs?.value,
    qts: d.ts.qts?.value,
    sensitivity: d.electrical.sensitivity
      ? `${d.electrical.sensitivity.value} ${d.electrical.sensitivity.unit}`
      : undefined,
    powerRms: d.electrical.powerRms?.value,
    sizeInches: d.mechanical.nominalSize
      ? +(d.mechanical.nominalSize.value / 0.0254).toFixed(2)
      : undefined,
    back: d.back,
  };
}

export function searchDrivers(query = '', kind?: string, limit = 20) {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  return bank()
    .filter((d) => !kind || d.kind === kind)
    .filter((d) => words.every((w) => `${d.brand} ${d.model} ${d.id}`.toLowerCase().includes(w)))
    .slice(0, limit)
    .map(driverLine);
}

export function partners(
  role: 'main' | 'mid' | 'tweeter',
  chosen: { main?: string; mid?: string; tweeter?: string },
  limit = 5,
) {
  const pick = (ref?: string) => (ref ? findDriver(ref) : undefined);
  const main = pick(chosen.main);
  const mid = pick(chosen.mid);
  const tweeter = pick(chosen.tweeter);
  return suggestPartners(
    role,
    { ...(main ? { main } : {}), ...(mid ? { mid } : {}), ...(tweeter ? { tweeter } : {}) },
    bank(),
    limit,
  ).map((p) => ({
    driver: driverLine(p.driver),
    score: p.score.score,
    grade: p.score.grade,
    crossover: p.pairs.map((x) => x.freq),
    checks: p.score.checks.map((c) => `${c.ok ? 'ok' : '!'} ${c.text}`),
  }));
}

export function pair(low: string, high: string, role: 'mid' | 'tweeter') {
  const a = findDriver(low);
  const b = findDriver(high);
  if (!a || !b) throw new Error(`Unknown driver: ${!a ? low : high}`);
  const s = pairScore(a, b, role);
  return {
    score: s.score,
    grade: s.grade,
    crossover: s.freq,
    window: s.window.map(Math.round),
    checks: s.checks.map((c) => `${c.ok ? 'ok' : '!'} ${c.text}`),
  };
}

export interface DesignInput {
  name?: string;
  format?: FormatId;
  environment?: 'indoor' | 'outdoor';
  roomSize?: 'small' | 'large';
  listening?: 'quiet' | 'party';
  driver: string;
  mid?: string;
  tweeter?: string;
  load?: 'sealed' | 'vented' | 'passive-radiator';
  portStyle?: 'tube' | 'printed';
  portFace?: 'auto' | 'front' | 'rear' | 'bottom' | 'left' | 'right';
  material?: string;
  thickness?: number;
  impedance?: number;
  filters?: 'none' | 'digital' | 'passive';
  crossover?: 'active' | 'passive';
  goal?: 'precision' | 'cost';
  kit?: string;
  placement?: 'free' | 'wall';
}

/** A complete project from a few choices; everything else is automatic. */
export function design(input: DesignInput): Project {
  const p = newProject(`mcp-${Date.now().toString(36)}`, input.name ?? 'Speaker from Claude');
  p.context = {
    format: input.format ?? 'any',
    environment: input.environment ?? 'indoor',
    roomSize: input.roomSize ?? 'small',
    listening: input.listening ?? 'quiet',
  };
  const main = findDriver(input.driver);
  if (!main) throw new Error(`Unknown driver: ${input.driver}. Use search_drivers.`);
  p.driver = main;
  p.load = {
    radiatorFace: 'rear',
    ...(input.load ? { kind: input.load } : {}),
    ...(input.portStyle ? { portStyle: input.portStyle } : {}),
    ...(input.portFace && input.portFace !== 'auto' ? { portFace: input.portFace } : {}),
  };
  p.enclosure = {
    ...p.enclosure,
    materialId: input.material ?? 'mdf',
    thickness: input.thickness ?? 0.018,
  };
  if (input.impedance) p.targets.impedance = input.impedance;
  const ways: NonNullable<Project['ways']> = [];
  for (const role of ['mid', 'tweeter'] as const) {
    const ref = input[role];
    if (!ref) continue;
    const d = findDriver(ref);
    if (!d) throw new Error(`Unknown driver: ${ref}. Use search_drivers.`);
    ways.push({ role, driver: d });
  }
  if (ways.length) {
    p.ways = ways;
    p.crossover = {
      mode: input.crossover ?? 'passive',
      points: [],
      ...(input.goal ? { goal: input.goal } : {}),
      ...(input.kit ? { kit: input.kit } : {}),
    };
  }
  if (input.filters || input.placement || ways.length) {
    p.filters = {
      mode: ways.length ? 'none' : (input.filters ?? 'none'),
      electronics: 'outside',
      ...(input.placement ? { placement: input.placement } : {}),
    };
  }
  return p;
}

/** Validate a project given as an object or a JSON string. */
export function loadProject(project: unknown): Project {
  const json = typeof project === 'string' ? JSON.parse(project) : project;
  const r = parseProject(json);
  if (!r.ok) throw new Error(`Invalid project: ${r.errors.slice(0, 5).join('; ')}`);
  return r.project;
}

export function readProjectFile(path: string): Project {
  return loadProject(readFileSync(path, 'utf8'));
}

/** Attach an FRD or ZMA file to a way of the project. */
export function attachCurve(
  project: Project,
  path: string,
  way: 'main' | 'mid' | 'tweeter',
  kind: 'frd' | 'zma',
): Project {
  const r = parseCurve(readFileSync(path, 'utf8'));
  if (!r.ok) throw new Error(r.errors.join(' '));
  const curve = { name: path.split(/[\\/]/).at(-1)!, ...r.curve };
  const p = structuredClone(project);
  if (way === 'main') p.main = { ...(p.main ?? {}), [kind]: curve };
  else {
    const w = p.ways?.find((x) => x.role === way);
    if (!w) throw new Error(`The project has no ${way}.`);
    w[kind] = curve;
  }
  return p;
}

const r1 = (x: number | undefined, k = 1) => (x === undefined ? undefined : +x.toFixed(k));
const mm = (m: number) => Math.round(m * 1000);

/** What matters in a computed project, compact enough to read. */
export function summarise(
  project: Project,
  result: ProjectResult = computeProject(project, densityOf),
) {
  const sel = result.selected;
  const box = result.box;
  const sys = result.system;
  const at = (f: number) => sel?.response.freq.findIndex((x) => x >= f) ?? -1;
  const z = sel ? speakerImpedance(project, result) : undefined;
  const parts = sys ? crossoverParts(sys) : [];
  const amp = amplifierPower(project, result);
  const dev = sys
    ? sys.sum.db.flatMap((v, i) =>
        sys.sum.freq[i]! >= 150 && sys.sum.freq[i]! <= 15000 ? [Math.abs(v - sys.target[i]!)] : [],
      )
    : [];
  return {
    name: project.name,
    drivers: {
      main: project.driver ? `${project.driver.brand} ${project.driver.model}` : undefined,
      ...Object.fromEntries(
        (project.ways ?? []).map((w) => [
          w.role,
          w.driver ? `${w.driver.brand} ${w.driver.model}` : undefined,
        ]),
      ),
    },
    loading: sel && {
      kind: sel.kind,
      netVolumeL: r1(sel.load.vb * 1000),
      tuningHz: r1(sel.response.fb),
      f3Hz: r1(sel.f3),
      f10Hz: r1(sel.f10),
      notes: sel.notes.map((n) => n.message),
    },
    box: box && {
      outsideMm: {
        width: mm(box.external.width),
        height: mm(box.external.height),
        depth: mm(box.external.depth),
      },
      grossL: r1(box.grossVolume * 1000),
      netL: r1(box.netVolume * 1000),
      feetMm: box.feetHeight ? mm(box.feetHeight) : undefined,
      warnings: box.warnings,
    },
    port: result.portRoutes?.[0]
      ? {
          diameterMm: sel?.load.kind === 'vented' ? mm(sel.load.port.diameter) : undefined,
          lengthMm: sel?.load.kind === 'vented' ? mm(sel.load.port.length) : undefined,
          route: portRouteText(result.portRoutes[0], project.load.portStyle ?? 'tube'),
        }
      : undefined,
    midChamber: result.chamber && {
      style: result.chamber.style,
      volumeL: r1(result.chamber.volume * 1000, 2),
      fits: result.chamber.fits,
      reason: result.chamber.reason,
    },
    responseDb:
      sel && result.baffle
        ? Object.fromEntries(
            [50, 100, 200, 500, 1000, 2000, 5000, 10000].map((f) => {
              const i = at(f);
              const v = sys ? sys.sum.db[i] : sel.response.spl[i]! + result.baffle![i]!;
              return [`${f}Hz`, r1(v)];
            }),
          )
        : undefined,
    filters: result.filters && {
      mode: result.filters.mode,
      deviationDb: [r1(result.filters.errorBefore, 2), r1(result.filters.errorAfter, 2)],
      dspBands: result.filters.digital && [
        ...(result.filters.digital.highPass ? [result.filters.digital.highPass] : []),
        ...result.filters.digital.bands,
      ],
      preampDb: result.filters.digital?.preamp,
      network: result.filters.passive?.parts.map((p) => `${p.ref} ${p.value} ${p.spec}`),
      notes: result.filters.notes,
    },
    crossover: sys &&
      sys.ways.length > 1 && {
        mode: project.crossover?.mode,
        board: sys.kit ? `${sys.kit.brand} ${sys.kit.model}` : undefined,
        points: sys.points.map((p) => `${p.family}${p.order * 6} at ${Math.round(p.freq)} Hz`),
        ways: sys.ways.map((w) => ({
          way: w.label,
          gainDb: w.gain,
          inverted: w.inverted,
          delayMs: w.delay ? r1(w.delay * 1000, 3) : undefined,
          eq: w.eq,
        })),
        deviationFromExpectedDb: dev.length
          ? {
              rms: r1(Math.sqrt(dev.reduce((a, b) => a + b * b, 0) / dev.length), 2),
              worst: r1(Math.max(...dev)),
            }
          : undefined,
        parts: parts.map((p) => ({
          ref: p.ref,
          kind: p.part.kind,
          value:
            p.part.kind === 'L'
              ? `${+(p.part.value * 1e3).toPrecision(3)} mH`
              : p.part.kind === 'C'
                ? `${+(p.part.value * 1e6).toPrecision(3)} uF`
                : `${p.part.value} ohm`,
          tolerance: `±${Math.round(p.tolerance * 100)} %`,
          spec: p.spec,
          way: sys.ways[p.way]!.label,
          priceEur: Math.round(p.price),
        })),
        totalEur: parts.length ? Math.round(parts.reduce((a, p) => a + p.price, 0)) : undefined,
        notes: sys.notes,
      },
    impedance: z && { nominalOhm: z.nominal, minOhm: r1(z.min, 2), atHz: Math.round(z.minFreq) },
    amplifier: amp && {
      forListenerDb: amp.spl,
      distanceM: amp.distance,
      peakHeadroomDb: amp.headroom,
      channels: amp.channels.map((c) => ({
        channel: c.label,
        loadOhm: c.impedance,
        averageW: r1(c.average),
        peakW: Math.round(c.peak),
        recommendedW: c.recommended,
        limitedByDriver: c.limitedByDriver ?? false,
        driverRmsW: c.driverRms,
      })),
      notes: amp.notes,
    },
  };
}

export const kitList = () =>
  CROSSOVER_KITS.map((k) => ({
    id: k.id,
    name: `${k.brand} ${k.model}`,
    ways: k.ways,
    points: k.points,
    impedance: k.impedance,
    url: k.url,
    note: k.note,
  }));
