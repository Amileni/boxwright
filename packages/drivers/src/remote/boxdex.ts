import { fromBoxdex, type BoxdexCone } from '../importers/boxdex.ts';
import type { Driver } from '../types.ts';

/**
 * Remote layer (DESIGN.md, section 11.3, option A): the browser lists Boxdex
 * driver files and fetches one when it is picked. Nothing is republished.
 * Pinned to a commit so the index is stable and cacheable.
 */
export const BOXDEX_REPO = 'blamas/boxdex';
export const BOXDEX_COMMIT = '72e7ccfde0c869bb2ddb2676806dc10db1a8f838';

export interface RemoteEntry {
  /** Boxwright driver id, e.g. "boxdex/audax-180040a-16". */
  id: string;
  path: string;
  brand: string;
  /** Model guessed from the file name until the file is fetched. */
  model: string;
  impedance?: number;
}

type FetchLike = (
  url: string,
) => Promise<{ ok: boolean; status: number; json(): Promise<unknown> }>;

const CONE_PATH = /^data\/drivers\/cone\/([^/]+)\/([^/]+)\.json$/;

/** Brand folder slug → display name ("rockford_fosgate" → "Rockford Fosgate"). */
export function brandFromSlug(s: string): string {
  return s
    .split('_')
    .map((w) => (/^\d/.test(w) ? w.toUpperCase() : w.charAt(0).toUpperCase() + w.slice(1)))
    .join(' ');
}

/** Build index entries from repository paths. */
export function entriesFromPaths(paths: string[]): RemoteEntry[] {
  const out: RemoteEntry[] = [];
  for (const path of paths) {
    const m = CONE_PATH.exec(path);
    if (!m) continue;
    const brandSlug = m[1]!;
    const fileId = m[2]!;
    let rest = fileId.startsWith(`${brandSlug}-`) ? fileId.slice(brandSlug.length + 1) : fileId;
    let impedance: number | undefined;
    const imp = /-(\d{1,2})$/.exec(rest);
    if (imp) {
      impedance = Number(imp[1]);
      rest = rest.slice(0, imp.index);
    }
    out.push({
      id: `boxdex/${fileId}`,
      path,
      brand: brandFromSlug(brandSlug),
      model: rest.toUpperCase().replace(/_/g, ' '),
      ...(impedance !== undefined ? { impedance } : {}),
    });
  }
  return out;
}

/** List all cone drivers at the pinned commit (one GitHub API call). */
export async function fetchBoxdexIndex(fetchFn: FetchLike = fetch): Promise<RemoteEntry[]> {
  const url = `https://api.github.com/repos/${BOXDEX_REPO}/git/trees/${BOXDEX_COMMIT}?recursive=1`;
  const res = await fetchFn(url);
  if (!res.ok) throw new Error(`Boxdex index request failed (HTTP ${res.status}).`);
  const body = (await res.json()) as { tree?: { path: string }[]; truncated?: boolean };
  if (!body.tree) throw new Error('Unexpected Boxdex index format.');
  return entriesFromPaths(body.tree.map((t) => t.path));
}

/** Fetch and convert one driver file. */
export async function fetchBoxdexDriver(
  entry: Pick<RemoteEntry, 'path'>,
  fetchFn: FetchLike = fetch,
): Promise<Driver> {
  const url = `https://raw.githubusercontent.com/${BOXDEX_REPO}/${BOXDEX_COMMIT}/${entry.path}`;
  const res = await fetchFn(url);
  if (!res.ok) throw new Error(`Boxdex driver request failed (HTTP ${res.status}).`);
  const json = (await res.json()) as BoxdexCone;
  return fromBoxdex(json, {
    path: entry.path,
    commit: BOXDEX_COMMIT,
    retrievedAt: new Date().toISOString().slice(0, 10),
  });
}
