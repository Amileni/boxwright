import { useState } from 'react';
import {
  customOutdated,
  resolveChange,
  type ChangeChoice,
  type Project,
  type ProjectResult,
} from '@boxwright/project';
import { material } from '../lib/materials.ts';
import { useApp } from '../lib/store.ts';

/**
 * What to do with a custom crossover when the project changes under it
 * (CUSTOM_CROSSOVER.md, section 8): a dialog for the discrete changes, the
 * same three choices on the editor when the sum drifts from its target.
 */

const density = (id: string) => material(id)?.density;

const CHOICES: { id: ChangeChoice; label: string; detail: string }[] = [
  {
    id: 'nothing',
    label: 'Change nothing',
    detail: 'The circuit stays as it is; the simulation follows the new project.',
  },
  {
    id: 'keep-edits',
    label: 'Keep my edits, recalculate the rest',
    detail: 'Optimise, with every part you changed by hand kept. Parts you added stay.',
  },
  {
    id: 'everything',
    label: 'Recalculate everything',
    detail: 'The network Boxwright calculates, after a "Before recalculation" snapshot.',
  },
];

/** Apply an answer to the project in the store. */
export function useResolveChange(project: Project, result: ProjectResult) {
  const update = useApp((s) => s.update);
  return (answer: ChangeChoice, dontAsk = false) => {
    const sys = result.system;
    if (!sys || !project.crossover?.custom) return;
    let next = resolveChange(project, sys, answer, { density });
    if (!next && answer === 'everything') {
      // The snapshots are all the user's: go ahead without one if they agree.
      if (
        !window.confirm(
          'The 5 snapshots are all yours: recalculate without saving the current circuit first?',
        )
      )
        return;
      next = resolveChange(project, sys, answer, { density, withoutSnapshot: true });
    }
    if (!next) return;
    const custom = next;
    update((p) => {
      if (!p.crossover) return;
      p.crossover = {
        ...p.crossover,
        custom: { ...custom, ...(dontAsk ? { askOnChange: false } : {}) },
      };
    });
  };
}

export function ChangeChoices({
  onChoose,
  busy,
}: {
  onChoose: (c: ChangeChoice) => void;
  busy?: boolean;
}) {
  return (
    <div className="change-choices">
      {CHOICES.map((c) => (
        <button
          key={c.id}
          type="button"
          className="button choice-card"
          disabled={busy}
          onClick={() => onChoose(c.id)}
        >
          <strong>{c.label}</strong>
          <span className="small muted">{c.detail}</span>
        </button>
      ))}
    </div>
  );
}

/** Asked once per discrete change, from any step. */
export function CustomChangeDialog({
  project,
  result,
}: {
  project: Project;
  result: ProjectResult;
}) {
  const [dontAsk, setDontAsk] = useState(false);
  const [busy, setBusy] = useState(false);
  const resolve = useResolveChange(project, result);
  const custom = project.crossover?.custom;
  const layout = result.system?.layout;
  if (
    !custom ||
    project.crossover?.mode !== 'passive' ||
    (layout !== 'passive' && layout !== 'dsp-passive') ||
    custom.askOnChange === false ||
    !customOutdated(project)
  ) {
    return null;
  }
  return (
    <div className="modal-backdrop">
      <div
        className="modal card"
        role="dialog"
        aria-modal="true"
        aria-labelledby="custom-change-title"
      >
        <h2 id="custom-change-title">Your custom crossover</h2>
        <p className="small">
          The drivers, the crossover points, the load or the target changed since the circuit was
          made. What should happen to it?
        </p>
        <ChangeChoices
          busy={busy}
          onChoose={(c) => {
            setBusy(true);
            // Let the dialog show its state before the computation.
            setTimeout(() => {
              resolve(c, dontAsk);
              setBusy(false);
            }, 20);
          }}
        />
        <label className="small">
          <input type="checkbox" checked={dontAsk} onChange={(e) => setDontAsk(e.target.checked)} />{' '}
          Don't ask again for this project (change nothing from now on)
        </label>
      </div>
    </div>
  );
}
