import { LOAD_LABELS, PORT_DIAMETERS, type Candidate, type LoadKind } from '@boxwright/engine';
import type { RadiatorFace } from '@boxwright/geometry';
import { useState } from 'react';
import { radiatorFromDriver, type ProjectResult } from '@boxwright/project';
import { PUBLISHED } from '../lib/library.ts';
import { FormatWarning } from '../components/FormatWarning.tsx';
import { Choice, NumberField, SelectField } from '../components/fields.tsx';
import { Output } from '../components/influence.tsx';
import { db, hz, litres, mm } from '../lib/format.ts';
import { useApp } from '../lib/store.ts';

export const FACE_OPTIONS: { value: RadiatorFace; label: string; detail: string }[] = [
  { value: 'rear', label: 'Rear', detail: 'Hidden, keep a gap to the wall' },
  { value: 'bottom', label: 'Bottom', detail: 'Hidden, needs feet' },
  { value: 'left', label: 'Left side', detail: 'Visible' },
  { value: 'right', label: 'Right side', detail: 'Visible' },
];

function summary(c: Candidate): string {
  const l = c.load;
  if (l.kind === 'vented') {
    const p = l.port;
    return `${p.count} × Ø${mm(p.diameter)} port, ${mm(p.length)} long`;
  }
  if (l.kind === 'passive-radiator') {
    const r = l.radiator;
    const d = c.design as { addedMass?: number; generic?: boolean; requiredXmax?: number };
    const base = `${r.count} × ${(r.sd * 1e4).toFixed(0)} cm² radiator, ${(r.mms * 1000).toFixed(0)} g moving mass`;
    if (d.generic) {
      return `${base} (computed${d.requiredXmax ? `, needs ${(d.requiredXmax * 1000).toFixed(1)} mm Xmax` : ''})`;
    }
    return `${base}, of which ${((d.addedMass ?? 0) * 1000).toFixed(0)} g added`;
  }
  return 'Closed box';
}

export function LoadingStep({ result }: { result: ProjectResult }) {
  const project = useApp((s) => s.project);
  const update = useApp((s) => s.update);
  const rec = result.recommendation;
  if (!rec || !result.selected) {
    return (
      <div className="step-body">
        <p className="notice">Choose a driver with complete data first (step 2).</p>
      </div>
    );
  }
  const chosen = project.load.kind;
  const sel = result.selected;
  const choose = (kind: LoadKind) =>
    update((p) => {
      p.load = { radiatorFace: p.load.radiatorFace, kind };
    });

  return (
    <div className="step-body">
      <FormatWarning result={result} />
      <Output id="recommendation" className="card recommendation">
        <h2>Recommendation</h2>
        <ul>
          {rec.explanation.map((line, i) => (
            <li key={i}>{line}</li>
          ))}
        </ul>
      </Output>

      <div className="candidates">
        {rec.candidates.map((c) => {
          const isChosen = chosen === c.kind;
          const shown = c.kind === sel.kind ? sel : c;
          return (
            <article
              key={c.kind}
              className={`card candidate candidate-${c.kind} ${isChosen ? 'chosen' : ''}`}
            >
              <header className="card-head">
                <h3>{LOAD_LABELS[c.kind]}</h3>
                {rec.best === c.kind && (
                  <span className="badge badge-recommended">Recommended</span>
                )}
              </header>
              <dl className="facts">
                <dt>Volume</dt>
                <dd>{litres(shown.load.vb)}</dd>
                <dt>F3 / F10</dt>
                <dd>
                  {hz(shown.f3)} / {hz(shown.f10)}
                </dd>
                {shown.response.fb !== undefined && (
                  <>
                    <dt>Tuning</dt>
                    <dd>{hz(shown.response.fb)}</dd>
                  </>
                )}
                <dt>Bass output</dt>
                <dd>{db(shown.bassOutput)}</dd>
              </dl>
              <p className="small">{summary(shown)}</p>
              {shown.notes.map((n, i) => (
                <p key={i} className={`notice notice-${n.level} small`}>
                  {n.message}
                </p>
              ))}
              <button
                type="button"
                className={isChosen ? 'button primary' : 'button'}
                aria-pressed={isChosen}
                onClick={() => choose(c.kind)}
              >
                {isChosen ? 'Selected' : 'Choose'}
              </button>
            </article>
          );
        })}
      </div>

      {chosen && (
        <section className="card">
          <h2>Adjust the {LOAD_LABELS[chosen].toLowerCase()} design</h2>
          <p className="muted small">Empty fields follow the automatic alignment.</p>
          <div className="field-grid">
            <NumberField
              label="Net volume"
              node="load"
              unit="L"
              value={project.load.vb}
              auto={sel.load.vb}
              onChange={(v) =>
                update((p) => (v === undefined ? delete p.load.vb : (p.load.vb = v)))
              }
            />
            {chosen !== 'sealed' && (
              <NumberField
                label="Tuning frequency"
                node="load"
                unit="Hz"
                value={project.load.fb}
                {...(sel.response.fb !== undefined ? { auto: sel.response.fb } : {})}
                onChange={(v) =>
                  update((p) => (v === undefined ? delete p.load.fb : (p.load.fb = v)))
                }
              />
            )}
            {chosen === 'vented' && sel.load.kind === 'vented' && (
              <>
                <SelectField
                  label="Port diameter"
                  node="load"
                  value={project.load.portDiameter ?? sel.load.port.diameter}
                  options={PORT_DIAMETERS.map((d) => ({
                    value: d,
                    label: `Ø ${Math.round(d * 1000)} mm`,
                  }))}
                  onChange={(v) => update((p) => void (p.load.portDiameter = v))}
                />
                <SelectField
                  label="Number of ports"
                  node="load"
                  value={project.load.portCount ?? sel.load.port.count}
                  options={[1, 2, 3, 4].map((n) => ({ value: n, label: String(n) }))}
                  onChange={(v) => update((p) => void (p.load.portCount = v))}
                />
              </>
            )}
            {chosen === 'passive-radiator' && (
              <SelectField
                label="Number of radiators"
                node="load"
                value={project.load.radiatorCount ?? 1}
                options={[1, 2].map((n) => ({ value: n, label: String(n) }))}
                onChange={(v) => update((p) => void (p.load.radiatorCount = v))}
              />
            )}
          </div>

          {chosen === 'passive-radiator' && (
            <>
              <Choice
                label="Radiator position"
                node="enclosure"
                value={project.load.radiatorFace}
                options={FACE_OPTIONS}
                onChange={(v) => update((p) => void (p.load.radiatorFace = v))}
              />
              <RadiatorPicker />
            </>
          )}

          <button
            type="button"
            className="button"
            onClick={() =>
              update((p) => void (p.load = { kind: chosen, radiatorFace: p.load.radiatorFace }))
            }
          >
            Reset to automatic
          </button>
        </section>
      )}
    </div>
  );
}

type RadiatorDraft = { sd?: number; mms?: number; cms?: number; qms?: number; xmax?: number };

function RealRadiatorForm() {
  const saved = useApp((s) => s.project.load.radiator);
  const update = useApp((s) => s.update);
  const [draft, setDraft] = useState<RadiatorDraft>(() => ({ qms: 6, ...saved }));

  const set = (key: keyof RadiatorDraft, v: number | undefined) => {
    const next: RadiatorDraft = { ...draft };
    if (v === undefined) delete next[key];
    else next[key] = v;
    setDraft(next);
    const { sd, mms, cms, qms, xmax } = next;
    update((p) => {
      // The real radiator is used once its essential values are filled in.
      if (sd && mms && cms && qms)
        p.load.radiator = { sd, mms, cms, qms, ...(xmax ? { xmax } : {}) };
      else delete p.load.radiator;
    });
  };

  return (
    <details className="real-radiator" open={!!saved}>
      <summary>Use a real radiator from its datasheet</summary>
      <p className="muted small">
        Without these values Boxwright computes an ideal radiator and tells you what to look for.
        With them, it gives the mass to add to reach the tuning.
      </p>
      <div className="field-grid">
        <NumberField
          label="Sd"
          node="load"
          unit="cm2"
          value={draft.sd}
          onChange={(v) => set('sd', v)}
        />
        <NumberField
          label="Mms (without added mass)"
          node="load"
          unit="g"
          value={draft.mms}
          onChange={(v) => set('mms', v)}
        />
        <NumberField
          label="Cms"
          node="load"
          unit="mm_per_N"
          value={draft.cms}
          onChange={(v) => set('cms', v)}
        />
        <NumberField
          label="Qms"
          node="load"
          unit="ratio"
          value={draft.qms}
          onChange={(v) => set('qms', v)}
        />
        <NumberField
          label="Xmax"
          node="load"
          unit="mm"
          value={draft.xmax}
          onChange={(v) => set('xmax', v)}
        />
      </div>
      {saved && (
        <p className="notice small">
          Using this radiator. Added mass is shown in the radiator card above.
        </p>
      )}
    </details>
  );
}

const BANK_RADIATORS = PUBLISHED.filter((d) => d.kind === 'passive-radiator');

/** Computed radiator, one from the bank, or custom datasheet values. */
function RadiatorPicker() {
  const radiator = useApp((s) => s.project.load.radiator);
  const update = useApp((s) => s.update);
  const [custom, setCustom] = useState(radiator !== undefined && radiator.id === undefined);
  const value = custom ? 'custom' : (radiator?.id ?? 'computed');
  return (
    <>
      <SelectField
        label="Radiator"
        node="load"
        value={value}
        options={[
          { value: 'computed', label: 'Computed (ideal, to look for)' },
          ...BANK_RADIATORS.map((d) => ({
            value: d.id,
            label: `${d.brand} ${d.model} (${((d.ts.sd?.value ?? 0) * 1e4).toFixed(0)} cm²)`,
          })),
          { value: 'custom', label: 'Other: enter its datasheet values' },
        ]}
        onChange={(v) => {
          setCustom(v === 'custom');
          if (v === 'custom') return;
          update((p) => {
            const d = BANK_RADIATORS.find((x) => x.id === v);
            const r = d ? radiatorFromDriver(d) : undefined;
            if (r) p.load.radiator = r;
            else delete p.load.radiator;
          });
        }}
      />
      {custom && <RealRadiatorForm />}
    </>
  );
}
