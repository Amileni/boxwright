import { useState } from 'react';
import { FAMILY_LABELS, FAMILY_ORDERS, type EqBand, type FilterFamily } from '@boxwright/engine';
import {
  CROSSOVER_KITS,
  compareKits,
  type KitComparison,
  GRADE_LABELS,
  crossoverParts,
  pairScore,
  type CrossoverChoice,
  type Project,
  type ProjectResult,
  type SystemResult,
} from '@boxwright/project';
import { Choice, NumberField, SelectField } from './fields.tsx';
import { download, fileBase } from '../lib/exports.ts';
import { CrossoverSchematic } from './CrossoverSchematic.tsx';
import { DspOutputs, Wiring, WiringOptions, outputOf } from './DspSetup.tsx';
import { fmt, hz } from '../lib/format.ts';
import { material } from '../lib/materials.ts';
import { useApp } from '../lib/store.ts';

const FAMILIES = Object.keys(FAMILY_LABELS) as FilterFamily[];

const filterText = (f: { family: FilterFamily; order: number; freq: number }) =>
  `${FAMILY_LABELS[f.family]} ${f.order * 6} dB/oct at ${Math.round(f.freq)} Hz`;

const PART_UNIT = { L: 'mH', C: 'uF', R: 'ohm' } as const;

const euros = (x: number) => `${Math.round(x)} €`;

/** How many parametric bands a DSP output may have. */
const EQ_BAND_COUNTS = [1, 2, 3, 4, 5, 6, 8, 10];
const tol = (t: number) => `±${Math.round(t * 100)} %`;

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
  const body = crossoverBody(project, sys);
  if (sys.layout !== 'dsp-passive' && sys.layout !== 'biamp') return body;
  // Passive with a DSP: its outputs too.
  const lines = ['', 'DSP outputs (same settings for left and right)', ''];
  const n = sys.channels.length;
  sys.channels.forEach((c, i) => {
    if (!c.dsp) return;
    lines.push(
      `${c.label}: output ${outputOf(i, 0, n)} (left) and ${outputOf(i, 1, n)} (right)${c.passive ? ', into the passive crossover' : ''}`,
    );
    if (c.dsp.highPass) lines.push(`  High-pass: ${filterText(c.dsp.highPass)}`);
    if (c.dsp.lowPass) lines.push(`  Low-pass: ${filterText(c.dsp.lowPass)}`);
    for (const b of c.dsp.eq) lines.push(`  EQ: ${eqLabel(b)}`);
    lines.push(`  Gain: ${c.dsp.gain > 0 ? '+' : ''}${c.dsp.gain.toFixed(1)} dB`);
    lines.push(`  Polarity: ${c.dsp.inverted ? 'inverted' : 'normal'}`);
    lines.push(`  Delay: ${(c.dsp.delay * 1000).toFixed(3)} ms`, '');
  });
  return `${body}${lines.join('\n')}`;
}

function crossoverBody(project: Project, sys: SystemResult): string {
  if (sys.kit) {
    const pads = crossoverParts(sys);
    const lines = [
      `Boxwright - ${project.name} - passive crossover`,
      '',
      `Ready-made board: ${sys.kit.brand} ${sys.kit.model}`,
      sys.kit.url,
      sys.kit.note,
    ];
    if (pads.length) {
      lines.push('', 'Added L-pads (between the board output and the driver), for ONE speaker:');
      for (const p of pads) {
        lines.push(
          `  ${sys.ways[p.way]!.label} ${p.ref}: ${fmt(p.part.value, PART_UNIT[p.part.kind], 3)} ${tol(p.tolerance)}, ${p.spec}`,
        );
      }
    }
    return `${lines.join('\n')}\n`;
  }
  if (sys.ways.some((w) => w.network)) {
    const lines = [`Boxwright - ${project.name} - passive crossover, parts for ONE speaker`, ''];
    const parts = crossoverParts(sys);
    sys.ways.forEach((w, k) => {
      lines.push(`${w.label}${w.inverted ? ' (wire the driver with inverted polarity)' : ''}`);
      for (const p of parts.filter((x) => x.way === k)) {
        lines.push(
          `  ${p.ref}: ${fmt(p.part.value, PART_UNIT[p.part.kind], 3)} ${tol(p.tolerance)}, ${p.spec}`,
        );
      }
      lines.push('');
    });
    lines.push(
      `${parts.length} parts per speaker, about ${Math.round(parts.reduce((a, p) => a + p.price, 0))} EUR (typical retail, for comparison only).`,
    );
    const n = project.build?.speakers ?? 2;
    lines.push('', `Shopping list for ${n} speaker${n > 1 ? 's' : ''}`);
    for (const g of groupParts(parts)) {
      lines.push(
        `  ${g.refs.length * n} x ${fmt(g.value, PART_UNIT[g.kind], 3)} ${tol(g.tolerance)}, ${g.spec} (${g.refs.join(', ')})`,
      );
    }
    return `${lines.join('\n')}\n`;
  }
  const lines = [`Boxwright - ${project.name} - active crossover`, ''];
  const n = sys.ways.length;
  for (const [i, w] of sys.ways.entries()) {
    lines.push(
      `${w.label}: DSP output ${outputOf(i, 0, n)} (left) and ${outputOf(i, 1, n)} (right), ${w.driver ? `${w.driver.driver.brand} ${w.driver.driver.model}` : ''}${w.driver?.driver.electrical.zNominal ? `, ${w.driver.driver.electrical.zNominal.value} ohm` : ''}`,
    );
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
  const kit = sys?.kit;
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
        <div className="field-grid">
          <SelectField<number>
            label="EQ bands per DSP output"
            node="filters"
            value={choice.baffleEq === false ? 0 : (choice.eqBands ?? 5)}
            options={[
              { value: 0, label: 'None (crossover only)' },
              ...EQ_BAND_COUNTS.map((n) => ({
                value: n,
                label: `${n} parametric band${n > 1 ? 's' : ''}`,
              })),
            ]}
            onChange={(v) =>
              set((c) => {
                delete c.baffleEq;
                c.eqBands = v;
              })
            }
          />
          <NumberField
            label="Largest boost"
            node="filters"
            unit="dB"
            value={choice.eqBoost}
            auto={6}
            onChange={(v) => set((c) => (v === undefined ? delete c.eqBoost : (c.eqBoost = v)))}
          />
        </div>
      )}
      {passive && (
        <div className="field-grid">
          <SelectField<'one' | 'dsp' | 'biamp'>
            label="Amplification"
            node="filters"
            value={choice.biamp && sys.ways.length === 3 ? 'biamp' : choice.dspEq ? 'dsp' : 'one'}
            options={[
              { value: 'one', label: 'One amplifier channel per speaker' },
              { value: 'dsp', label: 'DSP in front (EQ), one channel per speaker' },
              ...(sys.ways.length === 3
                ? [
                    {
                      value: 'biamp' as const,
                      label: 'Bi-amp: woofer on a DSP channel, passive midrange + tweeter',
                    },
                  ]
                : []),
            ]}
            onChange={(v) =>
              set((c) => {
                delete c.dspEq;
                delete c.biamp;
                if (v === 'dsp') c.dspEq = c.eqBands || 5;
                if (v === 'biamp') c.biamp = true;
              })
            }
          />
          {(choice.dspEq || (choice.biamp && sys.ways.length === 3)) && (
            <SelectField<number>
              label={choice.biamp ? 'EQ bands on the woofer output' : 'EQ bands in the DSP'}
              node="filters"
              value={choice.biamp ? (choice.eqBands ?? 5) : (choice.dspEq ?? 5)}
              options={EQ_BAND_COUNTS.map((n) => ({
                value: n,
                label: `${n} parametric band${n > 1 ? 's' : ''}`,
              }))}
              onChange={(v) =>
                set((c) => {
                  if (c.biamp) c.eqBands = v;
                  else c.dspEq = v;
                })
              }
            />
          )}
        </div>
      )}
      {passive && <BoardChoice result={result} />}
      {passive && !kit && (
        <Choice<'precision' | 'cost'>
          label="Optimise for"
          node="filters"
          value={choice.goal ?? 'precision'}
          options={[
            {
              value: 'precision',
              label: 'Precision',
              detail: 'Closest to the target with stock parts',
            },
            {
              value: 'cost',
              label: 'Cost',
              detail: 'Fewer, cheaper parts (E6 values, iron cores from 1 mH); a little less exact',
            },
          ]}
          onChange={(v) => set((c) => void (c.goal = v))}
        />
      )}
      {passive && !kit && (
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
            value={(choice.baffleStep ?? !choice.dspEq) ? 'on' : 'off'}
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
            {w.network && !kit && (
              <p className="small muted">
                {parts.filter((p) => p.way === i).length} parts, about{' '}
                {euros(parts.filter((p) => p.way === i).reduce((a, p) => a + p.price, 0))}; acoustic
                slope within ± {w.networkError?.toFixed(1)} dB of the target.
              </p>
            )}
          </div>
        ))}
        {passive && parts.length > 0 && (
          <>
            <h3>
              {kit ? 'Level resistors to add (one speaker)' : 'Schematic and parts (one speaker)'}
            </h3>
            {kit ? (
              <p className="small">
                Wire the {kit.brand} {kit.model} as supplied, then on each way listed below put the
                series resistor between the board output and the driver + terminal, and the other
                resistor across the driver terminals.
              </p>
            ) : (
              <CrossoverSchematic sys={sys} parts={parts} />
            )}
            <PartsList sys={sys} parts={parts} speakers={project.build?.speakers ?? 2} />
            <p className="small muted">
              Tolerance: the loosest one for which neither extreme moves the sum by more than 0.5
              dB. Prices are typical retail figures to compare designs, not quotes.
            </p>
          </>
        )}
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
      <DspOutputs sys={sys} />
      <Wiring sys={sys} speakers={project.build?.speakers ?? 2} />
      <WiringOptions result={result} />
    </>
  );
}

/** One line of the shopping list: identical parts bought together. */
interface PartGroup {
  key: string;
  kind: 'L' | 'C' | 'R';
  value: number;
  spec: string;
  refs: string[];
  price: number;
  /** The tightest tolerance among the grouped parts. */
  tolerance: number;
}

/**
 * Identical parts grouped: same kind and value, same coil core. Capacitors take
 * the stricter type when one of them must be MKP; level resistors are ordinary
 * resistors.
 */
export function groupParts(parts: ReturnType<typeof crossoverParts>): PartGroup[] {
  const groups = new Map<string, PartGroup>();
  for (const p of parts) {
    const core = p.part.kind === 'L' ? (p.part.core ?? 'air') : '';
    const key = `${p.part.kind}|${p.part.value}|${core}`;
    const spec = p.part.kind === 'R' ? '10 W cement resistor' : p.spec;
    const g = groups.get(key);
    if (!g) {
      groups.set(key, {
        key,
        kind: p.part.kind,
        value: p.part.value,
        spec,
        refs: [p.ref],
        price: p.price,
        tolerance: p.tolerance,
      });
    } else {
      g.refs.push(p.ref);
      g.tolerance = Math.min(g.tolerance, p.tolerance);
      if (p.part.kind === 'C' && p.spec.includes('(MKP)')) g.spec = p.spec;
    }
  }
  const order = { L: 0, C: 1, R: 2 };
  return [...groups.values()].sort((a, b) => order[a.kind] - order[b.kind] || a.value - b.value);
}

/** The parts by reference (as on the schematic) or as a shopping list. */
function PartsList({
  sys,
  parts,
  speakers,
}: {
  sys: SystemResult;
  parts: ReturnType<typeof crossoverParts>;
  speakers: number;
}) {
  const [view, setView] = useState<'refs' | 'shopping'>('refs');
  const total = parts.reduce((a, p) => a + p.price, 0);
  return (
    <>
      <div className="tabs" role="tablist" aria-label="Parts list">
        <button
          type="button"
          role="tab"
          aria-selected={view === 'refs'}
          className={view === 'refs' ? 'tab active' : 'tab'}
          onClick={() => setView('refs')}
        >
          By reference
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={view === 'shopping'}
          className={view === 'shopping' ? 'tab active' : 'tab'}
          onClick={() => setView('shopping')}
        >
          Shopping list
        </button>
      </div>
      {view === 'refs' ? (
        <table className="params">
          <thead>
            <tr>
              <th scope="col">Ref</th>
              <th scope="col">Value</th>
              <th scope="col">Tolerance</th>
              <th scope="col">Part</th>
              <th scope="col">Way</th>
              <th scope="col">Price</th>
            </tr>
          </thead>
          <tbody>
            {parts.map((p) => (
              <tr key={p.ref}>
                <th scope="row">{p.ref}</th>
                <td>{fmt(p.part.value, PART_UNIT[p.part.kind], 2)}</td>
                <td>{tol(p.tolerance)}</td>
                <td>{p.spec}</td>
                <td>{sys.ways[p.way]!.label.split(':')[0]}</td>
                <td>{euros(p.price)}</td>
              </tr>
            ))}
          </tbody>
          <tfoot>
            <tr>
              <th scope="row" colSpan={5}>
                {parts.length} parts per speaker
              </th>
              <td>{euros(total)}</td>
            </tr>
          </tfoot>
        </table>
      ) : (
        <table className="params">
          <thead>
            <tr>
              <th scope="col">Qty</th>
              <th scope="col">Value</th>
              <th scope="col">Tolerance</th>
              <th scope="col">Part</th>
              <th scope="col">Refs</th>
              <th scope="col">Price</th>
            </tr>
          </thead>
          <tbody>
            {groupParts(parts).map((g) => (
              <tr key={g.key}>
                <th scope="row">
                  {g.refs.length * speakers}
                  <span className="muted small">
                    {' '}
                    ({g.refs.length} × {speakers})
                  </span>
                </th>
                <td>{fmt(g.value, PART_UNIT[g.kind], 2)}</td>
                <td>{tol(g.tolerance)}</td>
                <td>{g.spec}</td>
                <td>{g.refs.join(', ')}</td>
                <td>{euros(g.price * g.refs.length * speakers)}</td>
              </tr>
            ))}
          </tbody>
          <tfoot>
            <tr>
              <th scope="row" colSpan={5}>
                {parts.length * speakers} parts for {speakers} speaker{speakers > 1 ? 's' : ''} (
                {groupParts(parts).length} different)
              </th>
              <td>{euros(total * speakers)}</td>
            </tr>
          </tfoot>
        </table>
      )}
    </>
  );
}

/**
 * Calculated network or ready-made board, and the comparison of the boards
 * with these drivers (DESIGN.md, section 10.15).
 */
function BoardChoice({ result }: { result: ProjectResult }) {
  const project = useApp((s) => s.project);
  const update = useApp((s) => s.update);
  const [compared, setCompared] = useState<KitComparison[]>();
  const ways = 1 + (project.ways ?? []).length;
  const kits = CROSSOVER_KITS.filter((k) => k.ways === ways);
  const current = project.crossover?.kit;
  const kit = result.system?.kit;
  const setKit = (id: string | undefined) =>
    update((p) => {
      p.crossover = structuredClone(p.crossover ?? { mode: 'passive', points: [] });
      if (id) p.crossover.kit = id;
      else delete p.crossover.kit;
      // A board sets its own points.
      p.crossover.points = [];
    });
  return (
    <section className="card">
      <SelectField<string>
        label="Crossover board"
        node="filters"
        value={current ?? ''}
        options={[
          { value: '', label: 'Calculated by Boxwright for these drivers' },
          ...kits.map((k) => ({
            value: k.id,
            label: `Ready-made: ${k.brand} ${k.model} (${k.points.map((p) => hz(p.freq)).join(' / ')})`,
          })),
        ]}
        onChange={(v) => setKit(v || undefined)}
      />
      {kit && (
        <p className="small">
          <a href={kit.url} target="_blank" rel="noreferrer">
            {kit.brand} {kit.model}
          </a>
          : {kit.note} Bought whole; a louder way gets an L-pad of two resistors after it.
        </p>
      )}
      <button
        type="button"
        className="button"
        onClick={() => setCompared(compareKits(project, (id) => material(id)?.density))}
      >
        Compare with ready-made boards
      </button>
      {compared && (
        <table className="params">
          <thead>
            <tr>
              <th scope="col">Crossover</th>
              <th scope="col">From the expected curve</th>
              <th scope="col">Lowest Ω</th>
              <th scope="col" />
            </tr>
          </thead>
          <tbody>
            {compared.map((c) => (
              <tr key={c.kit?.id ?? 'calculated'}>
                <th scope="row">
                  {c.kit ? `${c.kit.brand} ${c.kit.model}` : 'Calculated (Boxwright)'}
                </th>
                <td>
                  ±{c.rms.toFixed(1)} dB (worst {c.worst.toFixed(1)} dB)
                </td>
                <td>{c.minImpedance?.toFixed(1) ?? '—'}</td>
                <td>
                  {(c.kit?.id ?? '') !== (current ?? '') && (
                    <button type="button" className="link-button" onClick={() => setKit(c.kit?.id)}>
                      Use
                    </button>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {compared && (
        <p className="small muted">
          Boards are modelled as textbook networks for a resistive load at their rated impedance:
          they cannot follow a driver&apos;s real impedance, its baffle step or a louder tweeter.
        </p>
      )}
    </section>
  );
}
