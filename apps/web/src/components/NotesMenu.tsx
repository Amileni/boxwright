import { useEffect, useRef, useState } from 'react';
import { STEPS, type Project, type ProjectResult } from '@boxwright/project';
import { useProjectNotes } from '../lib/notes.ts';
import { useApp } from '../lib/store.ts';

const LEVEL_ORDER = { error: 0, warning: 1, info: 2 } as const;

/** Notes of every step, in the header: errors in red, warnings in yellow. */
export function NotesMenu({ project, result }: { project: Project; result: ProjectResult }) {
  const notes = useProjectNotes(project, result);
  const setStep = useApp((s) => s.setStep);
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent | KeyboardEvent) => {
      if (
        e instanceof KeyboardEvent ? e.key === 'Escape' : !box.current?.contains(e.target as Node)
      )
        setOpen(false);
    };
    document.addEventListener('mousedown', close);
    document.addEventListener('keydown', close);
    return () => {
      document.removeEventListener('mousedown', close);
      document.removeEventListener('keydown', close);
    };
  }, [open]);

  const errors = notes.filter((n) => n.level === 'error').length;
  const warnings = notes.filter((n) => n.level === 'warning').length;
  const label = [
    errors && `${errors} error${errors > 1 ? 's' : ''}`,
    warnings && `${warnings} warning${warnings > 1 ? 's' : ''}`,
  ]
    .filter(Boolean)
    .join(', ');

  return (
    <div className="notes-menu" ref={box}>
      <button
        type="button"
        className="button notes-button"
        aria-expanded={open}
        aria-label={`Notes${label ? `: ${label}` : ''}`}
        onClick={() => setOpen((o) => !o)}
      >
        Notes
        {errors > 0 && <span className="bubble bubble-error">{errors}</span>}
        {warnings > 0 && <span className="bubble bubble-warning">{warnings}</span>}
        {!errors && !warnings && notes.length > 0 && (
          <span className="bubble bubble-info">{notes.length}</span>
        )}
      </button>
      {open && (
        <div className="menu notes-panel">
          {notes.length === 0 && <p className="small muted">Nothing to report.</p>}
          {STEPS.map((s) => {
            const mine = notes
              .filter((n) => n.step === s.id)
              .sort((a, b) => LEVEL_ORDER[a.level] - LEVEL_ORDER[b.level]);
            if (!mine.length) return null;
            return (
              <section key={s.id}>
                <button
                  type="button"
                  className="menu-title link"
                  onClick={() => {
                    setStep(s.id);
                    setOpen(false);
                  }}
                >
                  {s.title} →
                </button>
                <ul>
                  {mine.map((n, i) => (
                    <li key={i} className={`note note-${n.level}`}>
                      {n.message}
                    </li>
                  ))}
                </ul>
              </section>
            );
          })}
        </div>
      )}
    </div>
  );
}
