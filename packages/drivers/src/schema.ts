import { z } from 'zod';
import {
  ELECTRICAL_PARAMS,
  MECHANICAL_PARAMS,
  PARAM_UNITS,
  TS_PARAMS,
  type Driver,
} from './types.ts';

const sourced = z.object({
  value: z.number().finite(),
  unit: z.string(),
  source: z.string().min(1),
  status: z.enum(['published', 'derived', 'estimated', 'user', 'conflict']),
  alternatives: z.array(z.object({ value: z.number(), source: z.string() })).optional(),
});

function group<K extends string>(keys: readonly K[]) {
  const shape = Object.fromEntries(keys.map((k) => [k, sourced.optional()])) as Record<
    K,
    z.ZodOptional<typeof sourced>
  >;
  return z.object(shape).strict();
}

export const driverSchema = z
  .object({
    $comment: z.string().optional(),
    schemaVersion: z.literal(1),
    id: z.string().regex(/^[a-z0-9][a-z0-9._-]*\/[a-z0-9][a-z0-9._-]*$/, {
      message: 'id must look like "brand/model", lowercase, no spaces',
    }),
    brand: z.string().min(1),
    model: z.string().min(1),
    kind: z.enum(['woofer', 'midrange', 'tweeter', 'fullrange', 'passive-radiator']),
    license: z.string().min(1),
    sources: z.record(
      z.string(),
      z.object({
        type: z.enum([
          'manufacturer',
          'retailer',
          'database',
          'file',
          'user',
          'calculation',
          'estimate',
        ]),
        label: z.string(),
        url: z.string().url().optional(),
        retrievedAt: z.string().optional(),
      }),
    ),
    ts: group(TS_PARAMS),
    electrical: group(ELECTRICAL_PARAMS),
    mechanical: group(MECHANICAL_PARAMS),
    curves: z
      .object({
        frd: z.object({ file: z.string(), conditions: z.string().optional() }).optional(),
        zma: z.object({ file: z.string(), conditions: z.string().optional() }).optional(),
      })
      .optional(),
    links: z
      .array(
        z.object({ vendor: z.string(), url: z.string().url(), retrievedAt: z.string().optional() }),
      )
      .optional(),
    back: z.enum(['closed', 'open']).optional(),
    notes: z.string().optional(),
  })
  .superRefine((d, ctx) => {
    for (const groupName of ['ts', 'electrical', 'mechanical'] as const) {
      for (const [param, v] of Object.entries(d[groupName])) {
        if (!v) continue;
        const expected = PARAM_UNITS[param as keyof typeof PARAM_UNITS];
        const unitOk = param === 'sensitivity' ? v.unit.startsWith('dB') : v.unit === expected;
        if (!unitOk) {
          ctx.addIssue({
            code: 'custom',
            path: [groupName, param, 'unit'],
            message: `${param} must be in "${expected}" (SI), got "${v.unit}"`,
          });
        }
        if (!(v.source in d.sources)) {
          ctx.addIssue({
            code: 'custom',
            path: [groupName, param, 'source'],
            message: `unknown source "${v.source}"`,
          });
        }
      }
    }
  });

export type DriverParseResult = { ok: true; driver: Driver } | { ok: false; errors: string[] };

/** Validate a driver in the native Boxwright format. */
export function parseDriver(input: unknown): DriverParseResult {
  const r = driverSchema.safeParse(input);
  if (r.success) {
    const { $comment: _ignored, ...driver } = r.data;
    return { ok: true, driver: driver as Driver };
  }
  return {
    ok: false,
    errors: r.error.issues.map((i) => `${i.path.join('.') || '(root)'}: ${i.message}`),
  };
}
