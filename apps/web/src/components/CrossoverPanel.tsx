import { useState } from 'react';
import {
  FAMILY_LABELS,
  FAMILY_ORDERS,
  PART_TYPES,
  type EqBand,
  type FilterFamily,
} from '@boxwright/engine';
import {
  CROSSOVER_KITS,
  compareKits,
  type KitComparison,
  GRADE_LABELS,
  WAY_LABELS,
  amplifierPower,
  speakerImpedance,
  crossoverParts,
  customise,
  pairScore,
  type CrossoverChoice,
  type CrossoverPart,
  type CustomCrossover,
  type Project,
  type ProjectResult,
  type SystemResult,
} from '@boxwright/project';
import { AmplifierCard } from './AmplifierCard.tsx';
import { Choice, NumberField, SelectField } from './fields.tsx';
import { download, fileBase } from '../lib/exports.ts';
import { CrossoverSchematic } from './CrossoverSchematic.tsx';
import { CustomCrossoverEditor, CustomStartCard } from './CustomCrossoverEditor.tsx';
import { DspOutputs, Wiring, WiringOptions, outputOf } from './DspSetup.tsx';
import { fmt, hz } from '../lib/format.ts';
import { PART_UNIT, specialText, stressText } from '../lib/partText.ts';
import { material } from '../lib/materials.ts';
import { useApp } from '../lib/store.ts';

const FAMILIES = Object.keys(FAMILY_LABELS) as FilterFamily[];

const filterText = (f: { family: FilterFamily; order: number; freq: number }) =>
  `${FAMILY_LABELS[f.family]} ${f.order * 6} dB/oct at ${Math.round(f.freq)} Hz`;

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
  if (sys.ways.some((w) => w.network || w.netlist)) {
    const lines = [`Boxwright - ${project.name} - passive crossover, parts for ONE speaker`, ''];
    const parts = crossoverParts(sys);
    sys.ways.forEach((w, k) => {
      lines.push(`${w.label}${w.inverted ? ' (wire the driver with inverted polarity)' : ''}`);
      for (const p of parts.filter((x) => x.way === k)) {
        lines.push(
          `  ${p.ref}: ${fmt(p.part.value, PART_UNIT[p.part.kind], 3)} ${tol(p.tolerance)}, ${p.spec}${p.special ? ` (special value: ${specialText(p)})` : ''}`,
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

type Drive = SystemResult['layout'];
type Tab = 'build' | 'tune' | 'custom' | 'amp' | 'more';

const TABS: { id: Tab; label: string }[] = [
  { id: 'build', label: 'Build' },
  { id: 'tune', label: 'Fine-tune' },
  { id: 'custom', label: 'Customise' },
  { id: 'amp', label: 'Amplifier' },
  { id: 'more', label: 'Other wiring' },
];

/** Deviation of the sum from the expected curve, 150 Hz – 15 kHz, RMS dB. */
const deviation = (sys: SystemResult) => {
  const d = sys.sum.freq.flatMap((f, i) =>
    f >= 150 && f <= 15000 ? [(sys.sum.db[i]! - sys.target[i]!) ** 2] : [],
  );
  return Math.sqrt(d.reduce((a, b) => a + b, 0) / (d.length || 1));
};

/** Crossover between the ways (DESIGN.md, section 10.9). */
export function CrossoverPanel({
  result,
  amplifierExtra,
}: {
  result: ProjectResult;
  /** Shown in the Amplifier tab (impedance, electronics). */
  amplifierExtra?: React.ReactNode;
}) {
  const project = useApp((s) => s.project);
  const update = useApp((s) => s.update);
  const [tab, setTab] = useState<Tab>('build');
  const sys = result.system;
  const choice: CrossoverChoice = project.crossover ?? { mode: 'active', points: [] };
  const kit = sys?.kit;
  const set = (change: (c: CrossoverChoice) => void) =>
    update((p) => {
      p.crossover = structuredClone(p.crossover ?? { mode: 'active', points: [] });
      change(p.crossover);
    });

  if (!sys) {
    return (
      <p className="notice">
        Choose a driver for every way in the Drivers step (or import its FRD).
      </p>
    );
  }

  const n = sys.ways.length;
  const passive = choice.mode === 'passive';
  const amp = amplifierPower(project, result);
  const parts = passive ? crossoverParts(sys, amp) : [];
  const speakers = project.build?.speakers ?? 2;
  const setDrive = (d: Drive) =>
    set((c) => {
      const was = c.mode;
      c.mode = d === 'active' ? 'active' : 'passive';
      delete c.dspEq;
      delete c.biamp;
      if (d === 'dsp-passive') c.dspEq = c.eqBands || 5;
      if (d === 'biamp') c.biamp = true;
      // Each mode has its own default slope (passive 12, active 24 dB/oct).
      if (was !== c.mode) {
        c.points = c.points.map((p) => ({
          ...(p.freq ? { freq: p.freq } : {}),
          ...(p.family ? { family: p.family } : {}),
        }));
      }
    });
  const zText = (() => {
    if (sys.layout === 'active') {
      return sys.ways
        .map((w) => `${w.driver?.driver.electrical.zNominal?.value ?? '?'} Ω`)
        .join(' + ');
    }
    const z = speakerImpedance(project, result);
    return z ? `${z.nominal} Ω (min ${z.min.toFixed(1)})` : '—';
  })();
  const ampText = amp ? amp.channels.map((c) => `${c.recommended} W`).join(' + ') : '—';
  const dspOutputs = sys.channels.filter((c) => c.dsp).length * speakers;
  // Hand-edited networks: passive, with or without a DSP in front (not bi-amped).
  const customisable = passive && sys.layout !== 'biamp';
  const setCustom = (c: CustomCrossover | undefined) =>
    set((x) => {
      if (c) x.custom = c;
      else delete x.custom;
    });

  return (
    <>
      <Choice<Drive>
        label="How is it driven?"
        node="filters"
        value={sys.layout}
        options={[
          { value: 'passive', label: 'Passive', detail: '1 amplifier channel per speaker, no DSP' },
          {
            value: 'dsp-passive',
            label: 'DSP + passive',
            detail: '1 channel per speaker, a DSP corrects the response',
          },
          ...(n === 3
            ? [
                {
                  value: 'biamp' as const,
                  label: 'Bi-amp',
                  detail: '2 channels per speaker: woofer on the DSP',
                },
              ]
            : []),
          {
            value: 'active',
            label: 'Fully active',
            detail: `${n} channels per speaker, everything in the DSP`,
          },
        ]}
        onChange={setDrive}
      />
      <Choice<'free' | 'wall'>
        label="Where will it stand?"
        node="filters"
        value={project.filters?.placement ?? 'wall'}
        options={[
          { value: 'wall', label: 'Near a wall', detail: 'Shelf, desk, less than 50 cm from it' },
          { value: 'free', label: 'Free-standing', detail: 'On a stand, away from walls' },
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

      <dl className="stats">
        <div>
          <dt>Response</dt>
          <dd>±{deviation(sys).toFixed(1)} dB</dd>
        </div>
        <div>
          <dt>Sensitivity</dt>
          <dd>{sys.level.toFixed(1)} dB</dd>
        </div>
        <div>
          <dt>Impedance</dt>
          <dd>{zText}</dd>
        </div>
        <div>
          <dt>Amplifier{amp && amp.channels.length > 1 ? ' channels' : ''}</dt>
          <dd>{ampText}</dd>
        </div>
        <div>
          <dt>{passive ? 'Parts' : 'DSP outputs'}</dt>
          <dd>
            {passive
              ? kit
                ? `board${parts.length ? ` + ${parts.length}` : ''}`
                : `${parts.length} · ${euros(parts.reduce((a, p) => a + p.price, 0))}`
              : dspOutputs}
          </dd>
        </div>
      </dl>

      <div className="tabs tabs-large" role="tablist" aria-label="Crossover">
        {TABS.filter((t) => t.id !== 'custom' || customisable).map((t) => (
          <button
            key={t.id}
            type="button"
            role="tab"
            aria-selected={tab === t.id}
            className={tab === t.id ? 'tab active' : 'tab'}
            onClick={() => setTab(t.id)}
          >
            {t.label}
          </button>
        ))}
      </div>

      {tab === 'build' && (
        <BuildTab sys={sys} parts={parts} project={project} speakers={speakers} />
      )}
      {tab === 'tune' && <TuneTab result={result} sys={sys} choice={choice} set={set} />}
      {tab === 'custom' &&
        customisable &&
        (choice.custom ? (
          <CustomCrossoverEditor
            project={project}
            result={result}
            sys={sys}
            parts={parts}
            custom={choice.custom}
            onChange={setCustom}
            onLeave={() => setCustom(undefined)}
          />
        ) : (
          <CustomStartCard
            sys={sys}
            onStart={(start) =>
              update((p) => {
                p.crossover = customise(project, sys, start);
              })
            }
          />
        ))}
      {tab === 'amp' && (
        <>
          <AmplifierCard result={result} />
          {amplifierExtra}
        </>
      )}
      {tab === 'more' && <WiringOptions result={result} />}

      {tab === 'tune' && (
        <p className="small muted">
          Summed at the listening point on the tweeter axis, with the path difference of each
          driver. FRD phases are rebuilt as minimum phase; the acoustic centres (Drivers step) set
          the timing between ways.
          {passive &&
            " Each network is solved with its driver's impedance (ZMA if imported) and fitted to the acoustic slope, then every value is a stock part."}
        </p>
      )}
    </>
  );
}

/** What to buy and wire: parts or board, DSP outputs, wiring. */
function BuildTab({
  sys,
  parts,
  project,
  speakers,
}: {
  sys: SystemResult;
  parts: ReturnType<typeof crossoverParts>;
  project: Project;
  speakers: number;
}) {
  const kit = sys.kit;
  return (
    <>
      {parts.length > 0 && (
        <section className="card">
          <h2>{kit ? 'Resistors to add to the board' : 'Crossover (one speaker)'}</h2>
          {kit ? (
            <p className="small">
              Wire the {kit.brand} {kit.model} as supplied, then put the series resistor between the
              board output and the driver +, and the other one across the driver.
            </p>
          ) : (
            <CrossoverSchematic sys={sys} parts={parts} />
          )}
          <PartsList sys={sys} parts={parts} speakers={speakers} />
          <p className="small muted">
            Tolerance: the loosest that keeps the sum within 0.5 dB. Prices are typical retail.
          </p>
        </section>
      )}
      {kit && parts.length === 0 && (
        <section className="card">
          <h2>Crossover board</h2>
          <p className="small">
            The{' '}
            <a href={kit.url} target="_blank" rel="noreferrer">
              {kit.brand} {kit.model}
            </a>
            , wired as supplied.
          </p>
        </section>
      )}
      <DspOutputs sys={sys} />
      <Wiring sys={sys} speakers={speakers} />
      <button
        type="button"
        className="button"
        onClick={() =>
          download(`${fileBase(project)}-crossover.txt`, crossoverText(project, sys), 'text/plain')
        }
      >
        Download {parts.length ? 'the parts list' : 'the DSP settings'} (text)
      </button>
    </>
  );
}

/** Everything that can be adjusted, grouped. */
function TuneTab({
  result,
  sys,
  choice,
  set,
}: {
  result: ProjectResult;
  sys: SystemResult;
  choice: CrossoverChoice;
  set: (change: (c: CrossoverChoice) => void) => void;
}) {
  const passive = choice.mode === 'passive';
  const kit = sys.kit;
  const hasDsp = sys.channels.some((c) => c.dsp);
  const perWay = <K extends 'gains' | 'inverted' | 'delays'>(
    c: CrossoverChoice,
    key: K,
  ): NonNullable<CrossoverChoice[K]> => {
    const arr = (c[key] ?? []) as unknown[];
    while (arr.length < sys.ways.length) arr.push(key === 'gains' ? null : undefined);
    c[key] = arr as CrossoverChoice[K];
    return c[key] as NonNullable<CrossoverChoice[K]>;
  };
  const name = (i: number) => WAY_LABELS[sys.ways[i]!.id];

  return (
    <>
      <section className="card">
        <h2>Crossover points</h2>
        {sys.points.map((p, i) => {
          const low = sys.ways[i]?.driver?.driver;
          const high = sys.ways[i + 1]?.driver?.driver;
          const role = sys.ways[i + 1]?.id;
          const pair =
            low && high && role && role !== 'main' ? pairScore(low, high, role) : undefined;
          return (
            <div key={i} className="field-grid">
              <NumberField
                label={`${name(i)} → ${name(i + 1)}`}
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
                  label: `${o * 6} dB/oct`,
                }))}
                onChange={(v) =>
                  set((c) => void (c.points[i] = { ...(c.points[i] ?? {}), order: v }))
                }
              />
              {pair && (
                <p className="small muted field-note">
                  <span className={`badge grade-${pair.grade}`}>
                    {GRADE_LABELS[pair.grade]} · {pair.score}/100
                  </span>{' '}
                  works from {hz(pair.window[0])} to {hz(pair.window[1])}
                </p>
              )}
            </div>
          );
        })}
      </section>

      <section className="card">
        <h2>Each way</h2>
        {sys.ways.map((w, i) => (
          <div key={w.id} className="field-grid">
            <NumberField
              label={`${name(i)} ${passive ? 'level offset' : 'level'}`}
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
                { value: 'auto', label: `Auto (${w.inverted ? 'inverted' : 'normal'})` },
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
        ))}
        <NumberField
          label="Listening distance"
          node="filters"
          unit="m"
          value={choice.distance}
          auto={2}
          onChange={(v) => set((c) => (v === undefined ? delete c.distance : (c.distance = v)))}
        />
      </section>

      {hasDsp && (
        <section className="card">
          <h2>DSP</h2>
          <div className="field-grid">
            <SelectField<number>
              label="EQ bands per output"
              node="filters"
              value={
                sys.layout === 'dsp-passive'
                  ? (choice.dspEq ?? 5)
                  : choice.baffleEq === false
                    ? 0
                    : (choice.eqBands ?? 5)
              }
              options={[
                ...(sys.layout === 'dsp-passive' ? [] : [{ value: 0, label: 'None' }]),
                ...EQ_BAND_COUNTS.map((k) => ({ value: k, label: `${k}` })),
              ]}
              onChange={(v) =>
                set((c) => {
                  if (sys.layout === 'dsp-passive') c.dspEq = v;
                  else {
                    delete c.baffleEq;
                    c.eqBands = v;
                  }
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
        </section>
      )}

      {passive && (
        <section className="card">
          <h2>Passive parts</h2>
          {!kit && (
            <div className="field-grid">
              <SelectField<'precision' | 'cost'>
                label="Optimise for"
                node="filters"
                value={choice.goal ?? 'precision'}
                options={[
                  { value: 'precision', label: 'Precision' },
                  { value: 'cost', label: 'Cost (fewer, cheaper parts)' },
                ]}
                onChange={(v) => set((c) => void (c.goal = v))}
              />
              <SelectField
                label="Coils"
                node="filters"
                value={choice.coil ?? 'air'}
                options={[
                  { value: 'air', label: 'Air core' },
                  { value: 'iron', label: 'Iron core' },
                ]}
                onChange={(v) => set((c) => void (c.coil = v))}
              />
              <SelectField
                label="Baffle step cell"
                node="filters"
                value={(choice.baffleStep ?? !choice.dspEq) ? 'on' : 'off'}
                options={[
                  { value: 'on', label: 'On' },
                  { value: 'off', label: 'Off' },
                ]}
                onChange={(v) => set((c) => void (c.baffleStep = v === 'on'))}
              />
              <SelectField
                label="Zobel"
                node="filters"
                value={choice.zobel === false ? 'off' : 'on'}
                options={[
                  { value: 'on', label: 'On' },
                  { value: 'off', label: 'Off' },
                ]}
                onChange={(v) => set((c) => void (c.zobel = v === 'on'))}
              />
            </div>
          )}
          <BoardChoice result={result} />
        </section>
      )}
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

/** Identical parts grouped: same type and value (a level resistor is an ordinary resistor). */
export function groupParts(parts: CrossoverPart[]): PartGroup[] {
  const groups = new Map<string, PartGroup>();
  for (const p of parts) {
    const key = `${p.type}|${p.part.value}`;
    const t = PART_TYPES[p.type];
    const spec = p.part.kind === 'C' ? `${t.label}, ${t.volts} V or more` : t.label;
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
              <th scope="col">In use</th>
              <th scope="col">Way</th>
              <th scope="col">Price</th>
            </tr>
          </thead>
          <tbody>
            {parts.map((p) => (
              <tr key={p.ref}>
                <th scope="row">{p.ref}</th>
                <td>
                  {fmt(p.part.value, PART_UNIT[p.part.kind], 2)}
                  {p.special && (
                    <span className="muted small" title={specialText(p)}>
                      {' '}
                      special
                    </span>
                  )}
                </td>
                <td>{tol(p.tolerance)}</td>
                <td>{p.spec}</td>
                <td className={p.overload ? 'check-warn' : undefined} title={p.overload}>
                  {stressText(p)}
                  {p.overload ? ' ⚠' : ''}
                </td>
                <td>{sys.ways[p.way]!.label.split(':')[0]}</td>
                <td>{euros(p.price)}</td>
              </tr>
            ))}
          </tbody>
          <tfoot>
            <tr>
              <th scope="row" colSpan={6}>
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
    <>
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
    </>
  );
}
