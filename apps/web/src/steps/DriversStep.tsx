import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  PARAM_UNITS,
  SIZE_CLASSES,
  driverId,
  sizeClass,
  fromBoxdex,
  importCsv,
  parseDriver,
  type BoxdexCone,
  type Driver,
  type DriverOrigin,
  type SizeClass,
  type Sourced,
  type TsParam,
} from '@boxwright/drivers';
import { estimateSize, formatOf, type ProjectResult } from '@boxwright/project';
import { UNITS, fromSI, toSI, type UnitId } from '@boxwright/units';
import { filterEntries, useLibrary, type LibraryEntry } from '../lib/library.ts';
import { useApp } from '../lib/store.ts';
import { useInfluence } from '../components/influence.tsx';
import { WaysPanel } from '../components/WaysPanel.tsx';
import { BuildProposals } from '../components/BuildProposals.tsx';
import { SizeLine } from '../components/SizeLine.tsx';

/** Boxdex drivers fetched per search to show their size. */
const REMOTE_PREVIEW = 20;

const ORIGIN_LABELS: Record<DriverOrigin, string> = {
  published: 'Curated',
  remote: 'Boxdex',
  local: 'Mine',
};

/** Display units for driver parameters. */
const DISPLAY: Record<string, { label: string; unit: UnitId | null }> = {
  fs: { label: 'Fs', unit: 'Hz' },
  qts: { label: 'Qts', unit: null },
  qes: { label: 'Qes', unit: null },
  qms: { label: 'Qms', unit: null },
  vas: { label: 'Vas', unit: 'L' },
  re: { label: 'Re', unit: 'ohm' },
  le: { label: 'Le', unit: 'mH' },
  sd: { label: 'Sd', unit: 'cm2' },
  xmax: { label: 'Xmax', unit: 'mm' },
  bl: { label: 'Bl', unit: 'Tm' },
  mms: { label: 'Mms', unit: 'g' },
  cms: { label: 'Cms', unit: 'mm_per_N' },
  zNominal: { label: 'Impedance', unit: 'ohm' },
  powerRms: { label: 'Power', unit: 'W' },
  sensitivity: { label: 'Sensitivity', unit: null },
  nominalSize: { label: 'Nominal size', unit: 'in' },
  outerDiameter: { label: 'Outer Ø', unit: 'mm' },
  cutoutDiameter: { label: 'Cutout Ø', unit: 'mm' },
  depth: { label: 'Depth', unit: 'mm' },
  displacementVolume: { label: 'Displacement', unit: 'L' },
};

const TS_ORDER: TsParam[] = [
  'fs',
  'qts',
  'qes',
  'qms',
  'vas',
  're',
  'le',
  'sd',
  'xmax',
  'bl',
  'mms',
  'cms',
];

export function DriversStep({ result }: { result: ProjectResult }) {
  const lib = useLibrary();
  const project = useApp((s) => s.project);
  const update = useApp((s) => s.update);
  const format = formatOf(project.context.format);
  const guided = format !== undefined && format.id !== 'any';
  const [tab, setTab] = useState<'builds' | 'search'>(guided ? 'builds' : 'search');
  const [query, setQuery] = useState('');
  const [origin, setOrigin] = useState<DriverOrigin | 'all'>('all');
  const [size, setSize] = useState<SizeClass | 'all'>('all');
  const [busy, setBusy] = useState<string>();
  const [message, setMessage] = useState<string>();
  const [manual, setManual] = useState(false);
  const [loaded, setLoaded] = useState<Map<string, Driver>>(() => new Map());
  const inFlight = useRef(new Set<string>());
  const influence = useInfluence('driver');

  const { remoteStatus, loadRemote, resolve } = lib;
  useEffect(() => {
    if (remoteStatus === 'idle') void loadRemote();
  }, [remoteStatus, loadRemote]);

  const driverOf = useCallback((e: LibraryEntry) => e.driver ?? loaded.get(e.id), [loaded]);

  const results = useMemo(() => {
    const matches = filterEntries(lib.entries, query, origin, 200).filter(
      (e) => driverOf(e)?.kind !== 'passive-radiator',
    );
    const sized = matches.filter((e) => {
      if (size === 'all') return true;
      const d = driverOf(e);
      return d !== undefined && sizeClass(d) === size;
    });
    if (!format?.volume) return sized.slice(0, 60);
    // Drivers that fit the chosen format first; the others keep the search order.
    const rank = (e: LibraryEntry) => {
      const d = driverOf(e);
      if (!d) return 1;
      const fit = estimateSize(d, format, result.targets).fit;
      return fit === 'fits' ? 0 : 1;
    };
    return sized
      .map((e, i) => ({ e, i, r: rank(e) }))
      .sort((a, b) => a.r - b.r || a.i - b.i)
      .map((x) => x.e)
      .slice(0, 60);
  }, [lib.entries, query, origin, size, driverOf, format, result.targets]);

  // Fetch the first visible Boxdex drivers to show their size (cached, at most 20
  // per search). Requests are never cancelled: their results are kept.
  // The preview set depends on the search only, not on what is already loaded,
  // so loading never pulls more drivers into it.
  const preview = useMemo(
    () =>
      new Set(
        filterEntries(lib.entries, query, origin, 200)
          .filter((e) => e.origin === 'remote')
          .slice(0, REMOTE_PREVIEW)
          .map((e) => e.id),
      ),
    [lib.entries, query, origin],
  );
  useEffect(() => {
    const todo = lib.entries.filter(
      (e) => preview.has(e.id) && !loaded.has(e.id) && !inFlight.current.has(e.id),
    );
    for (let i = 0; i < todo.length; i += 4) {
      const batch = todo.slice(i, i + 4);
      batch.forEach((e) => inFlight.current.add(e.id));
      void Promise.allSettled(batch.map((e) => resolve(e))).then((got) => {
        setLoaded((prev) => {
          const next = new Map(prev);
          got.forEach((g, k) => {
            if (g.status === 'fulfilled') next.set(batch[k]!.id, g.value);
          });
          return next;
        });
      });
    }
  }, [lib.entries, preview, loaded, resolve]);

  const pick = async (entry: LibraryEntry) => {
    setBusy(entry.id);
    setMessage(undefined);
    try {
      const d = await lib.resolve(entry);
      if (d.kind === 'tweeter') {
        // A tweeter starts a 2-way (or replaces the tweeter): woofers that suit it
        // are proposed in the Ways card below.
        update((p) => {
          const way = p.ways?.find((w) => w.role === 'tweeter');
          if (way) way.driver = d;
          else p.ways = [...(p.ways ?? []), { role: 'tweeter', driver: d }];
          p.crossover ??= { mode: 'active', points: [] };
        });
        setMessage(
          `${d.brand} ${d.model} is the tweeter. ${project.driver ? 'See how it suits your woofer below.' : 'Pick a woofer: suggestions below.'}`,
        );
        return;
      }
      update((p) => {
        p.driver = d;
        delete p.load.kind;
      });
    } catch (e) {
      setMessage(
        `Could not load ${entry.brand} ${entry.model}: ${e instanceof Error ? e.message : e}`,
      );
    } finally {
      setBusy(undefined);
    }
  };

  const onFiles = async (files: FileList | null) => {
    if (!files) return;
    const added: Driver[] = [];
    const notes: string[] = [];
    for (const file of Array.from(files)) {
      const text = await file.text();
      if (/\.csv$/i.test(file.name)) {
        const r = importCsv(text, file.name);
        added.push(...r.drivers);
        notes.push(...r.errors, ...r.warnings);
      } else if (/\.json$/i.test(file.name)) {
        try {
          const json = JSON.parse(text) as Record<string, unknown>;
          if ('fsHz' in json && 'brand' in json) {
            const d = fromBoxdex(json as unknown as BoxdexCone, {
              path: file.name,
              commit: 'local-file',
            });
            added.push({ ...d, id: driverId(d.brand, d.model), license: 'LicenseRef-Local' });
          } else {
            const r = parseDriver(json);
            if (r.ok) added.push(r.driver);
            else notes.push(`${file.name}: ${r.errors.slice(0, 3).join('; ')}`);
          }
        } catch {
          notes.push(`${file.name}: not valid JSON.`);
        }
      } else {
        notes.push(`${file.name}: use a .json or .csv file. FRD/ZMA curves are used from lot 3.`);
      }
    }
    if (added.length) {
      await lib.addLocal(added);
      update((p) => {
        p.driver = added[0]!;
        delete p.load.kind;
      });
      setOrigin('local');
    }
    setMessage([`${added.length} driver(s) imported.`, ...notes].join(' '));
  };

  const state = result.driver;
  const bank = useMemo(
    () => lib.entries.flatMap((e) => (e.origin !== 'remote' && e.driver ? [e.driver] : [])),
    [lib.entries],
  );

  return (
    <div className="step-body">
      <div className="tabs tabs-large" role="tablist" aria-label="How to choose">
        <button
          type="button"
          role="tab"
          aria-selected={tab === 'builds'}
          className={tab === 'builds' ? 'tab active' : 'tab'}
          onClick={() => setTab('builds')}
        >
          Suggested builds
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={tab === 'search'}
          className={tab === 'search' ? 'tab active' : 'tab'}
          onClick={() => setTab('search')}
        >
          I know my driver
        </button>
      </div>

      {tab === 'builds' && <BuildProposals bank={bank} result={result} />}

      {tab === 'search' && (
        <div className="picker" {...influence}>
          <p className="lead">Search the bank by brand and model, or import your driver's data.</p>
          <div className="picker-bar">
            <input
              type="search"
              className="search"
              placeholder="e.g. Dayton RS180, SB17NRX, Audax…"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              aria-label="Search drivers"
            />
            <div className="chips" role="group" aria-label="Source">
              {(['all', 'published', 'remote', 'local'] as const).map((o) => (
                <button
                  key={o}
                  type="button"
                  className={origin === o ? 'chip active' : 'chip'}
                  aria-pressed={origin === o}
                  onClick={() => setOrigin(o)}
                >
                  {o === 'all' ? 'All' : ORIGIN_LABELS[o]}
                </button>
              ))}
            </div>
          </div>
          <div className="chips" role="group" aria-label="Driver size">
            {(['all', ...SIZE_CLASSES.map((c) => c.id)] as const).map((c) => (
              <button
                key={c}
                type="button"
                className={size === c ? 'chip active' : 'chip'}
                aria-pressed={size === c}
                onClick={() => setSize(c)}
              >
                {c === 'all' ? 'Any size' : SIZE_CLASSES.find((x) => x.id === c)!.label}
              </button>
            ))}
          </div>

          <p className="muted small">
            {lib.remoteStatus === 'loading' && 'Loading the Boxdex index…'}
            {lib.remoteStatus === 'ready' &&
              `${lib.entries.filter((e) => e.origin === 'remote').length.toLocaleString('en')} drivers from Boxdex (open data, CC0) · `}
            {lib.remoteStatus === 'error' && (
              <>
                Boxdex unavailable ({lib.remoteError}).{' '}
                <button type="button" className="link" onClick={() => void lib.loadRemote()}>
                  Retry
                </button>{' '}
                ·{' '}
              </>
            )}
            {`${bank.filter((d) => d.kind !== 'passive-radiator').length} curated or imported`}
            {format?.volume && ` · sizes for ${format.label.toLowerCase()} boxes`}
          </p>

          <ul className="results" aria-label="Drivers">
            {results.map((e) => {
              const d = driverOf(e);
              const est = d ? estimateSize(d, format, result.targets) : undefined;
              const waiting = !d && e.origin === 'remote' && preview.has(e.id);
              return (
                <li key={`${e.origin}:${e.id}`}>
                  <button
                    type="button"
                    className={
                      project.driver?.id === e.id ||
                      project.ways?.some((w) => w.driver?.id === e.id)
                        ? 'result selected'
                        : 'result'
                    }
                    onClick={() => void pick(e)}
                    disabled={busy !== undefined}
                  >
                    <span className="result-name">
                      <strong>{e.brand}</strong> {e.model}
                      <SizeLine estimate={est} format={format} waiting={waiting} />
                    </span>
                    {d?.kind === 'tweeter' && <span className="badge">tweeter</span>}
                    {e.impedance !== undefined && <span className="muted">{e.impedance} Ω</span>}
                    <span className={`badge badge-${e.origin}`}>{ORIGIN_LABELS[e.origin]}</span>
                    {busy === e.id && <span className="muted">loading…</span>}
                  </button>
                </li>
              );
            })}
            {!results.length && (
              <li className="muted">
                No match. Try fewer letters, another size, or import the data below.
              </li>
            )}
          </ul>

          <div className="picker-actions">
            <label className="button">
              Import .json / .csv
              <input
                type="file"
                accept=".json,.csv"
                multiple
                hidden
                onChange={(e) => void onFiles(e.target.files)}
              />
            </label>
            <button type="button" className="button" onClick={() => setManual((m) => !m)}>
              {manual ? 'Close manual entry' : 'Enter manually'}
            </button>
            <a
              className="link small"
              href="https://github.com/Amileni/boxwright/tree/main/data/examples"
            >
              File formats
            </a>
          </div>
          {message && <p className="notice">{message}</p>}
        </div>
      )}

      {manual && tab === 'search' && (
        <ManualEntry
          onSave={async (d) => {
            await lib.addLocal([d]);
            update((p) => {
              p.driver = d;
              delete p.load.kind;
            });
            setManual(false);
          }}
        />
      )}

      {state && (
        <section className="card driver-card">
          <header className="card-head">
            <h2>
              {state.driver.brand} {state.driver.model}
            </h2>
            <span className="muted small">{state.driver.kind}</span>
          </header>
          {state.missing.length > 0 && (
            <p className="notice notice-warn">
              Missing for the simulation: <strong>{state.missing.join(', ')}</strong>. Enter them
              from the datasheet below.
            </p>
          )}
          {state.issues
            .filter((i) => !i.message.includes('is an estimate'))
            .map((i, k) => (
              <p key={k} className={`notice notice-${i.level}`}>
                {i.message}
              </p>
            ))}
          {estimatedLabels(state.driver).length > 0 && (
            <p className="notice notice-info">
              Mounting dimensions ({estimatedLabels(state.driver).join(', ')}) are estimated from
              the driver size. Confirm them from the datasheet in the table below before cutting.
            </p>
          )}
          <ParamTable
            key={`ts-${state.driver.id}`}
            driver={state.driver}
            params={TS_ORDER}
            group="ts"
            required={state.missing}
            onSet={(param, valueSI) =>
              update((p) => {
                if (!p.driver) return;
                p.driver.sources.user ??= { type: 'user', label: 'Entered by the user' };
                p.driver.ts[param as TsParam] = {
                  value: valueSI,
                  unit: PARAM_UNITS[param as TsParam],
                  source: 'user',
                  status: 'user',
                };
              })
            }
          />
          <h3>Mounting</h3>
          <ParamTable
            key={`mech-${state.driver.id}`}
            driver={state.driver}
            params={['outerDiameter', 'cutoutDiameter', 'depth', 'nominalSize']}
            group="mechanical"
            required={[]}
            onSet={(param, valueSI) =>
              update((p) => {
                if (!p.driver) return;
                p.driver.sources.user ??= { type: 'user', label: 'Entered by the user' };
                (p.driver.mechanical as Record<string, Sourced>)[param] = {
                  value: valueSI,
                  unit: 'm',
                  source: 'user',
                  status: 'user',
                };
              })
            }
          />
          <h3>Sources</h3>
          <ul className="sources small">
            {Object.entries(state.driver.sources).map(([k, s]) => (
              <li key={k}>
                {s.url ? <a href={s.url}>{s.label}</a> : s.label}
                {s.retrievedAt && <span className="muted"> · {s.retrievedAt}</span>}
              </li>
            ))}
            <li className="muted">Licence of this record: {project.driver?.license}</li>
          </ul>
        </section>
      )}
      {(state?.sim || (project.ways ?? []).length > 0) && <WaysPanel result={result} />}
    </div>
  );
}

/** Mechanical values that are only estimates. */
function estimatedLabels(driver: Driver): string[] {
  return Object.entries(driver.mechanical)
    .filter(([, s]) => s?.status === 'estimated')
    .map(([k]) => DISPLAY[k]?.label ?? k);
}

function ParamTable({
  driver,
  params,
  group,
  required,
  onSet,
}: {
  driver: Driver;
  params: string[];
  group: 'ts' | 'mechanical';
  required: string[];
  onSet: (param: string, valueSI: number) => void;
}) {
  const values = driver[group] as Record<string, Sourced | undefined>;
  return (
    <table className="params">
      <tbody>
        {params.map((p) => {
          const s = values[p];
          const disp = DISPLAY[p] ?? { label: p, unit: null };
          const unit = disp.unit;
          const shown = s && unit ? fromSI(s.value, unit) : s?.value;
          const editable = !s || s.status === 'estimated' || s.status === 'user';
          return (
            <tr key={p} className={required.includes(p) ? 'required' : ''}>
              <th scope="row">{disp.label}</th>
              <td>
                {editable ? (
                  <input
                    type="number"
                    step="any"
                    aria-label={disp.label}
                    defaultValue={shown === undefined ? '' : Number(shown.toPrecision(4))}
                    placeholder={s ? '' : 'missing'}
                    onBlur={(e) => {
                      const n = Number(e.target.value);
                      if (e.target.value !== '' && Number.isFinite(n) && n > 0)
                        onSet(p, unit ? toSI(n, unit) : n);
                    }}
                  />
                ) : (
                  <span>{shown === undefined ? '—' : Number(shown.toPrecision(4))}</span>
                )}
              </td>
              <td className="muted">{unit ? UNITS[unit].symbol : ''}</td>
              <td>{s && <span className={`badge badge-${s.status}`}>{s.status}</span>}</td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}

const MANUAL_FIELDS: {
  key: string;
  label: string;
  unit: UnitId | null;
  group: 'ts' | 'electrical' | 'mechanical';
}[] = [
  { key: 'fs', label: 'Fs', unit: 'Hz', group: 'ts' },
  { key: 'qes', label: 'Qes', unit: null, group: 'ts' },
  { key: 'qms', label: 'Qms', unit: null, group: 'ts' },
  { key: 'qts', label: 'Qts', unit: null, group: 'ts' },
  { key: 'vas', label: 'Vas', unit: 'L', group: 'ts' },
  { key: 're', label: 'Re', unit: 'ohm', group: 'ts' },
  { key: 'le', label: 'Le', unit: 'mH', group: 'ts' },
  { key: 'sd', label: 'Sd', unit: 'cm2', group: 'ts' },
  { key: 'xmax', label: 'Xmax', unit: 'mm', group: 'ts' },
  { key: 'zNominal', label: 'Impedance', unit: 'ohm', group: 'electrical' },
  { key: 'powerRms', label: 'Power (RMS)', unit: 'W', group: 'electrical' },
  { key: 'outerDiameter', label: 'Outer Ø', unit: 'mm', group: 'mechanical' },
  { key: 'cutoutDiameter', label: 'Cutout Ø', unit: 'mm', group: 'mechanical' },
  { key: 'depth', label: 'Mounting depth', unit: 'mm', group: 'mechanical' },
];

function ManualEntry({ onSave }: { onSave: (d: Driver) => Promise<void> }) {
  const [brand, setBrand] = useState('');
  const [model, setModel] = useState('');
  const [values, setValues] = useState<Record<string, string>>({});
  const [url, setUrl] = useState('');

  const save = async () => {
    const today = new Date().toISOString().slice(0, 10);
    const d: Driver = {
      schemaVersion: 1,
      id: driverId(brand, model),
      brand,
      model,
      kind: 'woofer',
      license: 'LicenseRef-Local',
      sources: {
        user: {
          type: 'user',
          label: 'Entered from the datasheet',
          retrievedAt: today,
          ...(url ? { url } : {}),
        },
      },
      ts: {},
      electrical: {},
      mechanical: {},
    };
    for (const f of MANUAL_FIELDS) {
      const n = Number(values[f.key]);
      if (!values[f.key] || !Number.isFinite(n) || n <= 0) continue;
      const si = f.unit ? toSI(n, f.unit) : n;
      const unit = PARAM_UNITS[f.key as keyof typeof PARAM_UNITS];
      (d[f.group] as Record<string, Sourced>)[f.key] = {
        value: si,
        unit,
        source: 'user',
        status: 'user',
      };
    }
    await onSave(d);
  };

  return (
    <section className="card">
      <h2>Enter a driver</h2>
      <p className="muted small">
        Copy the values from the datasheet. Leave unknown values empty: they are never guessed.
      </p>
      <div className="field-grid">
        <div className="field">
          <label htmlFor="m-brand">Brand</label>
          <input id="m-brand" value={brand} onChange={(e) => setBrand(e.target.value)} />
        </div>
        <div className="field">
          <label htmlFor="m-model">Model</label>
          <input id="m-model" value={model} onChange={(e) => setModel(e.target.value)} />
        </div>
        {MANUAL_FIELDS.map((f) => (
          <div className="field" key={f.key}>
            <label htmlFor={`m-${f.key}`}>{f.label}</label>
            <div className="input-unit">
              <input
                id={`m-${f.key}`}
                type="number"
                step="any"
                value={values[f.key] ?? ''}
                onChange={(e) => setValues((v) => ({ ...v, [f.key]: e.target.value }))}
              />
              <span className="unit">{f.unit ? UNITS[f.unit].symbol : ''}</span>
            </div>
          </div>
        ))}
        <div className="field field-wide">
          <label htmlFor="m-url">Datasheet link (optional)</label>
          <input id="m-url" type="url" value={url} onChange={(e) => setUrl(e.target.value)} />
        </div>
      </div>
      <button
        type="button"
        className="button primary"
        disabled={!brand || !model}
        onClick={() => void save()}
      >
        Save and use
      </button>
    </section>
  );
}
