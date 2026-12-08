import { useMemo, useState } from 'react';
import { parseCurve, type Driver } from '@boxwright/drivers';
import {
  GRADE_LABELS,
  WAY_LABELS,
  estimateSize,
  formatOf,
  isMidrange,
  midChamber,
  pairScore,
  suggestPartners,
  type PairScore,
  type Partner,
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
import { hz, litres } from '../lib/format.ts';

type WayCount = '1' | '2' | '3';

/** Score of a pair, with what decided it. */
function PairInfo({ title, score }: { title: string; score: PairScore }) {
  return (
    <details className="pair">
      <summary>
        <span className={`badge grade-${score.grade}`}>
          {GRADE_LABELS[score.grade]} · {score.score}/100
        </span>{' '}
        <span className="small">
          {title}: cross near {hz(score.freq)}
        </span>
      </summary>
      <ul className="small">
        {score.checks.map((c, i) => (
          <li key={i} className={c.ok ? '' : 'check-warn'}>
            {c.ok ? '✓' : '!'} {c.text}
          </li>
        ))}
      </ul>
    </details>
  );
}

function Suggestions({
  title,
  partners,
  onUse,
}: {
  title: string;
  partners: Partner[];
  onUse: (d: Driver) => void;
}) {
  if (!partners.length) return null;
  return (
    <div className="suggestions">
      <p className="small muted">{title}:</p>
      <ul>
        {partners.map((x) => (
          <li key={x.driver.id}>
            <button type="button" className="suggestion" onClick={() => onUse(x.driver)}>
              <span>
                <strong>{x.driver.brand}</strong> {x.driver.model}
              </span>
              <span className={`badge grade-${x.score.grade}`}>{x.score.score}</span>
              <span className="small muted">
                {x.pairs.map((p) => `~${hz(p.freq)}`).join(' / ')}
              </span>
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}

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
  const mids = bank.filter(isMidrange);
  const chosen = {
    ...(project.driver ? { main: project.driver } : {}),
    ...Object.fromEntries(ways.flatMap((w) => (w.driver ? [[w.role, w.driver]] : []))),
  } as { main?: Driver; mid?: Driver; tweeter?: Driver };
  const format = formatOf(project.context.format);
  const fitsFormat = format !== undefined && format.id !== 'any';
  const accept = (d: Driver) =>
    !fitsFormat || estimateSize(d, format, result.targets).fit === 'fits';
  const setWay = (role: WayRole, d: Driver | undefined) =>
    update((p) => {
      const way = p.ways?.find((x) => x.role === role);
      if (way && d) way.driver = d;
      // New pair: let the crossover points follow it.
      if (p.crossover) p.crossover.points = [];
    });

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
        const below = w.role === 'tweeter' ? (chosen.mid ?? chosen.main) : chosen.main;
        const pair = w.driver && below ? pairScore(below, w.driver, w.role) : undefined;
        const upper =
          w.role === 'mid' && w.driver && chosen.tweeter
            ? pairScore(w.driver, chosen.tweeter, 'tweeter')
            : undefined;
        const others = suggestPartners(w.role, chosen, bank, 4).filter(
          (x) => x.driver.id !== w.driver?.id,
        );
        return (
          <div key={w.role} className="way-pick">
            <SelectField
              label={WAY_LABELS[w.role]}
              node="driver"
              value={w.driver?.id}
              placeholder={`Choose a ${WAY_LABELS[w.role].toLowerCase()}…`}
              options={list.map((d) => ({ value: d.id, label: `${d.brand} ${d.model}` }))}
              onChange={(id) =>
                setWay(
                  w.role,
                  list.find((x) => x.id === id),
                )
              }
            />
            {pair && (
              <PairInfo
                title={`With the ${w.role === 'tweeter' && chosen.mid ? 'midrange' : 'woofer'}`}
                score={pair}
              />
            )}
            {upper && <PairInfo title="With the tweeter" score={upper} />}
            {w.role === 'mid' && w.driver && <MidChamber result={result} />}
            {w.role === 'tweeter' && w.driver?.back === 'open' && (
              <p className="notice notice-warn small">
                This tweeter has an open back: it needs its own small sealed chamber (see its
                datasheet).
              </p>
            )}
            {others.length > 0 && (
              <Suggestions
                title={
                  w.driver
                    ? `Other ${w.role === 'tweeter' ? 'tweeters' : 'midranges'} that suit`
                    : `${w.role === 'tweeter' ? 'Tweeters' : 'Midranges'} that suit`
                }
                partners={others}
                onUse={(d) => setWay(w.role, d)}
              />
            )}
          </div>
        );
      })}
      {ways.length > 0 && (chosen.mid ?? chosen.tweeter) && (
        <Suggestions
          title={`Woofers that suit your ${chosen.mid ? 'midrange' : 'tweeter'}${fitsFormat ? ` (${format!.label.toLowerCase()} size)` : ''}`}
          partners={suggestPartners('main', chosen, bank, 4, accept).filter(
            (x) => x.driver.id !== project.driver?.id,
          )}
          onUse={(d) =>
            update((p) => {
              p.driver = d;
              delete p.load.kind;
            })
          }
        />
      )}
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
          <SelectField<'half-space' | 'in-box'>
            label="FRD measured"
            node="driver"
            value={meas.frdBaffle ?? 'half-space'}
            options={[
              { value: 'half-space', label: 'On a large baffle (manufacturer)' },
              { value: 'in-box', label: 'In this box (baffle step included)' },
            ]}
            onChange={(v) =>
              onChange((m) => (v === 'half-space' ? delete m.frdBaffle : (m.frdBaffle = v)))
            }
          />
        )}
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

/** Closed chamber of the midrange: style, volume, what it looks like (DESIGN.md, 10.12). */
function MidChamber({ result }: { result: ProjectResult }) {
  const project = useApp((s) => s.project);
  const update = useApp((s) => s.update);
  const way = project.ways?.find((w) => w.role === 'mid');
  if (!way?.driver) return null;
  if (way.driver.back === 'closed') {
    return (
      <p className="small muted">
        Closed back: this midrange carries its own chamber, nothing to build behind it.
      </p>
    );
  }
  const ch = result.chamber;
  const set = (change: (w: NonNullable<typeof way>) => void) =>
    update((p) => {
      const w = p.ways?.find((x) => x.role === 'mid');
      if (w) change(w);
    });
  return (
    <div className="chamber">
      <Choice<'partition' | 'tube'>
        label="Midrange chamber"
        node="geometry"
        value={way.chamberStyle ?? 'partition'}
        options={[
          {
            value: 'partition',
            label: 'Partition',
            detail: 'A shelf under the midrange (and a back wall): panels in the cut list',
          },
          {
            value: 'tube',
            label: 'Pipe',
            detail: 'A PVC drain pipe glued behind the midrange, closed by a cap',
          },
        ]}
        onChange={(v) => set((w) => void (w.chamberStyle = v))}
      />
      <NumberField
        label="Chamber volume"
        node="geometry"
        unit="L"
        value={way.chamber}
        auto={midChamber(way)}
        hint="Air around the midrange; the default gives Qtc 0.707."
        onChange={(v) => set((w) => (v === undefined ? delete w.chamber : (w.chamber = v)))}
      />
      {ch && (
        <p className={ch.fits ? 'small' : 'notice notice-warn small'}>
          {ch.style === 'partition'
            ? `Shelf ${Math.round((ch.shelfY ?? 0) * 1000)} mm under the top, chamber ${Math.round((ch.depth ?? 0) * 1000)} mm deep${ch.backWall ? ' closed by a back wall' : ' (full depth)'}: ${litres(ch.volume)} of air.`
            : ch.tube
              ? `Pipe Ø ${Math.round(ch.tube.outer * 1000)} mm (inside ${Math.round(ch.tube.inner * 1000)} mm), ${Math.round(ch.tube.length * 1000)} mm long, plus its cap: ${litres(ch.volume)} of air.`
              : ''}{' '}
          {!ch.fits && ch.reason} First standing wave {Math.round(ch.resonance)} Hz: damp it with
          wool. Glue and seal every joint, and the cable hole.
        </p>
      )}
    </div>
  );
}
