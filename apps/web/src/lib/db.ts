import { openDB, type DBSchema, type IDBPDatabase } from 'idb';
import type { Driver } from '@boxwright/drivers';
import type { Project } from '@boxwright/project';

/**
 * Browser storage (IndexedDB): projects, the user's own drivers, and the cache
 * of remote data. Everything stays on this device.
 */
interface BoxwrightDB extends DBSchema {
  projects: { key: string; value: Project };
  drivers: { key: string; value: Driver };
  cache: { key: string; value: unknown };
}

let dbPromise: Promise<IDBPDatabase<BoxwrightDB>> | undefined;

function db(): Promise<IDBPDatabase<BoxwrightDB>> | undefined {
  if (typeof indexedDB === 'undefined') return undefined;
  dbPromise ??= openDB<BoxwrightDB>('boxwright', 1, {
    upgrade(d) {
      d.createObjectStore('projects', { keyPath: 'id' });
      d.createObjectStore('drivers', { keyPath: 'id' });
      d.createObjectStore('cache');
    },
  });
  return dbPromise;
}

async function safe<T>(fn: (d: IDBPDatabase<BoxwrightDB>) => Promise<T>, fallback: T): Promise<T> {
  const p = db();
  if (!p) return fallback;
  try {
    return await fn(await p);
  } catch (e) {
    console.warn('Storage error', e);
    return fallback;
  }
}

export const storage = {
  listProjects: () => safe((d) => d.getAll('projects'), [] as Project[]),
  getProject: (id: string) => safe((d) => d.get('projects', id), undefined),
  saveProject: (p: Project) => safe((d) => d.put('projects', p).then(() => true), false),
  deleteProject: (id: string) => safe((d) => d.delete('projects', id).then(() => true), false),

  listDrivers: () => safe((d) => d.getAll('drivers'), [] as Driver[]),
  saveDriver: (dr: Driver) => safe((d) => d.put('drivers', dr).then(() => true), false),
  deleteDriver: (id: string) => safe((d) => d.delete('drivers', id).then(() => true), false),

  getCache: <T>(key: string) =>
    safe((d) => d.get('cache', key) as Promise<T | undefined>, undefined),
  setCache: (key: string, value: unknown) =>
    safe((d) => d.put('cache', value, key).then(() => true), false),
};

const LAST_PROJECT = 'boxwright.lastProject';
export function lastProjectId(): string | undefined {
  try {
    return localStorage.getItem(LAST_PROJECT) ?? undefined;
  } catch {
    return undefined;
  }
}
export function rememberProject(id: string): void {
  try {
    localStorage.setItem(LAST_PROJECT, id);
  } catch {
    // ignore
  }
}
