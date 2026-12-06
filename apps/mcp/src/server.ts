#!/usr/bin/env node
import { writeFileSync } from 'node:fs';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { compareKits, computeProject, kitById, wiringOptions } from '@boxwright/project';
import { z } from 'zod';
import {
  attachCurve,
  densityOf,
  design,
  findDriver,
  type DesignInput,
  kitList,
  loadProject,
  pair,
  partners,
  readProjectFile,
  searchDrivers,
  summarise,
} from './boxwright.ts';
import { compareSpecs, downloadMeasurements, findProduct, readProduct, slug } from './retailer.ts';

/**
 * Boxwright as an MCP server (stdio): the same calculations as the web app,
 * as tools an assistant can call. Projects travel as the app's own
 * `.boxwright.json` objects, so a design made here opens in the app (Projects ›
 * Import file) and the other way round.
 */
const server = new McpServer({ name: 'boxwright', version: '0.1.0' });

const json = (value: unknown) => ({
  content: [{ type: 'text' as const, text: JSON.stringify(value, null, 2) }],
});
const fail = (e: unknown) => ({
  content: [
    { type: 'text' as const, text: `Error: ${e instanceof Error ? e.message : String(e)}` },
  ],
  isError: true,
});
const run =
  <A>(fn: (args: A) => unknown) =>
  async (args: A) => {
    try {
      return json(await fn(args));
    } catch (e) {
      return fail(e);
    }
  };

/** A project given inline (object or JSON text) or as a file path. */
const projectArg = {
  project: z
    .union([z.record(z.string(), z.unknown()), z.string()])
    .optional()
    .describe(
      'The project, as the object returned by design_speaker or a .boxwright.json content.',
    ),
  path: z.string().optional().describe('Or the path of a .boxwright.json file.'),
};
const getProject = (a: {
  project?: unknown;
  path?: string | undefined;
}): ReturnType<typeof loadProject> => {
  if (a.path) return readProjectFile(a.path);
  if (a.project) return loadProject(a.project);
  throw new Error('Give a project or a path.');
};

server.registerTool(
  'search_drivers',
  {
    description:
      'Search the curated driver bank (woofers, full-range, midranges, tweeters, passive radiators) by brand or model words. Returns ids to use in the other tools.',
    inputSchema: {
      query: z.string().optional().describe('Words to match, e.g. "dayton rs150" or "tweeter".'),
      kind: z.enum(['woofer', 'midrange', 'tweeter', 'fullrange', 'passive-radiator']).optional(),
      limit: z.number().int().min(1).max(100).optional(),
    },
  },
  run((a) => searchDrivers(a.query, a.kind, a.limit)),
);

server.registerTool(
  'get_driver',
  {
    description:
      'Full record of one driver: every T/S, electrical and mechanical value with its source.',
    inputSchema: {
      id: z.string().describe('Driver id ("dayton-audio/pc83-4") or model ("PC83-4").'),
    },
  },
  run((a) => {
    const d = findDriver(a.id);
    if (!d) throw new Error(`Unknown driver: ${a.id}`);
    return d;
  }),
);

server.registerTool(
  'suggest_partners',
  {
    description:
      'Drivers of the bank that suit the ones already chosen, best first, with the pairing score (crossover window, sensitivity, spacing, power) and the suggested crossover frequency.',
    inputSchema: {
      role: z.enum(['main', 'mid', 'tweeter']).describe('The way to fill.'),
      main: z.string().optional(),
      mid: z.string().optional(),
      tweeter: z.string().optional(),
      limit: z.number().int().min(1).max(20).optional(),
    },
  },
  run((a) =>
    partners(
      a.role,
      {
        ...(a.main ? { main: a.main } : {}),
        ...(a.mid ? { mid: a.mid } : {}),
        ...(a.tweeter ? { tweeter: a.tweeter } : {}),
      },
      a.limit,
    ),
  ),
);

server.registerTool(
  'pair_score',
  {
    description: 'How well two neighbouring ways suit each other (0–100), and why.',
    inputSchema: {
      low: z.string().describe('Woofer or midrange.'),
      high: z.string().describe('Midrange or tweeter.'),
      role: z.enum(['mid', 'tweeter']).describe('Role of the higher driver.'),
    },
  },
  run((a) => pair(a.low, a.high, a.role)),
);

server.registerTool(
  'design_speaker',
  {
    description:
      'Design a complete speaker from a few choices (everything else automatic: loading, box, port route, crossover…). Returns the project (to pass to the other tools or save) and its summary.',
    inputSchema: {
      name: z.string().optional(),
      driver: z.string().describe('Main driver (woofer or full-range): id or model.'),
      mid: z.string().optional().describe('Midrange for a 3-way.'),
      tweeter: z.string().optional().describe('Tweeter for a 2- or 3-way.'),
      format: z.enum(['portable', 'bookshelf', 'floor', 'party', 'subwoofer', 'any']).optional(),
      environment: z.enum(['indoor', 'outdoor']).optional(),
      roomSize: z.enum(['small', 'large']).optional(),
      listening: z.enum(['quiet', 'party']).optional(),
      load: z
        .enum(['sealed', 'vented', 'passive-radiator'])
        .optional()
        .describe('Default: the recommended one.'),
      portStyle: z.enum(['tube', 'printed']).optional(),
      portFace: z.enum(['auto', 'front', 'rear', 'bottom', 'left', 'right']).optional(),
      material: z
        .string()
        .optional()
        .describe('Material id from data/materials.json, default mdf.'),
      thickness: z.number().positive().optional().describe('Panel thickness, m (default 0.018).'),
      impedance: z.number().positive().optional().describe('Target speaker impedance, Ω.'),
      filters: z.enum(['none', 'digital', 'passive']).optional().describe('One-way filters.'),
      crossover: z
        .enum(['active', 'passive'])
        .optional()
        .describe('Multi-way crossover, default passive.'),
      goal: z.enum(['precision', 'cost']).optional().describe('Passive crossover goal.'),
      kit: z.string().optional().describe('Ready-made crossover board id (list_crossover_boards).'),
      placement: z.enum(['free', 'wall']).optional(),
    },
  },
  run((a) => {
    const project = design(a as DesignInput);
    return { summary: summarise(project), project };
  }),
);

server.registerTool(
  'analyse_project',
  {
    description:
      'Compute a project (inline or a .boxwright.json file) and summarise it: loading, box, port, response, filters or crossover with its parts and tolerances, impedance.',
    inputSchema: projectArg,
  },
  run((a) => summarise(getProject(a))),
);

server.registerTool(
  'update_project',
  {
    description:
      'Apply changes to a project (a JSON merge: objects are merged, other values replaced) and return the new project and its summary. E.g. {"crossover":{"goal":"cost"}} or {"load":{"portFace":"rear"}}.',
    inputSchema: { ...projectArg, changes: z.record(z.string(), z.unknown()) },
  },
  run((a) => {
    const merge = (base: unknown, patch: unknown): unknown => {
      if (patch === null) return undefined;
      if (
        typeof patch !== 'object' ||
        Array.isArray(patch) ||
        typeof base !== 'object' ||
        base === null ||
        Array.isArray(base)
      )
        return patch;
      const out: Record<string, unknown> = { ...(base as Record<string, unknown>) };
      for (const [k, v] of Object.entries(patch)) {
        const m = merge(out[k], v);
        if (m === undefined) delete out[k];
        else out[k] = m;
      }
      return out;
    };
    const project = loadProject(merge(getProject(a), a.changes));
    return { summary: summarise(project), project };
  }),
);

server.registerTool(
  'import_curve',
  {
    description:
      "Attach a driver's measured FRD (response) or ZMA (impedance) text file to a way of the project; the box simulation, filters and crossover then use it.",
    inputSchema: {
      ...projectArg,
      file: z.string().describe('Path of the .frd or .zma file.'),
      way: z.enum(['main', 'mid', 'tweeter']),
      kind: z.enum(['frd', 'zma']),
    },
  },
  run((a) => {
    const project = attachCurve(getProject(a), a.file, a.way, a.kind);
    return { summary: summarise(project), project };
  }),
);

server.registerTool(
  'wiring_options',
  {
    description:
      'Every way to wire the speaker to its amplifiers (fully active, passive, DSP in front of a passive crossover, bi-amp, series or parallel drivers, series crossover, mono bass, bridged amplifiers…): verdict for this project, DSP outputs and amplifier channels, pros and cons, and the crossover settings that select the ones Boxwright computes (apply them with update_project).',
    inputSchema: projectArg,
  },
  run((a) => {
    const project = getProject(a);
    return wiringOptions(project, computeProject(project, densityOf));
  }),
);

server.registerTool(
  'list_crossover_boards',
  { description: 'Ready-made passive crossover boards Boxwright can simulate.', inputSchema: {} },
  run(() => kitList()),
);

server.registerTool(
  'compare_crossovers',
  {
    description:
      'The calculated passive crossover against every ready-made board with as many ways, simulated on the project drivers, best first (deviation from the expected curve, lowest impedance).',
    inputSchema: projectArg,
  },
  run((a) =>
    compareKits(getProject(a), densityOf).map((c) => ({
      crossover: c.kit ? `${c.kit.brand} ${c.kit.model} (${c.kit.id})` : 'Calculated by Boxwright',
      rmsDb: +c.rms.toFixed(2),
      worstDb: +c.worst.toFixed(1),
      minImpedanceOhm: c.minImpedance && +c.minImpedance.toFixed(2),
    })),
  ),
);

/** A product page address, a bank driver or a crossover board → its page and bank record. */
async function retailerProduct(ref: string) {
  if (/^https?:\/\//.test(ref)) return { url: ref, driver: undefined };
  const driver = findDriver(ref);
  const kit = driver ? undefined : kitById(ref);
  if (!driver && !kit) throw new Error(`Unknown driver or board: ${ref}. Give the page address.`);
  const brand = driver?.brand ?? kit!.brand;
  const model = driver?.model ?? kit!.model;
  return { url: await findProduct(brand, model), driver };
}

server.registerTool(
  'retailer_product',
  {
    description:
      'Read the Soundimports (soundimports.eu) product page of a driver or crossover board: price incl. VAT, availability, stock and restock date, the retailer specification list, links to the datasheet and measurement files, and, for a bank driver, its specifications compared with the bank. One page at a time, following the shop robots.txt (2 s between requests, cached for an hour).',
    inputSchema: {
      ref: z
        .string()
        .describe(
          'Bank driver id or model ("PC83-4"), crossover board id ("dayton-xo2w-2.5k") or a soundimports.eu product page address.',
        ),
    },
  },
  run(async (a) => {
    const { url, driver } = await retailerProduct(a.ref);
    const product = await readProduct(url);
    const comparison = driver ? compareSpecs(product.specs, driver) : undefined;
    const differences = comparison?.filter((c) => Math.abs(c.differencePct ?? 0) > 3);
    return {
      ...product,
      ...(driver
        ? {
            bankDriver: driver.id,
            comparison,
            note: differences?.length
              ? `Differs from the bank by more than 3 % on: ${differences.map((d) => d.field).join(', ')}. The bank keeps the maker's figures; check the datasheet.`
              : 'Matches the bank within 3 %.',
          }
        : {}),
    };
  }),
);

server.registerTool(
  'retailer_measurements',
  {
    description:
      "Download a driver's measurement archive from Soundimports and keep its FRD (response, per angle) and ZMA (impedance) files. Give a project and a way to attach the on-axis FRD and the ZMA to it directly; otherwise use the returned paths with import_curve.",
    inputSchema: {
      ref: z
        .string()
        .describe('Bank driver id or model, or a soundimports.eu product page address.'),
      dir: z
        .string()
        .optional()
        .describe('Folder to write the files to (default: a boxwright folder in the system temp).'),
      ...projectArg,
      way: z.enum(['main', 'mid', 'tweeter']).optional().describe('Way to attach the curves to.'),
    },
  },
  run(async (a) => {
    const { url } = await retailerProduct(a.ref);
    const product = await readProduct(url);
    const dir = a.dir ?? join(tmpdir(), 'boxwright', slug(product.sku ?? a.ref));
    const files = await downloadMeasurements(product, dir);
    if (!a.way || (!a.project && !a.path)) return { source: product.documents.measurements, files };
    let project = getProject(a);
    const frd = files.find((f) => f.kind === 'frd' && (f.angle ?? 0) === 0);
    const zma = files.find((f) => f.kind === 'zma');
    if (frd) project = attachCurve(project, frd.path, a.way, 'frd');
    if (zma) project = attachCurve(project, zma.path, a.way, 'zma');
    return { source: product.documents.measurements, files, summary: summarise(project), project };
  }),
);

server.registerTool(
  'save_project',
  {
    description:
      'Write the project to a .boxwright.json file, to open in the web app (Projects › Import file).',
    inputSchema: { ...projectArg, file: z.string().describe('Where to write it.') },
  },
  run((a) => {
    const project = getProject(a);
    computeProject(project, densityOf);
    writeFileSync(a.file, `${JSON.stringify(project, null, 2)}\n`);
    return { saved: a.file };
  }),
);

await server.connect(new StdioServerTransport());
