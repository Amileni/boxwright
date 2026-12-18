import { useState } from 'react';
import {
  NODE_SPK_P,
  PART_TYPES,
  checkNetlist,
  netPartType,
  typeLoss,
  typesOf,
  type FilterFamily,
  type NetlistIssue,
  type PartKind,
  type PartTypeId,
} from '@boxwright/engine';
import {
  MATCH_LIMIT,
  PROFILE_DEFAULTS,
  PROFILE_LABELS,
  TEMPLATES,
  WAY_LABELS,
  addNode,
  blankCircuit,
  addPart,
  addWire,
  circuitNodes,
  customBasis,
  customMismatch,
  insertTemplate,
  nodeLabel,
  optimiseCustom,
  removeBlock,
  removePart,
  removeWire,
  renameNode,
  toggleBlock,
  ungroupBlock,
  updatePart,
  updateWire,
  wayDriverRe,
  wayImpedanceAt,
  type CircuitPart,
  type CrossoverPart,
  type CustomCrossover,
  type CustomStart,
  type Project,
  type ProjectResult,
  type TargetProfile,
  type PartChange,
  type SystemResult,
  type TemplateId,
  type WayCircuit,
} from '@boxwright/project';
import { UNITS, fromSI, toSI, type UnitId } from '@boxwright/units';
import { CrossoverSchematic } from './CrossoverSchematic.tsx';
import { ChangeChoices, useResolveChange } from './CustomChanges.tsx';
import { PART_UNIT, stressText } from '../lib/partText.ts';

/**
 * The hand-edited passive crossover (CUSTOM_CROSSOVER.md, section 6): one
 * panel per way, one line per part, blocks from templates, the drawn
 * schematic, undo and redo.
 */

const KIND_NAME: Record<PartKind, string> = { L: 'Coil', C: 'Capacitor', R: 'Resistor' };

/** A value typed in a display unit; keeps what is being typed ("1." while typing "1.5"). */
function UnitInput({
  value,
  unit,
  placeholder,
  label,
  signed,
  onChange,
}: {
  value: number | undefined;
  unit: UnitId;
  placeholder?: string | undefined;
  label: string;
  /** Negative values allowed (levels). */
  signed?: boolean;
  onChange: (si: number | undefined) => void;
}) {
  const shown = value === undefined ? '' : String(Number(fromSI(value, unit).toPrecision(4)));
  const [text, setText] = useState(shown);
  const [synced, setSynced] = useState(value);
  if (synced !== value) {
    setSynced(value);
    const typed = text === '' ? undefined : toSI(Number(text), unit);
    const same =
      typed === undefined || value === undefined
        ? typed === value
        : Math.abs(typed - value) <= 1e-9 * Math.max(1e-12, Math.abs(value));
    if (!same) setText(shown);
  }
  return (
    <span className="input-unit compact">
      <input
        type="number"
        inputMode="decimal"
        step="any"
        min={signed ? undefined : 0}
        aria-label={label}
        value={text}
        placeholder={placeholder}
        onChange={(e) => {
          setText(e.target.value);
          const n = Number(e.target.value);
          if (e.target.value === '') onChange(undefined);
          else if (Number.isFinite(n) && (signed || n >= 0)) onChange(toSI(n, unit));
        }}
      />
      <span className="unit">{UNITS[unit].symbol}</span>
    </span>
  );
}

/** Choose where to start from, before the first edit. */
export function CustomStartCard({
  sys,
  onStart,
}: {
  sys: SystemResult;
  onStart: (start: CustomStart) => void;
}) {
  const starts: { id: CustomStart; label: string; detail: string }[] = [
    {
      id: 'current',
      label: sys.kit ? `From the ${sys.kit.brand} ${sys.kit.model} board` : 'From this crossover',
      detail: 'The network Boxwright calculated, part for part. Change any value.',
    },
    {
      id: 'template',
      label: 'From textbook filters',
      detail:
        "A high-pass and a low-pass per way at the crossover points, sized for each driver's impedance.",
    },
    {
      id: 'blank',
      label: 'From scratch',
      detail: 'Each driver wired straight to the amplifier. Add your own parts and blocks.',
    },
  ];
  return (
    <section className="card">
      <h2>Customise the crossover</h2>
      <p className="small">
        Put your own values on the parts, change their types, add or remove parts and blocks. The
        box, the drivers and the baffle stay simulated, live.
      </p>
      <div className="custom-starts">
        {starts.map((s) => (
          <button
            key={s.id}
            type="button"
            className="button choice-card"
            onClick={() => onStart(s.id)}
          >
            <strong>{s.label}</strong>
            <span className="small muted">{s.detail}</span>
          </button>
        ))}
      </div>
    </section>
  );
}

export function CustomCrossoverEditor({
  project,
  result,
  sys,
  parts,
  custom,
  onChange,
  onLeave,
}: {
  project: Project;
  result: ProjectResult;
  sys: SystemResult;
  parts: CrossoverPart[];
  custom: CustomCrossover;
  onChange: (c: CustomCrossover) => void;
  /** Back to the calculated crossover. */
  onLeave: () => void;
}) {
  const [past, setPast] = useState<CustomCrossover[]>([]);
  const [future, setFuture] = useState<CustomCrossover[]>([]);
  const [hover, setHover] = useState<{ way: number; id: string }>();

  const commitCustom = (next: CustomCrossover) => {
    setPast((p) => [...p, custom].slice(-100));
    setFuture([]);
    onChange(next);
  };
  const commit = (ways: WayCircuit[]) => commitCustom({ ...custom, ways });
  const undo = () => {
    const prev = past.at(-1);
    if (!prev) return;
    setPast(past.slice(0, -1));
    setFuture([custom, ...future]);
    onChange(prev);
  };
  const redo = () => {
    const next = future[0];
    if (!next) return;
    setFuture(future.slice(1));
    setPast([...past, custom]);
    onChange(next);
  };

  const highlight = hover
    ? sys.ways[hover.way]?.netlist?.parts.find((p) => p.id === hover.id)
    : undefined;
  const board = /^board:(.+)$/.exec(custom.basedOn)?.[1];
  const based =
    custom.basedOn === 'calculated'
      ? 'based on the calculated crossover'
      : custom.basedOn === 'blank'
        ? 'built from scratch'
        : board
          ? `based on the ${board} board`
          : 'based on textbook filters';

  return (
    <div
      onKeyDown={(e) => {
        if (!(e.ctrlKey || e.metaKey) || (e.target as HTMLElement).tagName === 'INPUT') return;
        if (e.key === 'z' && !e.shiftKey) {
          e.preventDefault();
          undo();
        } else if (e.key === 'y' || (e.key === 'z' && e.shiftKey)) {
          e.preventDefault();
          redo();
        }
      }}
    >
      <section className="card">
        <div className="custom-head">
          <h2>Custom crossover</h2>
          <span className="small muted">{based}</span>
          <span className="spacer" />
          <button type="button" className="button" disabled={!past.length} onClick={undo}>
            Undo
          </button>
          <button type="button" className="button" disabled={!future.length} onClick={redo}>
            Redo
          </button>
          <button
            type="button"
            className="button"
            onClick={() => {
              if (
                window.confirm(
                  'Go back to the crossover Boxwright calculates? Your custom circuit is deleted.',
                )
              )
                onLeave();
            }}
          >
            Back to the calculated crossover
          </button>
        </div>
        <CrossoverSchematic sys={sys} parts={parts} highlight={highlight} />
      </section>
      <TargetCard
        project={project}
        result={result}
        sys={sys}
        custom={custom}
        onChange={commitCustom}
      />
      {sys.ways.map((w, k) => (
        <WayEditor
          key={w.id}
          sys={sys}
          way={k}
          ways={custom.ways}
          parts={parts}
          onCommit={commit}
          onHover={(id) => setHover(id ? { way: k, id } : undefined)}
        />
      ))}
    </div>
  );
}

function WayEditor({
  sys,
  way,
  ways,
  parts,
  onCommit,
  onHover,
}: {
  sys: SystemResult;
  way: number;
  ways: WayCircuit[];
  parts: CrossoverPart[];
  onCommit: (ways: WayCircuit[]) => void;
  onHover: (id: string | undefined) => void;
}) {
  const w = sys.ways[way]!;
  const all = sys.ways.map((_, i) => ways[i] ?? blankCircuit());
  const circuit = all[way]!;
  const issues = checkNetlist(circuit);
  const nodes = circuitNodes(circuit);
  const inBlock = new Set(circuit.blocks.flatMap((b) => b.parts));
  const free = circuit.parts.filter((p) => !inBlock.has(p.id));

  const row = (p: CircuitPart) => (
    <PartRow
      key={p.id}
      part={p}
      nodes={nodes}
      circuit={circuit}
      info={parts.find((x) => x.way === way && x.id === p.id)}
      issues={issues.filter((i) => i.kind === 'loop' && i.part === p.id)}
      onChange={(change) => onCommit(updatePart(all, way, p.id, change))}
      onRemove={() => onCommit(removePart(all, way, p.id))}
      onHover={onHover}
    />
  );

  return (
    <section className="card custom-way">
      <h3>
        {WAY_LABELS[w.id]}
        <span className="small muted">
          {' '}
          {w.driver ? `${w.driver.driver.brand} ${w.driver.driver.model}` : ''}
          {w.inverted ? ', wired inverted' : ''}
        </span>
      </h3>
      {issues.length > 0 && (
        <ul className="check-list">
          {issues.map((i, n) => (
            <li key={n} className="check-warn">
              ⚠ {issueText(circuit, i)}
            </li>
          ))}
        </ul>
      )}
      <table className="params custom-parts">
        <thead>
          <tr>
            <th scope="col">Part</th>
            <th scope="col">Type</th>
            <th scope="col">Value</th>
            <th scope="col">DCR / ESR</th>
            <th scope="col">From</th>
            <th scope="col">To</th>
            <th scope="col" title="Locked parts are kept by Optimise">
              🔒
            </th>
            <th scope="col">In use</th>
            <th scope="col">
              <span className="sr-only">Remove</span>
            </th>
          </tr>
        </thead>
        {circuit.blocks.map((b) => {
          const own = circuit.parts.filter((p) => b.parts.includes(p.id));
          return (
            <tbody key={b.id} className="custom-block">
              <tr className="custom-block-head">
                <th colSpan={6} scope="rowgroup">
                  <button
                    type="button"
                    className="link-button"
                    aria-expanded={!b.folded}
                    onClick={() => onCommit(toggleBlock(all, way, b.id))}
                  >
                    {b.folded ? '▸' : '▾'} {b.name}
                  </button>
                  {b.folded && (
                    <span className="small muted"> {own.map((p) => p.label).join(', ')}</span>
                  )}
                </th>
                <td colSpan={3} className="custom-block-actions">
                  <button
                    type="button"
                    className="link-button small"
                    onClick={() => onCommit(ungroupBlock(all, way, b.id))}
                  >
                    Ungroup
                  </button>{' '}
                  <button
                    type="button"
                    className="link-button small"
                    onClick={() => onCommit(removeBlock(all, way, b.id))}
                  >
                    Remove
                  </button>
                </td>
              </tr>
              {!b.folded && own.map(row)}
            </tbody>
          );
        })}
        {free.length > 0 && <tbody>{free.map(row)}</tbody>}
      </table>
      {!circuit.parts.length && (
        <p className="small muted">No parts: the driver is wired straight to the amplifier.</p>
      )}
      <Wires
        circuit={circuit}
        nodes={nodes}
        onChange={(i, n) => onCommit(updateWire(all, way, i, n))}
        onRemove={(i) => onCommit(removeWire(all, way, i))}
      />
      <AddBar
        sys={sys}
        way={way}
        onPart={(kind, place) => onCommit(addPart(all, way, kind, place))}
        onWire={() => onCommit(addWire(all, way, NODE_SPK_P, NODE_SPK_P))}
        onNode={() => onCommit(addNode(all, way))}
        onTemplate={(id, o) => onCommit(insertTemplate(all, way, id, o))}
      />
      <NodeNames
        circuit={circuit}
        onRename={(n, name) => onCommit(renameNode(all, way, n, name))}
      />
    </section>
  );
}

function issueText(c: WayCircuit, i: NetlistIssue): string {
  if (i.kind === 'floating' && i.node) {
    return `Node "${nodeLabel(c, i.node)}" leads nowhere: connect a second part to it, or remove the part that uses it.`;
  }
  if (i.kind === 'driver') {
    return `${i.message} This way is not simulated until it is.`;
  }
  return i.message;
}

function PartRow({
  part: p,
  nodes,
  circuit,
  info,
  issues,
  onChange,
  onRemove,
  onHover,
}: {
  part: CircuitPart;
  nodes: string[];
  circuit: WayCircuit;
  info: CrossoverPart | undefined;
  issues: NetlistIssue[];
  onChange: (change: PartChange) => void;
  onRemove: () => void;
  onHover: (id: string | undefined) => void;
}) {
  const type: PartTypeId = netPartType(p);
  const t = PART_TYPES[type];
  const loss = p.kind === 'R' ? undefined : typeLoss(type, p.value);
  const nodeSelect = (end: 0 | 1) => (
    <select
      aria-label={`${p.label} ${end ? 'to' : 'from'}`}
      value={p.nodes[end]}
      onChange={(e) => {
        const nodes: [string, string] = [...p.nodes];
        nodes[end] = e.target.value;
        onChange({ nodes });
      }}
    >
      {nodes.map((n) => (
        <option key={n} value={n}>
          {nodeLabel(circuit, n)}
        </option>
      ))}
    </select>
  );
  return (
    <tr
      className={issues.length || info?.overload ? 'check-warn' : undefined}
      onMouseEnter={() => onHover(p.id)}
      onMouseLeave={() => onHover(undefined)}
      title={issues.map((i) => i.message).join(' ') || info?.overload || undefined}
    >
      <th scope="row">
        {p.label}
        {p.edited && (
          <span className="muted small" title="Changed by hand">
            {' '}
            ✎
          </span>
        )}
      </th>
      <td>
        <select
          aria-label={`${p.label} type`}
          value={type}
          onChange={(e) => onChange({ type: e.target.value as PartTypeId })}
        >
          {typesOf(p.kind).map((x) => (
            <option key={x.id} value={x.id}>
              {x.label}
            </option>
          ))}
        </select>
      </td>
      <td>
        <UnitInput
          label={`${p.label} value`}
          value={p.value}
          unit={PART_UNIT[p.kind]}
          onChange={(v) => v !== undefined && onChange({ value: v })}
        />
        {info?.special && (
          <span className="muted small" title={`Not a stock ${t.label.toLowerCase()} value`}>
            {' '}
            special
          </span>
        )}
      </td>
      <td>
        {loss === undefined ? (
          <span className="muted small">—</span>
        ) : (
          <UnitInput
            label={`${p.label} ${p.kind === 'L' ? 'DCR' : 'ESR'}`}
            value={p.loss}
            unit="ohm"
            placeholder={`${loss.toPrecision(2)}`}
            onChange={(v) => onChange({ loss: v })}
          />
        )}
      </td>
      <td>{nodeSelect(0)}</td>
      <td>{nodeSelect(1)}</td>
      <td>
        <input
          type="checkbox"
          aria-label={`Lock ${p.label}`}
          checked={!!p.locked}
          onChange={(e) => onChange({ locked: e.target.checked || undefined })}
        />
      </td>
      <td className="small">
        {info?.stress ? stressText(info) : '—'}
        {info?.overload && ' ⚠'}
      </td>
      <td>
        <button
          type="button"
          className="link-button"
          aria-label={`Remove ${p.label}`}
          onClick={onRemove}
        >
          ✕
        </button>
      </td>
    </tr>
  );
}

function AddBar({
  sys,
  way,
  onPart,
  onWire,
  onNode,
  onTemplate,
}: {
  sys: SystemResult;
  way: number;
  onPart: (kind: PartKind, place: 'series' | 'shunt') => void;
  onWire: () => void;
  onNode: () => void;
  onTemplate: (id: TemplateId, o: Parameters<typeof insertTemplate>[3]) => void;
}) {
  const w = sys.ways[way]!;
  const defaultFreq = w.highPass?.freq ?? w.lowPass?.freq ?? 2000;
  const [template, setTemplate] = useState<TemplateId>(
    w.highPass ? 'high-pass' : w.lowPass ? 'low-pass' : 'zobel',
  );
  const [freq, setFreq] = useState(defaultFreq);
  const [order, setOrder] = useState(2);
  const [family, setFamily] = useState<FilterFamily>('LR');
  const [padDb, setPadDb] = useState(3);
  const [place, setPlace] = useState<'series' | 'shunt'>('series');
  const filter = template === 'high-pass' || template === 'low-pass';
  const needsFreq = template !== 'l-pad' && template !== 'zobel';
  return (
    <div className="custom-add">
      <span className="small">Add</span>
      {(['L', 'C', 'R'] as const).map((k) => (
        <button key={k} type="button" className="button" onClick={() => onPart(k, place)}>
          + {KIND_NAME[k]}
        </button>
      ))}
      <select
        aria-label="Where the part goes"
        value={place}
        onChange={(e) => setPlace(e.target.value as 'series' | 'shunt')}
      >
        <option value="series">in series, before the driver</option>
        <option value="shunt">across the driver</option>
      </select>
      <button type="button" className="button" onClick={onNode}>
        + Node
      </button>
      <button type="button" className="button" onClick={onWire}>
        + Wire
      </button>
      <span className="custom-add-block">
        <select
          aria-label="Block to add"
          value={template}
          onChange={(e) => setTemplate(e.target.value as TemplateId)}
        >
          {TEMPLATES.map((t) => (
            <option key={t.id} value={t.id}>
              {t.label}
            </option>
          ))}
        </select>
        {filter && (
          <>
            <select
              aria-label="Slope"
              value={order}
              onChange={(e) => setOrder(Number(e.target.value))}
            >
              {[1, 2, 3, 4].map((n) => (
                <option key={n} value={n}>
                  {n * 6} dB/oct
                </option>
              ))}
            </select>
            <select
              aria-label="Alignment"
              value={family}
              onChange={(e) => setFamily(e.target.value as FilterFamily)}
            >
              <option value="LR">Linkwitz-Riley</option>
              <option value="BW">Butterworth</option>
              <option value="BE">Bessel</option>
            </select>
          </>
        )}
        {needsFreq && (
          <UnitInput label="Frequency" value={freq} unit="Hz" onChange={(v) => v && setFreq(v)} />
        )}
        {template === 'l-pad' && (
          <UnitInput
            label="Level to lose"
            value={padDb}
            unit="dB"
            onChange={(v) => v && setPadDb(v)}
          />
        )}
        <button
          type="button"
          className="button"
          onClick={() =>
            onTemplate(template, {
              r0: wayImpedanceAt(sys, way, freq),
              freq,
              family,
              order,
              padDb,
              ...wayDriverRe(sys, way),
            })
          }
        >
          Insert block
        </button>
      </span>
    </div>
  );
}

/** Zero-ohm connections, editable like parts. */
function Wires({
  circuit,
  nodes,
  onChange,
  onRemove,
}: {
  circuit: WayCircuit;
  nodes: string[];
  onChange: (index: number, nodes: [string, string]) => void;
  onRemove: (index: number) => void;
}) {
  if (!circuit.wires.length) return null;
  const select = (i: number, end: 0 | 1) => (
    <select
      aria-label={`Wire ${i + 1} ${end ? 'to' : 'from'}`}
      value={circuit.wires[i]![end]}
      onChange={(e) => {
        const n: [string, string] = [...circuit.wires[i]!];
        n[end] = e.target.value;
        onChange(i, n);
      }}
    >
      {nodes.map((n) => (
        <option key={n} value={n}>
          {nodeLabel(circuit, n)}
        </option>
      ))}
    </select>
  );
  return (
    <details className="small custom-wires">
      <summary>
        Wires ({circuit.wires.length}):{' '}
        {circuit.wires
          .map(([a, b]) => `${nodeLabel(circuit, a)} – ${nodeLabel(circuit, b)}`)
          .join(', ')}
      </summary>
      <ul>
        {circuit.wires.map((_, i) => (
          <li key={i}>
            {select(i, 0)} to {select(i, 1)}{' '}
            <button
              type="button"
              className="link-button"
              aria-label={`Remove wire ${i + 1}`}
              onClick={() => onRemove(i)}
            >
              ✕
            </button>
          </li>
        ))}
      </ul>
    </details>
  );
}

/** Rename the inner nodes ("after L1"). */
function NodeNames({
  circuit,
  onRename,
}: {
  circuit: WayCircuit;
  onRename: (node: string, name: string) => void;
}) {
  const inner = circuitNodes(circuit).slice(4);
  if (!inner.length) return null;
  return (
    <details className="small">
      <summary>Node names</summary>
      <div className="custom-nodes">
        {inner.map((n) => (
          <label key={n}>
            {n}{' '}
            <input
              type="text"
              defaultValue={circuit.nodeNames?.[n] ?? ''}
              placeholder={n}
              onBlur={(e) => {
                if (e.target.value !== (circuit.nodeNames?.[n] ?? '')) onRename(n, e.target.value);
              }}
            />
          </label>
        ))}
      </div>
    </details>
  );
}

const PROFILE_KINDS = Object.keys(PROFILE_LABELS) as TargetProfile['kind'][];

/** Target profile, Optimise, Recalculate (sections 7 and 8). */
function TargetCard({
  project,
  result,
  sys,
  custom,
  onChange,
}: {
  project: Project;
  result: ProjectResult;
  sys: SystemResult;
  custom: CustomCrossover;
  onChange: (c: CustomCrossover) => void;
}) {
  const [busy, setBusy] = useState<string>();
  const [message, setMessage] = useState<string>();
  const resolve = useResolveChange(project, result);
  const t = custom.target;
  const setTarget = (next: TargetProfile) => onChange({ ...custom, target: next });
  const num = (
    label: string,
    value: number,
    unit: UnitId,
    min: number,
    max: number,
    apply: (v: number) => TargetProfile,
  ) => (
    <label className="small">
      {label}
      <UnitInput
        label={label}
        value={value}
        unit={unit}
        signed={min < 0}
        onChange={(v) => {
          if (v === undefined || v < min || v > max) return;
          setTarget(apply(v));
        }}
      />
    </label>
  );
  const later = (name: string, f: () => void) => {
    setBusy(name);
    setMessage(undefined);
    // Let the button show its state before the computation.
    setTimeout(() => {
      f();
      setBusy(undefined);
    }, 20);
  };
  const drift = customMismatch(sys);
  const locked = custom.ways.flatMap((w) => w.parts).filter((p) => p.locked).length;

  return (
    <section className="card">
      <h3>Target</h3>
      <div className="custom-target">
        <label className="small">
          Profile
          <select
            value={t.kind}
            onChange={(e) => {
              const kind = e.target.value as TargetProfile['kind'];
              setTarget({
                ...PROFILE_DEFAULTS[kind],
                ...(t.offset !== undefined ? { offset: t.offset } : {}),
              });
            }}
          >
            {PROFILE_KINDS.map((k) => (
              <option key={k} value={k}>
                {PROFILE_LABELS[k]}
              </option>
            ))}
          </select>
        </label>
        {t.kind === 'tilt' && (
          <>
            {num('Slope (dB/oct)', t.slope, 'dB', -1.5, 0, (v) => ({ ...t, slope: v }))}
            {num('From', t.pivot, 'Hz', 100, 10000, (v) => ({ ...t, pivot: v }))}
          </>
        )}
        {t.kind === 'presence-dip' &&
          num('Depth at 3 kHz', t.depth, 'dB', -3, 0, (v) => ({ ...t, depth: v }))}
        {t.kind === 'soft-treble' && (
          <>
            {num('Above', t.corner, 'Hz', 2000, 16000, (v) => ({ ...t, corner: v }))}
            {num('Cut', t.cut, 'dB', -3, 0, (v) => ({ ...t, cut: v }))}
          </>
        )}
        {num('Level offset', t.offset ?? 0, 'dB', -10, 10, (v) => ({ ...t, offset: v }))}
      </div>
      <p className="small muted">
        Drawn dotted on the response chart. The level stays the automatic one (the least sensitive
        driver), moved by the offset.
      </p>
      <div className="custom-add">
        <button
          type="button"
          className="button primary"
          disabled={!!busy}
          onClick={() =>
            later('optimise', () => {
              const r = optimiseCustom(project, sys, custom);
              if (!r.moved) {
                setMessage(
                  `Nothing better found: the circuit stays (±${r.before.toFixed(2)} dB RMS).`,
                );
                return;
              }
              onChange({ ...custom, ways: r.ways });
              setMessage(
                `${r.moved} part${r.moved > 1 ? 's' : ''} moved, every value in stock: ${r.before.toFixed(2)} → ${r.after.toFixed(2)} dB RMS from the target (200 Hz – 15 kHz).`,
              );
            })
          }
        >
          {busy === 'optimise' ? 'Optimising…' : 'Optimise'}
        </button>
        <button
          type="button"
          className="button"
          disabled={!!busy}
          onClick={() => {
            if (
              !window.confirm(
                'Replace the circuit by the network Boxwright calculates for this target? The current circuit is kept as a "Before recalculation" snapshot.',
              )
            )
              return;
            later('recalculate', () => resolve('everything'));
          }}
        >
          {busy === 'recalculate' ? 'Recalculating…' : 'Recalculate'}
        </button>
        <span className="small muted">
          Optimise moves the values of the unlocked parts{locked ? ` (${locked} locked)` : ''},
          keeping the circuit and the types; Recalculate starts again from the calculated network.
        </span>
      </div>
      {message && <p className="small">{message}</p>}
      {drift > MATCH_LIMIT && (
        <div className="custom-drift">
          <p className="small check-warn">
            ⚠ The sum is up to {drift.toFixed(1)} dB off the target between 200 Hz and 15 kHz.
          </p>
          <ChangeChoices busy={!!busy} onChoose={(c) => later(c, () => resolve(c))} />
        </div>
      )}
      <label className="small">
        <input
          type="checkbox"
          checked={custom.askOnChange !== false}
          onChange={(e) => {
            const { askOnChange: _a, ...rest } = custom;
            // Asking again starts from the project as it is now.
            onChange(
              e.target.checked
                ? { ...rest, basis: customBasis(project) }
                : { ...rest, askOnChange: false },
            );
          }}
        />{' '}
        Ask what to do with this circuit when the drivers, crossover points, load or target change
      </label>
    </section>
  );
}
