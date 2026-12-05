import { FAMILY_LABELS, FAMILY_ORDERS, type EqBand, type FilterFamily } from '@boxwright/engine';
import {
  GRADE_LABELS,
  crossoverParts,
  pairScore,
  type CrossoverChoice,
  type CrossoverPart,
  type Project,
  type ProjectResult,
  type SystemResult,
} from '@boxwright/project';
import { Choice, NumberField, SelectField } from './fields.tsx';
import { download, fileBase } from '../lib/exports.ts';
import { fmt, hz } from '../lib/format.ts';
import { useApp } from '../lib/store.ts';

const FAMILIES = Object.keys(FAMILY_LABELS) as FilterFamily[];

const filterText = (f: { family: FilterFamily; order: number; freq: number }) =>
  `${FAMILY_LABELS[f.family]} ${f.order * 6} dB/oct at ${Math.round(f.freq)} Hz`;

const PART_UNIT = { L: 'mH', C: 'uF', R: 'ohm' } as const;

const EQ_TYPES = {
  peak: 'peak',
  lowShelf: 'low shelf',
  highShelf: 'high shelf',
  highPass: 'high-pass',
  lowPass: 'low-pass',
};
const eqLabel = (b: EqBand) =>
  `${EQ_TYPES[b.type]} ${b.freq} Hz, ${b.gain > 0 ? '+' : ''}${b.gain.toFixed(1)} dB, Q ${b.q.toFixed(2)}`;

/** DSP settings per way (active) or the parts list (passive), as text. */
export function crossoverText(project: Project, sys: SystemResult): string {
  if (sys.ways.some((w) => w.network)) {
    const lines = [`Boxwright - ${project.name} - passive crossover, parts for ONE speaker`, ''];
    const parts = crossoverParts(sys);
    sys.ways.forEach((w, k) => {
      lines.push(`${w.label}${w.inverted ? ' (wire the driver with inverted polarity)' : ''}`);
      for (const p of parts.filter((x) => x.way === k)) {
        lines.push(`  ${p.ref}: ${fmt(p.part.value, PART_UNIT[p.part.kind], 3)}, ${p.spec}`);
      }
      lines.push('');
    });
    return `${lines.join('\n')}\n`;
  }
  const lines = [`Boxwright - ${project.name} - active crossover`, ''];
  for (const w of sys.ways) {
    lines.push(w.label);
    if (w.highPass) lines.push(`  High-pass: ${filterText(w.highPass)}`);
    if (w.lowPass) lines.push(`  Low-pass: ${filterText(w.lowPass)}`);
    for (const b of w.eq ?? []) lines.push(`  EQ: ${eqLabel(b)}`);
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

  const passive = choice.mode === 'passive';
  const parts = sys && passive ? crossoverParts(sys) : [];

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
            detail: 'Stock coils, capacitors and resistors; one amplifier channel',
          },
        ]}
        onChange={(v) =>
          set((c) => {
            c.mode = v;
            // Each mode has its own default slope (passive 12, active 24 dB/oct).
            c.points = c.points.map((p) => ({
              ...(p.freq ? { freq: p.freq } : {}),
              ...(p.family ? { family: p.family } : {}),
            }));
          })
        }
      />
      <Choice<'free' | 'wall'>
        label="Speaker placement"
        node="filters"
        value={project.filters?.placement ?? 'wall'}
        options={[
          {
            value: 'wall',
            label: 'Near a wall',
            detail: 'Half the baffle step corrected: the wall gives the rest back',
          },
          {
            value: 'free',
            label: 'Free-standing',
            detail: passive
              ? 'The whole baffle step corrected: costs about 6 dB of sensitivity'
              : 'The whole baffle step corrected',
          },
        ]}
        onChange={(v) =>
          update((p) => {
            p.filters = {
              ...(p.filters ?? { mode: 'none', electronics: 'outside' }),
              placement: v,
            };
          })
        }
      />
      {!passive && (
        <SelectField
          label="Baffle step EQ (woofer)"
          node="filters"
          value={choice.baffleEq === false ? 'off' : 'on'}
          options={[
            { value: 'on', label: 'On: up to 2 DSP bands bring the woofer to the expected curve' },
            { value: 'off', label: 'Off' },
          ]}
          onChange={(v) => set((c) => void (c.baffleEq = v === 'on'))}
        />
      )}
      {passive && (
        <div className="field-grid">
          <SelectField
            label="Coils"
            node="filters"
            value={choice.coil ?? 'air'}
            options={[
              { value: 'air', label: 'Air core (no distortion)' },
              { value: 'iron', label: 'Iron core (smaller, less resistance)' },
            ]}
            onChange={(v) => set((c) => void (c.coil = v))}
          />
          <SelectField
            label="Baffle step cell (woofer)"
            node="filters"
            value={choice.baffleStep === false ? 'off' : 'on'}
            options={[
              { value: 'on', label: 'Allowed (coil ∥ resistor)' },
              { value: 'off', label: 'Off' },
            ]}
            onChange={(v) => set((c) => void (c.baffleStep = v === 'on'))}
          />
          <SelectField
            label="Zobel (woofer)"
            node="filters"
            value={choice.zobel === false ? 'off' : 'on'}
            options={[
              { value: 'on', label: 'On (flattens its impedance)' },
              { value: 'off', label: 'Off' },
            ]}
            onChange={(v) => set((c) => void (c.zobel = v === 'on'))}
          />
        </div>
      )}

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
              {w.eq?.length ? ` · EQ: ${w.eq.map(eqLabel).join('; ')}` : ''}
              {w.source === 'model'
                ? ' · curve from the model'
                : ` · measured FRD${w.splice ? ` above ${hz(w.splice)}` : ''}`}
            </p>
            <div className="field-grid">
              <NumberField
                label={passive ? 'Level offset' : 'Level'}
                node="filters"
                unit="dB"
                min={-60}
                value={choice.gains?.[i] ?? undefined}
                auto={passive ? 0 : w.gain}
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
              {!passive && (
                <NumberField
                  label="Delay"
                  node="filters"
                  unit="ms"
                  value={choice.delays?.[i] || undefined}
                  auto={0}
                  onChange={(v) => set((c) => void (perWay(c, 'delays')[i] = v ?? 0))}
                />
              )}
            </div>
            {w.network && (
              <>
                <LadderSchematic way={i} sys={sys} parts={parts} />
                <table className="params">
                  <tbody>
                    {parts
                      .filter((p) => p.way === i)
                      .map((p) => (
                        <tr key={p.ref}>
                          <th scope="row">{p.ref}</th>
                          <td>{fmt(p.part.value, PART_UNIT[p.part.kind], 2)}</td>
                          <td>{p.spec}</td>
                        </tr>
                      ))}
                  </tbody>
                </table>
                <p className="small muted">
                  Acoustic slope within ± {w.networkError?.toFixed(1)} dB of the target.
                </p>
              </>
            )}
          </div>
        ))}
        {sys.minImpedance && (
          <p className="small">
            Lowest impedance for the amplifier: {sys.minImpedance.value.toFixed(1)} Ω near{' '}
            {hz(sys.minImpedance.freq)} (Impedance tab).
          </p>
        )}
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
          {passive ? 'Download the parts list (text)' : 'Download the DSP settings (text)'}
        </button>
        <p className="small muted">
          Summed at the listening point on the tweeter axis, with the path difference of each
          driver. FRD phases are rebuilt as minimum phase; the acoustic centres (Drivers step) set
          the timing between ways.
          {passive &&
            " Each network is solved with its driver's impedance (ZMA if imported) and fitted to the acoustic slope, then every value is a stock part. Two of each part for a pair of speakers."}
        </p>
      </section>
    </>
  );
}

/**
 * Ladder of one way: series parts on the top line, shunt parts down to the
 * return line, the driver at the end.
 */
function LadderSchematic({
  way,
  sys,
  parts,
}: {
  way: number;
  sys: SystemResult;
  parts: CrossoverPart[];
}) {
  const w = sys.ways[way]!;
  const els = w.network!.elements;
  const refOf = (p: object) => parts.find((x) => x.part === p)?.ref ?? '';
  const step = 64;
  const width = 40 + els.length * step + 70;
  const top = 30;
  const bottom = 120;
  const items = els.map((e, k) => {
    const x = 40 + k * step;
    const label = e.parts
      .map((p) => `${refOf(p)} ${fmt(p.value, PART_UNIT[p.kind], 2)}`)
      .join(e.join === 'parallel' ? ' ∥ ' : ' + ');
    if (e.place === 'series') {
      return (
        <g key={k}>
          <path d={`M${x} ${top} H${x + 12} M${x + 52} ${top} H${x + step}`} />
          {e.join === 'parallel' ? (
            <>
              <rect x={x + 12} y={top - 16} width={40} height={10} />
              <rect x={x + 12} y={top + 6} width={40} height={10} />
              <path d={`M${x + 12} ${top - 11} V${top + 11} M${x + 52} ${top - 11} V${top + 11}`} />
            </>
          ) : (
            <rect x={x + 12} y={top - 6} width={40} height={12} />
          )}
          <text
            x={x + 32}
            y={top - 20}
            fontSize="9"
            textAnchor="middle"
            fill="currentColor"
            stroke="none"
          >
            {label}
          </text>
        </g>
      );
    }
    return (
      <g key={k}>
        <path
          d={`M${x} ${top} H${x + step} M${x + 32} ${top} V${top + 20} M${x + 32} ${bottom - 20} V${bottom}`}
        />
        <rect x={x + 26} y={top + 20} width={12} height={bottom - top - 40} />
        <text x={x + 42} y={(top + bottom) / 2} fontSize="9" fill="currentColor" stroke="none">
          {label}
        </text>
      </g>
    );
  });
  const end = 40 + els.length * step;
  return (
    <svg
      className="schematic"
      viewBox={`0 0 ${width} ${bottom + 14}`}
      role="img"
      aria-label={`${w.label}: crossover network`}
      fill="none"
      stroke="currentColor"
      strokeWidth="1.2"
    >
      <text x="2" y={top + 4} fontSize="10" fill="currentColor" stroke="none">
        +
      </text>
      <text x="2" y={bottom + 4} fontSize="10" fill="currentColor" stroke="none">
        −
      </text>
      <path d={`M12 ${top} H40 M12 ${bottom} H${end + 20}`} />
      {items}
      <path d={`M${end} ${top} H${end + 20} V${top + 28} M${end + 20} ${bottom - 28} V${bottom}`} />
      <rect x={end + 14} y={top + 28} width={12} height={bottom - top - 56} />
      <path
        d={`M${end + 26} ${top + 34} L${end + 42} ${top + 22} V${bottom - 22} L${end + 26} ${bottom - 34}`}
      />
      <text x={end + 30} y={bottom + 12} fontSize="9" fill="currentColor" stroke="none">
        {w.inverted ? 'driver (− to +)' : 'driver'}
      </text>
    </svg>
  );
}
