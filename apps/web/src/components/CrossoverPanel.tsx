import { FAMILY_LABELS, FAMILY_ORDERS, type FilterFamily } from '@boxwright/engine';
import {
  GRADE_LABELS,
  pairScore,
  type CrossoverChoice,
  type Project,
  type ProjectResult,
  type SystemResult,
} from '@boxwright/project';
import { Choice, NumberField, SelectField } from './fields.tsx';
import { download, fileBase } from '../lib/exports.ts';
import { hz } from '../lib/format.ts';
import { useApp } from '../lib/store.ts';

const FAMILIES = Object.keys(FAMILY_LABELS) as FilterFamily[];

const filterText = (f: { family: FilterFamily; order: number; freq: number }) =>
  `${FAMILY_LABELS[f.family]} ${f.order * 6} dB/oct at ${Math.round(f.freq)} Hz`;

/** DSP settings per way, as text to keep next to the DSP software. */
export function crossoverText(project: Project, sys: SystemResult): string {
  const lines = [`Boxwright - ${project.name} - active crossover`, ''];
  for (const w of sys.ways) {
    lines.push(w.label);
    if (w.highPass) lines.push(`  High-pass: ${filterText(w.highPass)}`);
    if (w.lowPass) lines.push(`  Low-pass: ${filterText(w.lowPass)}`);
    lines.push(`  Gain: ${w.gain > 0 ? '+' : ''}${w.gain.toFixed(1)} dB`);
    lines.push(`  Polarity: ${w.inverted ? 'inverted' : 'normal'}`);
    lines.push(`  Delay: ${(w.delay * 1000).toFixed(3)} ms`);
    lines.push('');
  }
  lines.push(`Listening distance ${sys.distance} m, on the tweeter axis.`);
  return `${lines.join('\n')}\n`;
}

/** Crossover between the ways (DESIGN.md, section 10.9). */
export function CrossoverPanel({ result }: { result: ProjectResult }) {
  const project = useApp((s) => s.project);
  const update = useApp((s) => s.update);
  const sys = result.system;
  const choice: CrossoverChoice = project.crossover ?? { mode: 'active', points: [] };
  const set = (change: (c: CrossoverChoice) => void) =>
    update((p) => {
      p.crossover = structuredClone(p.crossover ?? { mode: 'active', points: [] });
      change(p.crossover);
    });
  const perWay = <K extends 'gains' | 'inverted' | 'delays'>(
    c: CrossoverChoice,
    key: K,
  ): NonNullable<CrossoverChoice[K]> => {
    const n = sys?.ways.length ?? 0;
    const arr = (c[key] ?? []) as unknown[];
    while (arr.length < n) arr.push(key === 'gains' ? null : undefined);
    c[key] = arr as CrossoverChoice[K];
    return c[key] as NonNullable<CrossoverChoice[K]>;
  };

  if (!sys) {
    return (
      <p className="notice">
        Choose a driver for every way in the Drivers step (or import its FRD).
      </p>
    );
  }

  return (
    <>
      <Choice<CrossoverChoice['mode']>
        label="Crossover"
        node="filters"
        value={choice.mode}
        options={[
          {
            value: 'active',
            label: 'Active (DSP)',
            detail: 'One amplifier channel per way, filters in the DSP',
          },
          {
            value: 'passive',
            label: 'Passive',
            detail: 'Coils and capacitors, one amplifier: next part of lot 3',
          },
        ]}
        onChange={(v) => set((c) => void (c.mode = v))}
      />

      <section className="card">
        <h2>Crossover points</h2>
        {sys.points.map((p, i) => {
          const low = sys.ways[i]?.driver?.driver;
          const high = sys.ways[i + 1]?.driver?.driver;
          const role = sys.ways[i + 1]?.id;
          const pair =
            low && high && role && role !== 'main' ? pairScore(low, high, role) : undefined;
          return (
            <div key={i}>
              {pair && (
                <p className="small">
                  <span className={`badge grade-${pair.grade}`}>
                    {GRADE_LABELS[pair.grade]} · {pair.score}/100
                  </span>{' '}
                  usable window {hz(pair.window[0])} to {hz(pair.window[1])}
                </p>
              )}
              <div className="field-grid">
                <NumberField
                  label={`${sys.ways[i]!.label.split(':')[0]} → ${sys.ways[i + 1]!.label.split(':')[0]}`}
                  node="filters"
                  unit="Hz"
                  value={choice.points[i]?.freq}
                  auto={p.freq}
                  onChange={(v) =>
                    set((c) => {
                      c.points[i] = { ...(c.points[i] ?? {}) };
                      if (v === undefined) delete c.points[i].freq;
                      else c.points[i].freq = v;
                    })
                  }
                />
                <SelectField
                  label="Type"
                  node="filters"
                  value={p.family}
                  options={FAMILIES.map((f) => ({ value: f, label: FAMILY_LABELS[f] }))}
                  onChange={(v) =>
                    set((c) => {
                      c.points[i] = { ...(c.points[i] ?? {}), family: v };
                      if (!FAMILY_ORDERS[v].includes(c.points[i].order ?? p.order)) {
                        c.points[i].order = FAMILY_ORDERS[v].at(-1)!;
                      }
                    })
                  }
                />
                <SelectField
                  label="Slope"
                  node="filters"
                  value={p.order}
                  options={FAMILY_ORDERS[p.family].map((o) => ({
                    value: o,
                    label: `${o * 6} dB/oct (order ${o})`,
                  }))}
                  onChange={(v) =>
                    set((c) => void (c.points[i] = { ...(c.points[i] ?? {}), order: v }))
                  }
                />
              </div>
            </div>
          );
        })}
      </section>

      <section className="card">
        <h2>Ways</h2>
        {sys.ways.map((w, i) => (
          <div key={w.id} className="measurements">
            <strong className="small">{w.label}</strong>
            <p className="small muted">
              {[
                w.highPass ? `high-pass ${filterText(w.highPass)}` : '',
                w.lowPass ? `low-pass ${filterText(w.lowPass)}` : '',
              ]
                .filter(Boolean)
                .join(', ')}
              {w.source === 'model'
                ? ' · curve from the model'
                : ` · measured FRD${w.splice ? ` above ${hz(w.splice)}` : ''}`}
            </p>
            <div className="field-grid">
              <NumberField
                label="Level"
                node="filters"
                unit="dB"
                min={-60}
                value={choice.gains?.[i] ?? undefined}
                auto={w.gain}
                onChange={(v) => set((c) => void (perWay(c, 'gains')[i] = v ?? null))}
              />
              <SelectField
                label="Polarity"
                node="filters"
                value={
                  choice.inverted?.[i] === undefined ? 'auto' : choice.inverted[i] ? 'inv' : 'norm'
                }
                options={[
                  { value: 'auto', label: `Automatic (${w.inverted ? 'inverted' : 'normal'})` },
                  { value: 'norm', label: 'Normal' },
                  { value: 'inv', label: 'Inverted' },
                ]}
                onChange={(v) =>
                  set((c) => {
                    const arr = perWay(c, 'inverted');
                    if (v === 'auto') delete arr[i];
                    else arr[i] = v === 'inv';
                  })
                }
              />
              <NumberField
                label="Delay"
                node="filters"
                unit="ms"
                value={choice.delays?.[i] || undefined}
                auto={0}
                onChange={(v) => set((c) => void (perWay(c, 'delays')[i] = v ?? 0))}
              />
            </div>
          </div>
        ))}
        <NumberField
          label="Listening distance"
          node="filters"
          unit="m"
          value={choice.distance}
          auto={2}
          onChange={(v) => set((c) => (v === undefined ? delete c.distance : (c.distance = v)))}
        />
        {sys.notes.map((n, i) => (
          <p key={i} className="notice small">
            {n}
          </p>
        ))}
        <button
          type="button"
          className="button"
          onClick={() =>
            download(
              `${fileBase(project)}-crossover.txt`,
              crossoverText(project, sys),
              'text/plain',
            )
          }
        >
          Download the DSP settings (text)
        </button>
        <p className="small muted">
          Summed at the listening point on the tweeter axis, with the path difference of each
          driver. FRD phases are rebuilt as minimum phase; the acoustic centres (Drivers step) set
          the timing between ways.
        </p>
      </section>
    </>
  );
}
