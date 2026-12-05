import { useRef, useState } from 'react';
import { parseProject } from '@boxwright/project';
import { useApp } from '../lib/store.ts';

/** Project name, save list, duplicate, export and import (.boxwright.json). */
export function ProjectMenu() {
  const project = useApp((s) => s.project);
  const projects = useApp((s) => s.projects);
  const { update, newProject, openProject, duplicate, deleteProject } = useApp.getState();
  const [open, setOpen] = useState(false);
  const [error, setError] = useState<string>();
  const fileInput = useRef<HTMLInputElement>(null);

  const exportFile = () => {
    const blob = new Blob([JSON.stringify(project, null, 2)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `${project.name.replace(/[^\w-]+/g, '_') || 'project'}.boxwright.json`;
    a.click();
    URL.revokeObjectURL(a.href);
  };

  const importFile = async (file: File | undefined) => {
    if (!file) return;
    try {
      const r = parseProject(JSON.parse(await file.text()));
      if (r.ok) {
        openProject(r.project);
        setOpen(false);
        setError(undefined);
      } else setError(`Invalid project: ${r.errors.slice(0, 2).join('; ')}`);
    } catch {
      setError('This file is not a Boxwright project.');
    }
  };

  return (
    <div className="project-menu">
      <input
        className="project-name"
        aria-label="Project name"
        value={project.name}
        onChange={(e) => update((p) => void (p.name = e.target.value))}
      />
      <button
        type="button"
        className="button"
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
      >
        Projects ▾
      </button>
      {open && (
        <div className="menu" role="menu">
          <button type="button" role="menuitem" onClick={() => (newProject(), setOpen(false))}>
            New project
          </button>
          <button type="button" role="menuitem" onClick={() => (duplicate(), setOpen(false))}>
            Duplicate
          </button>
          <button type="button" role="menuitem" onClick={exportFile}>
            Export file
          </button>
          <button type="button" role="menuitem" onClick={() => fileInput.current?.click()}>
            Import file…
          </button>
          <input
            ref={fileInput}
            type="file"
            accept=".json"
            hidden
            onChange={(e) => void importFile(e.target.files?.[0])}
          />
          {error && <p className="notice notice-warning small">{error}</p>}
          {projects.length > 0 && <p className="menu-title">Saved in this browser</p>}
          <ul className="menu-projects">
            {projects.map((p) => (
              <li key={p.id} className={p.id === project.id ? 'current' : ''}>
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => (openProject(p), setOpen(false))}
                >
                  {p.name || 'Untitled'}
                  <span className="muted small">
                    {' '}
                    · {new Date(p.updatedAt).toLocaleDateString('en')}
                  </span>
                </button>
                <button
                  type="button"
                  className="icon-button"
                  aria-label={`Delete ${p.name}`}
                  onClick={() => {
                    if (confirm(`Delete "${p.name}" from this browser?`)) void deleteProject(p.id);
                  }}
                >
                  ×
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
