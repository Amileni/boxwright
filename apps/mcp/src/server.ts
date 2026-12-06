#!/usr/bin/env node
import { writeFileSync } from 'node:fs';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { compareKits, computeProject } from '@boxwright/project';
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
