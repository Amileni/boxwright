import { Suspense, lazy, useMemo } from 'react';
import { STEPS, computeProject, type StepId } from '@boxwright/project';
import { ChartsPanel } from './components/ChartsPanel.tsx';
import { InfluenceHint } from './components/influence.tsx';
import { NotesMenu } from './components/NotesMenu.tsx';
import { CustomChangeDialog } from './components/CustomChanges.tsx';
import { ProjectMenu } from './components/ProjectMenu.tsx';
import { StepNav } from './components/StepNav.tsx';
import { ThemeToggle } from './components/ThemeToggle.tsx';
import { material } from './lib/materials.ts';
import { useApp } from './lib/store.ts';
import { useTheme } from './lib/theme.ts';
import { ContextStep } from './steps/ContextStep.tsx';
import { DriversStep } from './steps/DriversStep.tsx';
import { EnclosureStep } from './steps/EnclosureStep.tsx';
import { LoadingStep } from './steps/LoadingStep.tsx';
import { CuttingStep } from './steps/CuttingStep.tsx';
import { ExportStep } from './steps/ExportStep.tsx';
import { FiltersStep } from './steps/FiltersStep.tsx';
import { Output } from './components/influence.tsx';

// three.js is loaded only when the 3D view is shown.
const Viewer3D = lazy(() => import('./components/Viewer3D.tsx'));

// Set by the deploy workflow from the GitHub repository.
const REPO_URL: string = import.meta.env.VITE_REPO_URL ?? 'https://github.com/Amileni/boxwright';

const NEXT: Partial<Record<StepId, StepId>> = {
  context: 'drivers',
  drivers: 'loading',
  loading: 'enclosure',
  enclosure: 'filters',
  filters: 'cutting',
  cutting: 'export',
};

const WITH_3D: StepId[] = ['enclosure', 'cutting', 'export'];

export function App() {
  const project = useApp((s) => s.project);
  const step = useApp((s) => s.step);
  const setStep = useApp((s) => s.setStep);
  const theme = useTheme();
  const result = useMemo(() => computeProject(project, (id) => material(id)?.density), [project]);
  const active = STEPS.find((s) => s.id === step) ?? STEPS[0]!;

  let body;
  switch (active.id) {
    case 'context':
      body = <ContextStep result={result} />;
      break;
    case 'drivers':
      body = <DriversStep result={result} />;
      break;
    case 'loading':
      body = <LoadingStep result={result} />;
      break;
    case 'enclosure':
      body = <EnclosureStep result={result} />;
      break;
    case 'filters':
      body = <FiltersStep result={result} />;
      break;
    case 'cutting':
      body = <CuttingStep result={result} />;
      break;
    case 'export':
      body = <ExportStep result={result} />;
      break;
    default:
      body = (
        <div className="step-body">
          <p>{active.summary}</p>
          <p className="muted">Not available yet: planned for lot {active.lot}.</p>
        </div>
      );
  }

  const next = NEXT[active.id];
  return (
    <div className="app">
      <header className="app-header">
        <span className="brand">Boxwright</span>
        <ProjectMenu />
        <NotesMenu project={project} result={result} />
        <ThemeToggle choice={theme.choice} onChange={theme.setChoice} />
      </header>

      <StepNav active={active.id} project={project} result={result} onSelect={setStep} />
      <CustomChangeDialog project={project} result={result} />

      <main className="workspace">
        <section className="step-panel" aria-labelledby="step-heading">
          <h1 id="step-heading">{active.title}</h1>
          {body}
          {next && (
            <button type="button" className="button primary next" onClick={() => setStep(next)}>
              Next: {STEPS.find((s) => s.id === next)?.title} →
            </button>
          )}
        </section>
        <aside className="results-panel" aria-label="Results">
          <InfluenceHint />
          {WITH_3D.includes(active.id) && result.box && (
            <Output id="view-3d" className="viewer-frame">
              <Suspense
                fallback={<div className="viewer viewer-loading">Loading the 3D view…</div>}
              >
                <Viewer3D result={result} />
              </Suspense>
            </Output>
          )}
          <ChartsPanel
            result={result}
            theme={theme.resolved}
            compare={active.id === 'loading' || !project.load.kind}
          />
        </aside>
      </main>

      <footer className="app-footer">
        <span>Open source · code MIT · driver data CC-BY-4.0 · Boxdex data CC0</span>
        <a href={REPO_URL}>Source on GitHub</a>
      </footer>
    </div>
  );
}
