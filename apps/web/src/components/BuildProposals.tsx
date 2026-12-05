import { useMemo } from 'react';
import type { Driver } from '@boxwright/drivers';
import { LOAD_LABELS } from '@boxwright/engine';
import {
  formatOf,
  proposeBuilds,
  type BuildProposal,
  type ProjectResult,
} from '@boxwright/project';
import { hz, litres, mm } from '../lib/format.ts';
import { useApp } from '../lib/store.ts';

const cm = (m: number) => Math.round(m * 100);

/** Small response curve (20 Hz – 1 kHz) drawn as a polyline. */
function Thumbnail({ p }: { p: BuildProposal }) {
  const r = p.candidate.response;
  const pts: [number, number][] = [];
  const lo = Math.log(20);
  const hi = Math.log(1000);
  const top = Math.max(...r.spl) + 2;
  r.freq.forEach((f, i) => {
    if (f < 20 || f > 1000) return;
    const x = ((Math.log(f) - lo) / (hi - lo)) * 120;
    const y = Math.min(40, ((top - r.spl[i]!) / 30) * 40);
    pts.push([x, y]);
  });
  return (
    <svg className="thumb" viewBox="0 0 120 40" aria-hidden="true">
      <polyline points={pts.map((q) => q.join(',')).join(' ')} />
    </svg>
  );
}

function title(p: BuildProposal) {
  const base = `${p.driver.brand} ${p.driver.model}`;
  if (p.radiator) return `${base} + ${p.radiatorCount} × ${p.radiator.brand} ${p.radiator.model}`;
  return base;
}

const urlOf = (d: Driver) => Object.values(d.sources).find((s) => s.url)?.url;

/** "Suggested builds" tab (DESIGN.md, section 10.6). */
export function BuildProposals({ bank, result }: { bank: Driver[]; result: ProjectResult }) {
  const project = useApp((s) => s.project);
  const update = useApp((s) => s.update);
  const setStep = useApp((s) => s.setStep);
  const format = formatOf(project.context.format);
  const targets = result.targets;

  const proposals = useMemo(
    () => (format && format.id !== 'any' ? proposeBuilds(bank, format, targets) : undefined),
    [bank, format, targets],
  );

  if (!format || format.id === 'any' || !proposals) {
    return (
      <div className="notice">
        Choose a format in step 1 (portable, bookshelf…) to get complete builds that fit it.{' '}
        <button type="button" className="link" onClick={() => setStep('context')}>
          Go to Context
        </button>
      </div>
    );
  }

  const applied = (p: BuildProposal) =>
    project.driver?.id === p.driver.id &&
    project.load.kind === p.kind &&
    (project.load.radiator?.id ?? '') === (p.radiator?.id ?? '') &&
    (project.load.radiatorCount ?? 1) === (p.radiatorCount ?? 1);

  return (
    <div className="proposals">
      <p className="lead">
        {format.label} builds from the curated bank, ranked for{' '}
        {targets.priority === 'output'
          ? 'loudness'
          : targets.priority === 'compact'
            ? 'compactness'
            : 'deep bass'}
        . Choosing one fills in the driver and the loading; everything stays adjustable.
      </p>
      {proposals.diagnosis.map((d, i) => (
        <p key={i} className="notice notice-warning small">
          {d}
        </p>
      ))}
      <div className="proposal-grid">
        {proposals.proposals.map((p) => {
          const c = p.candidate;
          const isApplied = applied(p);
          const r = urlOf(p.driver);
          const pr = p.radiator ? urlOf(p.radiator) : undefined;
          return (
            <article
              key={p.key}
              className={`card proposal candidate-${p.kind} ${isApplied ? 'chosen' : ''}`}
            >
              <header>
                <h3>{title(p)}</h3>
                <span className="badge">{LOAD_LABELS[p.kind]}</span>
              </header>
              <Thumbnail p={p} />
              <dl className="facts">
                <dt>Box</dt>
                <dd>
                  {litres(c.load.vb)} · {cm(p.box.external.width)} × {cm(p.box.external.height)} ×{' '}
                  {cm(p.box.external.depth)} cm
                </dd>
                <dt>Bass</dt>
                <dd>
                  F3 {hz(c.f3)} · up to {c.bassOutput.toFixed(0)} dB
                </dd>
                {c.load.kind === 'vented' && (
                  <>
                    <dt>Port</dt>
                    <dd>
                      {c.load.port.count} × Ø {mm(c.load.port.diameter)}, {mm(c.load.port.length)}
                    </dd>
                  </>
                )}
                {p.box.feetHeight !== undefined && (
                  <>
                    <dt>Feet</dt>
                    <dd>{mm(p.box.feetHeight)}</dd>
                  </>
                )}
              </dl>
              <p className="small">{p.reason}</p>
              <p className="small">
                {r && <a href={r}>Driver datasheet</a>}
                {pr && (
                  <>
                    {' · '}
                    <a href={pr}>Radiator datasheet</a>
                  </>
                )}
              </p>
              <button
                type="button"
                className={isApplied ? 'button primary' : 'button'}
                aria-pressed={isApplied}
                onClick={() =>
                  update((proj) => {
                    proj.driver = p.driver;
                    proj.load = structuredClone(p.load);
                  })
                }
              >
                {isApplied ? 'Selected' : 'Use this build'}
              </button>
            </article>
          );
        })}
      </div>
      <p className="muted small">
        {proposals.considered} drivers of the right size compared. Radiators are paired so they move
        about twice the driver&apos;s air volume.
      </p>
    </div>
  );
}
