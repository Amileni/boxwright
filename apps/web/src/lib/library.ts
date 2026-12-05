import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  BOXDEX_COMMIT,
  fetchBoxdexDriver,
  fetchBoxdexIndex,
  parseDriver,
  search,
  type Driver,
  type DriverOrigin,
  type RemoteEntry,
} from '@boxwright/drivers';
import { storage } from './db.ts';

/** One line in the driver picker, whatever the layer it comes from. */
export interface LibraryEntry {
  id: string;
  brand: string;
  model: string;
  origin: DriverOrigin;
  impedance?: number;
  /** Full data when already available (published and local). */
  driver?: Driver;
  remote?: RemoteEntry;
}

const publishedFiles = import.meta.glob<unknown>('../../../../data/drivers/**/*.json', {
  eager: true,
  import: 'default',
});

/** Curated drivers shipped with the site (data/drivers). */
export const PUBLISHED: Driver[] = Object.entries(publishedFiles).flatMap(([path, json]) => {
  const r = parseDriver(json);
  if (r.ok) return [r.driver];
  console.warn(`Invalid published driver ${path}`, r.errors);
  return [];
});

const toEntry = (driver: Driver, origin: DriverOrigin): LibraryEntry => {
  const e: LibraryEntry = {
    id: driver.id,
    brand: driver.brand,
    model: driver.model,
    origin,
    driver,
  };
  if (driver.electrical.zNominal) e.impedance = driver.electrical.zNominal.value;
  return e;
};

const INDEX_KEY = `boxdex-index-${BOXDEX_COMMIT}`;
const driverKey = (id: string) => `driver-${BOXDEX_COMMIT}-${id}`;

export type RemoteStatus = 'idle' | 'loading' | 'ready' | 'error';

export function useLibrary() {
  const [local, setLocal] = useState<Driver[]>([]);
  const [remote, setRemote] = useState<RemoteEntry[]>([]);
  const [remoteStatus, setRemoteStatus] = useState<RemoteStatus>('idle');
  const [remoteError, setRemoteError] = useState<string>();

  useEffect(() => {
    void storage.listDrivers().then(setLocal);
  }, []);

  const loadRemote = useCallback(async () => {
    setRemoteStatus('loading');
    setRemoteError(undefined);
    try {
      let index = await storage.getCache<RemoteEntry[]>(INDEX_KEY);
      if (!index) {
        index = await fetchBoxdexIndex();
        await storage.setCache(INDEX_KEY, index);
      }
      setRemote(index);
      setRemoteStatus('ready');
    } catch (e) {
      setRemoteError(e instanceof Error ? e.message : String(e));
      setRemoteStatus('error');
    }
  }, []);

  const entries = useMemo<LibraryEntry[]>(
    () => [
      ...PUBLISHED.map((d) => toEntry(d, 'published')),
      ...local.map((d) => toEntry(d, 'local')),
      ...remote.map((r) => {
        const e: LibraryEntry = {
          id: r.id,
          brand: r.brand,
          model: r.model,
          origin: 'remote',
          remote: r,
        };
        if (r.impedance !== undefined) e.impedance = r.impedance;
        return e;
      }),
    ],
    [local, remote],
  );

  const resolve = useCallback(async (entry: LibraryEntry): Promise<Driver> => {
    if (entry.driver) return entry.driver;
    if (!entry.remote) throw new Error('Unknown driver');
    const cached = await storage.getCache<Driver>(driverKey(entry.id));
    if (cached) return cached;
    const d = await fetchBoxdexDriver(entry.remote);
    await storage.setCache(driverKey(entry.id), d);
    return d;
  }, []);

  const addLocal = useCallback(async (drivers: Driver[]) => {
    for (const d of drivers) await storage.saveDriver(d);
    setLocal(await storage.listDrivers());
  }, []);

  const removeLocal = useCallback(async (id: string) => {
    await storage.deleteDriver(id);
    setLocal(await storage.listDrivers());
  }, []);

  return { entries, remoteStatus, remoteError, loadRemote, resolve, addLocal, removeLocal };
}

export function filterEntries(
  entries: LibraryEntry[],
  query: string,
  origin: DriverOrigin | 'all',
  limit = 60,
): LibraryEntry[] {
  const pool = origin === 'all' ? entries : entries.filter((e) => e.origin === origin);
  return search(pool, query, limit);
}
