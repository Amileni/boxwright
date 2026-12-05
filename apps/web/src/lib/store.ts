import { create } from 'zustand';
import { newProject, type GraphNode, type Project, type StepId } from '@boxwright/project';
import { lastProjectId, rememberProject, storage } from './db.ts';

const newId = () =>
  typeof crypto !== 'undefined' && 'randomUUID' in crypto
    ? crypto.randomUUID()
    : `p-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;

interface AppState {
  project: Project;
  projects: Project[];
  step: StepId;
  /** Graph node of the field under the pointer, to highlight what it affects. */
  hover: GraphNode | undefined;
  setStep: (s: StepId) => void;
  setHover: (n: GraphNode | undefined) => void;
  /** Apply a change to a copy of the project. */
  update: (change: (draft: Project) => void) => void;
  newProject: () => void;
  openProject: (p: Project) => void;
  duplicate: () => void;
  deleteProject: (id: string) => Promise<void>;
  refreshProjects: () => Promise<void>;
}

export const useApp = create<AppState>((set, get) => ({
  project: newProject(newId()),
  projects: [],
  step: 'context',
  setStep: (step) => set({ step }),
  hover: undefined,
  setHover: (hover) => set({ hover }),
  update: (change) => {
    const draft = structuredClone(get().project);
    change(draft);
    draft.updatedAt = new Date().toISOString();
    set({ project: draft });
  },
  newProject: () => set({ project: newProject(newId()), step: 'context' }),
  openProject: (p) => set({ project: p, step: 'context' }),
  duplicate: () => {
    const p = structuredClone(get().project);
    const now = new Date().toISOString();
    set({
      project: { ...p, id: newId(), name: `${p.name} (copy)`, createdAt: now, updatedAt: now },
    });
  },
  deleteProject: async (id) => {
    await storage.deleteProject(id);
    if (get().project.id === id) set({ project: newProject(newId()), step: 'context' });
    await get().refreshProjects();
  },
  refreshProjects: async () => {
    const list = await storage.listProjects();
    list.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
    set({ projects: list });
  },
}));

/** Load the last project and save every change (debounced). Call once at start-up. */
export async function startPersistence(): Promise<() => void> {
  const id = lastProjectId();
  if (id) {
    const p = await storage.getProject(id);
    if (p) useApp.getState().openProject(p);
  }
  await useApp.getState().refreshProjects();

  let timer: ReturnType<typeof setTimeout> | undefined;
  const unsubscribe = useApp.subscribe((state, prev) => {
    if (state.project === prev.project) return;
    rememberProject(state.project.id);
    clearTimeout(timer);
    timer = setTimeout(() => {
      void storage.saveProject(state.project).then(() => useApp.getState().refreshProjects());
    }, 400);
  });
  return () => {
    clearTimeout(timer);
    unsubscribe();
  };
}
