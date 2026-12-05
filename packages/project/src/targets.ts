import type { Targets } from '@boxwright/engine';
import { formatOf } from './formats.ts';
import type { Context, TargetOverrides } from './types.ts';

/**
 * Translate the usage context into numeric targets (spec 2.1, proposal).
 * Starting points only: every value is shown and editable.
 */
export function contextTargets(context: Context): Targets {
  const outdoor = context.environment === 'outdoor';
  const party = context.listening === 'party';

  let volume: number;
  if (context.roomSize === 'custom' && context.room) {
    const r = context.room;
    volume = r.width * r.height * r.depth;
  } else {
    volume = context.roomSize === 'large' ? 80 : 30;
  }
  const large = outdoor || volume > 50;

  const format = formatOf(context.format);
  const portable = format?.id === 'portable';

  const targets: Targets = {
    fLow: format?.fLow ?? (party ? 40 : large ? 40 : 50),
    // Level at the listening position.
    spl: (party ? 102 : 90) + (outdoor ? 3 : 0) + (large ? 2 : 0) - (portable ? 6 : 0),
    power: portable ? (party ? 30 : 10) : party ? 100 : 30,
    // The format bounds the box; without one, the room size does.
    maxVolume: format?.volume?.[1] ?? (large ? 0.08 : 0.03),
    priority: party ? 'output' : (format?.priority ?? 'extension'),
  };
  if (format?.id === 'any') delete targets.maxVolume;
  return targets;
}

export function effectiveTargets(context: Context, overrides: TargetOverrides): Targets {
  const base = contextTargets(context);
  const t: Targets = { ...base };
  if (overrides.fLow !== undefined) t.fLow = overrides.fLow;
  if (overrides.spl !== undefined) t.spl = overrides.spl;
  if (overrides.power !== undefined) t.power = overrides.power;
  if (overrides.maxVolume !== undefined) t.maxVolume = overrides.maxVolume;
  if (overrides.priority !== undefined) t.priority = overrides.priority;
  return t;
}
