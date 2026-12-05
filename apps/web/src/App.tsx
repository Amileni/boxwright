import { useState } from 'react';
import { STEPS } from './steps.ts';

// Set by the deploy workflow from the GitHub repository; falls back to GitHub's home page.
const REPO_URL: string = import.meta.env.VITE_REPO_URL ?? 'https://github.com/';

export function App() {
  const [activeId, setActiveId] = useState(STEPS[0]?.id ?? '');
  const active = STEPS.find((s) => s.id === activeId) ?? STEPS[0];

  return (
    <div className="app">
      <header className="app-header">
        <span className="brand">Boxwright</span>
        <span className="tagline">Loudspeaker enclosure designer</span>
        <span className="badge">Preview · lot 0</span>
      </header>

      <nav className="steps" aria-label="Design steps">
        <ol>
          {STEPS.map((step, i) => (
            <li key={step.id}>
              <button
                type="button"
                className={step.id === active?.id ? 'step active' : 'step'}
                aria-current={step.id === active?.id ? 'step' : undefined}
                onClick={() => setActiveId(step.id)}
              >
                <span className="step-index">{i + 1}</span>
                <span className="step-title">{step.title}</span>
              </button>
            </li>
          ))}
        </ol>
      </nav>

      <main className="workspace">
        {active && (
          <section aria-labelledby="step-heading">
            <h1 id="step-heading">{active.title}</h1>
            <p>{active.summary}</p>
            <p className="muted">Not available yet: planned for lot {active.lot}.</p>
          </section>
        )}
      </main>

      <footer className="app-footer">
        <span>Open source · code MIT · driver data CC-BY-4.0</span>
        <a href={REPO_URL}>Source on GitHub</a>
      </footer>
    </div>
  );
}
