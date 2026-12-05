import { useMemo, useState } from 'react';
import { parseCurve, type Driver } from '@boxwright/drivers';
import {
  WAY_LABELS,
  type ImportedCurve,
  type ProjectResult,
  type WayId,
  type WayMeasurements,
  type WayResult,
  type WayRole,
} from '@boxwright/project';
import { Choice, NumberField, SelectField } from './fields.tsx';
import { useLibrary } from '../lib/library.ts';
import { useApp } from '../lib/store.ts';
import { hz } from '../lib/format.ts';

type WayCount = '1' | '2' | '3';

/** A midrange: a cone of 5.5″ or less (by area). */
const isMid = (d: Driver) =>
  (d.kind === 'midrange' || d.kind === 'woofer' || d.kind === 'fullrange') &&
  (d.ts.sd?.value ?? 1) <= 0.009;

/**
 * Number of ways, the drivers of the other ways, and the measured curves of
 * every way (DESIGN.md, section 10.9).
 */
export function WaysPanel({ result }: { result: ProjectResult }) {
  const project = useApp((s) => s.project);
  const update = useApp((s) => s.update);
  const lib = useLibrary();
  const ways = project.ways ?? [];
  const count = String(1 + ways.length) as WayCount;

  const bank = useMemo(
    () => lib.entries.flatMap((e) => (e.origin !== 'remote' && e.driver ? [e.driver] : [])),
    [lib.entries],
  );
  const tweeters = bank.filter((d) => d.kind === 'tweeter');
  const mids = bank.filter(isMid);

  const setCount = (v: WayCount) =>
    update((p) => {
      const keep = (role: WayRole) => p.ways?.find((w) => w.role === role) ?? { role };
      if (v === '1') delete p.ways;
      else if (v === '2') p.ways = [keep('tweeter')];
      else p.ways = [keep('mid'), keep('tweeter')];
      if (v !== '1') p.crossover ??= { mode: 'active', points: [] };
      // Crossover points depend on the number of ways.
      if (p.crossover) p.crossover.points = [];
    });

  const sys = result.system;
  const wayResult = (id: WayId) => sys?.ways.find((w) => w.id === id);

  return (
    <section className="card">
      <h2>Ways</h2>
      <Choice<WayCount>
        label="Drivers per speaker"
        node="driver"
        value={count}
        options={[
          { value: '1', label: '1 way', detail: 'One driver (full range or woofer alone)' },
          { value: '2', label: '2 ways', detail: 'Woofer + tweeter' },
          { value: '3', label: '3 ways', detail: 'Woofer + midrange + tweeter' },
        ]}
        onChange={setCount}
      />
      {ways.map((w) => {
        const list = w.role === 'tweeter' ? tweeters : mids;
        return (
          <SelectField
            key={w.role}
            label={WAY_LABELS[w.role]}
            node="driver"
            value={w.driver?.id}
            placeholder={`Choose a ${WAY_LABELS[w.role].toLowerCase()}…`}
            options={list.map((d) => ({ value: d.id, label: `${d.brand} ${d.model}` }))}
            onChange={(id) =>
              update((p) => {
                const way = p.ways?.find((x) => x.role === w.role);
                const d = list.find((x) => x.id === id);
                if (way && d) way.driver = d;
              })
            }
          />
        );
      })}
      {ways.length > 0 && (
        <p className="small muted">
          Tweeters and midranges come from the bank and your imports (a JSON or CSV with{' '}
          <code>kind</code> = tweeter or midrange).
        </p>
      )}

      <h3>Measured curves</h3>
      <p className="small muted">
        Import the manufacturer's FRD (response) and ZMA (impedance) of each driver, usually in the
        "FRD/ZMA" download of its product page. Above the splice frequency the FRD replaces the
        model; below it the box simulation is kept.
      </p>
      <MeasurementsRow
        id="main"
        label={`${WAY_LABELS.main}${project.driver ? `: ${project.driver.brand} ${project.driver.model}` : ''}`}
        meas={project.main ?? {}}
        used={wayResult('main')}
        onChange={(change) =>
          update((p) => {
            p.main = { ...(p.main ?? {}) };
            change(p.main);
          })
        }
      />
      {ways.map((w) => (
        <MeasurementsRow
          key={w.role}
          id={w.role}
          label={`${WAY_LABELS[w.role]}${w.driver ? `: ${w.driver.brand} ${w.driver.model}` : ''}`}
          meas={w}
          used={wayResult(w.role)}
          onChange={(change) =>
            update((p) => {
              const way = p.ways?.find((x) => x.role === w.role);
              if (way) change(way);
            })
          }
        />
      ))}
    </section>
  );
}

function MeasurementsRow({
  id,
  label,
  meas,
  used,
  onChange,
}: {
  id: WayId;
  label: string;
  meas: WayMeasurements;
  used: WayResult | undefined;
  onChange: (change: (m: WayMeasurements) => void) => void;
}) {
  const [message, setMessage] = useState<string>();
  const load = async (kind: 'frd' | 'zma', files: FileList | null) => {
    const file = files?.[0];
    if (!file) return;
    const r = parseCurve(await file.text());
    if (!r.ok) {
      setMessage(`${file.name}: ${r.errors.join(' ')}`);
      return;
    }
    const curve: ImportedCurve = { name: file.name, ...r.curve };
    onChange((m) => void (m[kind] = curve));
    setMessage(
      `${file.name}: ${r.curve.freq.length} points, ${hz(r.curve.freq[0])} to ${hz(r.curve.freq.at(-1))}.`,
    );
  };
  return (
    <div className="measurements">
      <strong className="small">{label}</strong>
      <div className="measurements-files">
        {(['frd', 'zma'] as const).map((kind) => (
          <span key={kind} className="file-chip">
            {meas[kind] ? (
              <>
                {kind.toUpperCase()}: {meas[kind].name}{' '}
                <button
                  type="button"
                  className="link-button"
                  onClick={() => onChange((m) => void delete m[kind])}
                >
                  remove
                </button>
              </>
            ) : (
              <label className="link-button">
                Import {kind.toUpperCase()}
                <input
                  type="file"
                  accept=".frd,.zma,.txt,.csv"
                  hidden
                  onChange={(e) => void load(kind, e.target.files)}
                />
              </label>
            )}
          </span>
        ))}
      </div>
      <div className="field-grid">
        {meas.frd && (
          <NumberField
            label="Splice (model below)"
            node="driver"
            unit="Hz"
            value={meas.splice}
            auto={used?.splice}
            onChange={(v) => onChange((m) => (v === undefined ? delete m.splice : (m.splice = v)))}
          />
        )}
        <NumberField
          label="Acoustic centre behind the baffle"
          node="driver"
          unit="mm"
          value={meas.acousticOffset}
          auto={used?.offset}
          hint={
            id === 'tweeter' ? 'A dome sits almost at the baffle.' : 'About the voice coil plane.'
          }
          onChange={(v) =>
            onChange((m) => (v === undefined ? delete m.acousticOffset : (m.acousticOffset = v)))
          }
        />
      </div>
      {message && <p className="small muted">{message}</p>}
    </div>
  );
}
