import { PART_TYPES, type PartTypeId } from '@boxwright/engine';
import { driverSchema } from '@boxwright/drivers';
import { GOLDEN_RATIOS } from '@boxwright/geometry';
import { z } from 'zod';
import type { Project } from './types.ts';

const dims = z.object({
  width: z.number().positive(),
  height: z.number().positive(),
  depth: z.number().positive(),
});

const curve = z.object({
  name: z.string(),
  freq: z.array(z.number().positive()),
  magnitude: z.array(z.number()),
  phase: z.array(z.number()).optional(),
});

const measurements = z.object({
  frd: curve.optional(),
  zma: curve.optional(),
  splice: z.number().positive().optional(),
  acousticOffset: z.number().optional(),
  frdBaffle: z.enum(['half-space', 'in-box']).optional(),
});

// Custom passive crossover (CUSTOM_CROSSOVER.md, section 3).
const node = z.string().min(1).max(40);
const wayCircuit = z.object({
  parts: z
    .array(
      z
        .object({
          id: z.string().min(1),
          label: z.string(),
          kind: z.enum(['L', 'C', 'R']),
          value: z.number().nonnegative().finite(),
          nodes: z.tuple([node, node]),
          core: z.enum(['air', 'iron']).optional(),
          loss: z.number().nonnegative().finite().optional(),
          type: z.enum(Object.keys(PART_TYPES) as [PartTypeId, ...PartTypeId[]]).optional(),
          locked: z.boolean().optional(),
          edited: z.boolean().optional(),
        })
        .refine((p) => p.nodes[0] !== p.nodes[1], 'A part cannot join a node to itself.'),
    )
    .max(200),
  blocks: z.array(
    z.object({
      id: z.string().min(1),
      name: z.string(),
      role: z.enum(['filter', 'pad', 'zobel', 'baffle', 'high-pass', 'low-pass']).optional(),
      parts: z.array(z.string()),
      template: z.string().optional(),
      terminals: z.array(node).optional(),
      folded: z.boolean().optional(),
    }),
  ),
  wires: z.array(z.tuple([node, node])),
  nodeNames: z.record(z.string(), z.string()).optional(),
});
const targetProfile = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('flat'), offset: z.number().optional() }),
  z.object({
    kind: z.literal('tilt'),
    slope: z.number().min(-1.5).max(0),
    pivot: z.number().positive(),
    offset: z.number().optional(),
  }),
  z.object({
    kind: z.literal('presence-dip'),
    depth: z.number().min(-3).max(0),
    offset: z.number().optional(),
  }),
  z.object({
    kind: z.literal('soft-treble'),
    corner: z.number().positive(),
    cut: z.number().min(-3).max(0),
    offset: z.number().optional(),
  }),
]);
const customCrossover = z.object({
  basedOn: z.string().regex(/^(calculated|blank|board:.+|template:.+)$/),
  ways: z.array(wayCircuit).min(1).max(3),
  target: targetProfile,
  askOnChange: z.boolean().optional(),
  basis: z.string().optional(),
  snapshots: z
    .array(
      z.object({
        id: z.string().min(1),
        name: z.string(),
        createdAt: z.string(),
        automatic: z.boolean().optional(),
        ways: z.array(wayCircuit).min(1).max(3),
        target: targetProfile,
      }),
    )
    .max(5),
});

export const projectSchema = z.object({
  schemaVersion: z.literal(1),
  id: z.string().min(1),
  name: z.string(),
  createdAt: z.string(),
  updatedAt: z.string(),
  context: z.object({
    environment: z.enum(['indoor', 'outdoor']).optional(),
    roomSize: z.enum(['small', 'large', 'custom']).optional(),
    room: dims.optional(),
    listening: z.enum(['quiet', 'party']).optional(),
    format: z.enum(['portable', 'bookshelf', 'floor', 'party', 'subwoofer', 'any']).optional(),
  }),
  targets: z.object({
    fLow: z.number().positive().optional(),
    spl: z.number().optional(),
    power: z.number().positive().optional(),
    maxVolume: z.number().positive().optional(),
    priority: z.enum(['extension', 'output', 'compact']).optional(),
    impedance: z.number().positive().optional(),
  }),
  driver: driverSchema.optional(),
  load: z.object({
    kind: z.enum(['sealed', 'vented', 'passive-radiator']).optional(),
    vb: z.number().positive().optional(),
    fb: z.number().positive().optional(),
    portDiameter: z.number().positive().optional(),
    portCount: z.number().int().min(1).max(4).optional(),
    portStyle: z.enum(['tube', 'printed']).optional(),
    portFace: z.enum(['auto', 'front', 'rear', 'bottom', 'left', 'right']).optional(),
    portFlare: z.number().min(0).max(2).optional(),
    portWall: z.number().positive().optional(),
    stuffing: z.enum(['none', 'light', 'medium', 'heavy']).optional(),
    radiatorCount: z.number().int().min(1).max(4).optional(),
    radiatorFace: z.enum(['rear', 'bottom', 'left', 'right']),
    radiator: z
      .object({
        sd: z.number().positive(),
        mms: z.number().positive(),
        cms: z.number().positive(),
        qms: z.number().positive(),
        xmax: z.number().positive().optional(),
        label: z.string().optional(),
        id: z.string().optional(),
      })
      .optional(),
  }),
  enclosure: z.object({
    shape: z.literal('rectangular'),
    materialId: z.string().optional(),
    thickness: z.number().positive().optional(),
    ratios: dims,
    locked: dims.partial(),
    joinery: z.enum(['butt', 'mitre']).optional(),
    edgeRadius: z.number().min(0).optional(),
    driverOffset: z.object({ x: z.number(), y: z.number() }).optional(),
  }),
  build: z
    .object({
      method: z.enum(['saw', 'table', 'store']),
      speakers: z.number().int().min(1).max(64),
      sheets: z.array(
        z.object({
          length: z.number().positive(),
          width: z.number().positive(),
          quantity: z.number().int().min(1),
        }),
      ),
      kerf: z.number().min(0).optional(),
      trim: z.number().min(0).optional(),
    })
    .optional(),
  main: measurements.optional(),
  ways: z
    .array(
      measurements.extend({
        role: z.enum(['mid', 'tweeter']),
        driver: driverSchema.optional(),
        chamber: z.number().positive().optional(),
        chamberStyle: z.enum(['partition', 'tube']).optional(),
      }),
    )
    .max(2)
    .optional(),
  crossover: z
    .object({
      mode: z.enum(['active', 'passive']),
      points: z.array(
        z.object({
          freq: z.number().positive().optional(),
          family: z.enum(['BW', 'LR', 'BE']).optional(),
          order: z.number().int().min(1).max(4).optional(),
        }),
      ),
      gains: z.array(z.number().nullable()).optional(),
      inverted: z.array(z.boolean()).optional(),
      delays: z.array(z.number()).optional(),
      distance: z.number().positive().optional(),
      coil: z.enum(['air', 'iron']).optional(),
      zobel: z.boolean().optional(),
      goal: z.enum(['precision', 'cost']).optional(),
      kit: z.string().optional(),
      baffleStep: z.boolean().optional(),
      baffleEq: z.boolean().optional(),
      eqBands: z.number().int().min(0).max(31).optional(),
      eqBoost: z.number().min(0).max(24).optional(),
      dspEq: z.number().int().min(0).max(31).optional(),
      biamp: z.boolean().optional(),
      custom: customCrossover.optional(),
    })
    .optional(),
  filters: z
    .object({
      mode: z.enum(['none', 'digital', 'passive']),
      electronics: z.enum(['outside', 'inside']),
      electronicsVolume: z.number().positive().optional(),
      placement: z.enum(['free', 'wall']).optional(),
      bands: z.number().int().min(1).max(31).optional(),
      maxBoost: z.number().min(0).max(24).optional(),
      targetF3: z.number().positive().optional(),
      highPass: z.boolean().optional(),
      sampleRate: z.number().positive().optional(),
      baffleCompensation: z.boolean().optional(),
      zobel: z.boolean().optional(),
      coil: z.enum(['air', 'iron']).optional(),
    })
    .optional(),
});

export type ProjectParseResult = { ok: true; project: Project } | { ok: false; errors: string[] };

/** Validate a project file (`.boxwright.json`), applying migrations first. */
export function parseProject(input: unknown): ProjectParseResult {
  const migrated = migrate(input);
  const r = projectSchema.safeParse(migrated);
  if (r.success) return { ok: true, project: r.data as Project };
  return {
    ok: false,
    errors: r.error.issues.map((i) => `${i.path.join('.') || '(root)'}: ${i.message}`),
  };
}

/** Schema migrations. Version 1 is the first one: nothing to migrate yet. */
function migrate(input: unknown): unknown {
  return input;
}

export function newProject(
  id: string,
  name = 'Untitled speaker',
  now = new Date().toISOString(),
): Project {
  return {
    schemaVersion: 1,
    id,
    name,
    createdAt: now,
    updatedAt: now,
    context: {},
    targets: {},
    load: { radiatorFace: 'rear' },
    enclosure: { shape: 'rectangular', ratios: { ...GOLDEN_RATIOS }, locked: {} },
  };
}
