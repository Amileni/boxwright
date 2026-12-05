import {
  STEPS,
  stepComplete,
  type Project,
  type ProjectResult,
  type StepId,
} from '@boxwright/project';

const CURRENT_LOT = 2;

interface Props {
  active: StepId;
  project: Project;
  result: ProjectResult;
  onSelect: (id: StepId) => void;
}

/**
 * Step list. The number turns into a filled badge (inverted colours) when the
 * step is complete; later lots are shown but marked as planned.
 */
export function StepNav({ active, project, result, onSelect }: Props) {
  return (
    <nav className="steps" aria-label="Design steps">
      <ol>
        {STEPS.map((step, i) => {
          const done = stepComplete(step.id, project, result);
          const planned = step.lot > CURRENT_LOT;
          const cls = [
            'step',
            step.id === active && 'active',
            done && 'complete',
            planned && 'planned',
          ]
            .filter(Boolean)
            .join(' ');
          return (
            <li key={step.id}>
              <button
                type="button"
                className={cls}
                aria-current={step.id === active ? 'step' : undefined}
                onClick={() => onSelect(step.id)}
              >
                <span className="step-index" aria-hidden="true">
                  {i + 1}
                </span>
                <span className="step-title">{step.title}</span>
                <span className="visually-hidden">
                  {done ? ' (complete)' : planned ? ` (planned, lot ${step.lot})` : ''}
                </span>
                {planned && <span className="step-lot">lot {step.lot}</span>}
              </button>
            </li>
          );
        })}
      </ol>
    </nav>
  );
}
