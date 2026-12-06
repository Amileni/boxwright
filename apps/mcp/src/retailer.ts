import { mkdirSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { inflateRawSync } from 'node:zlib';
import type { Driver } from '@boxwright/drivers';

/**
 * Soundimports connector (DESIGN.md, network connectors): reads a product page
 * on demand, never in bulk. It follows the shop's robots.txt (rules and
 * crawl delay), identifies itself, and caches what it reads. Prices and stock
 * are a snapshot; specifications are the retailer's copy and are compared
 * with the bank, not written into it.
 */

const SITE = 'https://www.soundimports.eu';
const DOCS = 'https://docs.soundimports.eu';
const USER_AGENT = 'Boxwright/0.1 (+https://github.com/Amileni/boxwright)';
const PAGE_TTL = 60 * 60 * 1000;
const SITEMAP_TTL = 24 * 60 * 60 * 1000;

/* ---------- polite fetching ---------- */

interface Robots {
  disallow: string[];
  allow: string[];
  delay: number;
}
let robots: Robots | undefined;
let lastRequest = 0;
const cache = new Map<string, { at: number; body: Buffer }>();

/** The `User-agent: *` group of a robots.txt. */
export function parseRobots(text: string): Robots {
  const out: Robots = { disallow: [], allow: [], delay: 1 };
  let mine = false;
  let lastWasAgent = false;
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.replace(/#.*/, '').trim();
    const m = /^([A-Za-z-]+)\s*:\s*(.*)$/.exec(line);
    if (!m) continue;
    const key = m[1]!.toLowerCase();
    const value = m[2]!.trim();
    if (key === 'user-agent') {
      mine = lastWasAgent ? mine || value === '*' : value === '*';
      lastWasAgent = true;
      continue;
    }
    lastWasAgent = false;
    if (!mine) continue;
    if (key === 'disallow' && value) out.disallow.push(value);
    else if (key === 'allow' && value) out.allow.push(value);
    else if (key === 'crawl-delay' && Number.isFinite(+value)) out.delay = +value;
  }
  return out;
}

/** A robots.txt rule as a regex: `*` any run of characters, a final `$` the end. */
const ruleRegex = (rule: string) => {
  const end = rule.endsWith('$');
  const body = (end ? rule.slice(0, -1) : rule)
    .split('*')
    .map((s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
    .join('.*');
  return new RegExp(`^${body}${end ? '$' : ''}`);
};

/** Whether robots.txt lets us read this path (longest matching rule wins). */
export function allowed(r: Robots, pathAndQuery: string): boolean {
  let best = { len: -1, allow: true };
  for (const [rules, allow] of [
    [r.disallow, false],
    [r.allow, true],
  ] as const) {
    for (const rule of rules) {
      if (ruleRegex(rule).test(pathAndQuery) && rule.length > best.len)
        best = { len: rule.length, allow };
    }
  }
  return best.allow;
}

async function politeFetch(url: string, ttl = PAGE_TTL): Promise<Buffer> {
  const hit = cache.get(url);
  if (hit && Date.now() - hit.at < ttl) return hit.body;
  const u = new URL(url);
  if (u.origin === SITE) {
    robots ??= parseRobots((await rawFetch(`${SITE}/robots.txt`)).toString('utf8'));
    if (!allowed(robots, u.pathname + u.search))
      throw new Error(`robots.txt of soundimports.eu does not allow reading ${u.pathname}.`);
  } else if (u.origin !== DOCS) {
    throw new Error(`Only soundimports.eu is supported, not ${u.host}.`);
  }
  const body = await rawFetch(url);
  cache.set(url, { at: Date.now(), body });
  return body;
}

async function rawFetch(url: string): Promise<Buffer> {
  const wait = lastRequest + (robots?.delay ?? 2) * 1000 - Date.now();
  if (wait > 0) await new Promise((r) => setTimeout(r, wait));
  lastRequest = Date.now();
  const res = await fetch(url, { headers: { 'User-Agent': USER_AGENT } });
  if (!res.ok) throw new Error(`${url}: HTTP ${res.status}`);
  return Buffer.from(await res.arrayBuffer());
}

/* ---------- finding the product page ---------- */

/** How the shop spells a model in its URLs: "XO2W-2.5K" → "xo2w-25k". */
export const slug = (s: string) =>
  s
    .toLowerCase()
    .replace(/[.'"]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');

let sitemap: { at: number; urls: string[] } | undefined;
async function productUrls(): Promise<string[]> {
  if (sitemap && Date.now() - sitemap.at < SITEMAP_TTL) return sitemap.urls;
  const xml = (await politeFetch(`${SITE}/en/sitemap.xml`, SITEMAP_TTL)).toString('utf8');
  const urls = [...xml.matchAll(/<loc>\s*([^<\s]+)\s*<\/loc>/g)]
    .map((m) => m[1]!)
    .filter((u) => u.endsWith('.html'));
  sitemap = { at: Date.now(), urls };
  return urls;
}

/** The product pages whose address names this model, best first. */
export function matchProduct(urls: string[], brand: string | undefined, model: string): string[] {
  const m = slug(model);
  const b = brand ? slug(brand) : '';
  const hits = urls.filter((u) => {
    const page = u.slice(u.lastIndexOf('/') + 1, -'.html'.length);
    return page === m || page.endsWith(`-${m}`) || page.startsWith(`${m}-`);
  });
  const score = (u: string) => {
    const page = u.slice(u.lastIndexOf('/') + 1, -'.html'.length);
    return (b && page === `${b}-${m}` ? 0 : b && page.startsWith(b) ? 1 : 2) + page.length / 1000;
  };
  return hits.sort((x, y) => score(x) - score(y));
}

export async function findProduct(brand: string | undefined, model: string): Promise<string> {
  const [best] = matchProduct(await productUrls(), brand, model);
  if (!best)
    throw new Error(
      `No Soundimports product page found for ${brand ?? ''} ${model}; give the page address.`,
    );
  return best;
}

/* ---------- reading the page ---------- */

export interface RetailerProduct {
  url: string;
  name?: string;
  brand?: string;
  sku?: string;
  gtin?: string;
  price?: { value: number; currency: string; vat: 'included' };
  availability?: string;
  inStock?: boolean;
  stock?: string;
  restock?: string;
  specs: Record<string, string>;
  documents: { datasheet?: string; measurements?: string; cad?: string };
  retrievedAt: string;
}

const decode = (s: string) =>
  s
    .replace(/<[^>]+>/g, '')
    .replace(/&quot;/g, '"')
    .replace(/&#0?39;|&apos;/g, "'")
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&nbsp;/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

/** Control characters (line breaks, tabs…) turned into spaces. */
const blankControls = (s: string) =>
  [...s].map((ch) => (ch.charCodeAt(0) < 0x20 ? ' ' : ch)).join('');

/** The schema.org Product of the page, its specification list and documents. */
export function parseProductPage(html: string, url: string): RetailerProduct {
  const out: RetailerProduct = {
    url,
    specs: {},
    documents: {},
    retrievedAt: new Date().toISOString().slice(0, 10),
  };
  for (const m of html.matchAll(
    /<script[^>]*type="application\/ld\+json"[^>]*>([\s\S]*?)<\/script>/g,
  )) {
    let data: unknown;
    try {
      // Review texts carry raw line breaks inside strings: invalid JSON, so blank them.
      data = JSON.parse(blankControls(m[1]!));
    } catch {
      continue;
    }
    const items = (Array.isArray(data) ? data : [data]) as Record<string, unknown>[];
    const p = items.find((i) => i?.['@type'] === 'Product');
    if (!p) continue;
    const str = (v: unknown) => (typeof v === 'string' ? v : undefined);
    const set = <K extends keyof RetailerProduct>(k: K, v: RetailerProduct[K] | undefined) => {
      if (v !== undefined) out[k] = v;
    };
    set('name', str(p.name));
    set('brand', str((p.brand as Record<string, unknown> | undefined)?.name));
    set('sku', str(p.sku));
    set('gtin', str(p.gtin13));
    const offer = (Array.isArray(p.offers) ? p.offers[0] : p.offers) as
      Record<string, unknown> | undefined;
    if (offer) {
      const price = Number(offer.price);
      if (Number.isFinite(price))
        out.price = { value: price, currency: str(offer.priceCurrency) ?? 'EUR', vat: 'included' };
      const av = str(offer.availability)?.replace(/^https?:\/\/schema\.org\//, '');
      set('availability', av);
      if (av) out.inStock = av === 'InStock';
    }
    break;
  }
  const stock = /<span class="[^"]*\bhurry\b[^"]*">([\s\S]*?)<\/span>/.exec(html);
  if (stock) out.stock = decode(stock[1]!);
  const restock = /<div class="stock hurry">([^<]*expected[^<]*)<\/div>/.exec(html);
  if (restock) out.restock = decode(restock[1]!);
  // Some <dt> are left unclosed ("<dt>EAN <dd>…").
  for (const m of html.matchAll(
    /<dt>((?:(?!<d[td]>)[\s\S])*?)(?:<\/dt>)?\s*<dd>([\s\S]*?)<\/dd>/g,
  )) {
    const k = decode(m[1]!);
    if (k && !(k in out.specs)) out.specs[k] = decode(m[2]!);
  }
  for (const m of html.matchAll(
    /<a[^>]*href="\s*(https:\/\/docs\.soundimports\.eu\/[^"]+)"[^>]*>([^<]*)<\/a>/g,
  )) {
    const href = m[1]!.trim();
    const label = m[2]!.toLowerCase();
    if (label.includes('data sheet')) out.documents.datasheet ??= href;
    else if (label.includes('measurement')) out.documents.measurements ??= href;
    else if (label.includes('3d')) out.documents.cad ??= href;
  }
  return out;
}

export async function readProduct(url: string): Promise<RetailerProduct> {
  return parseProductPage((await politeFetch(url)).toString('utf8'), url);
}

/* ---------- comparing with the bank ---------- */

/** Retailer spec label → bank field, and the factor from the shown unit to SI. */
const SPEC_MAP: {
  label: RegExp;
  group: 'ts' | 'electrical' | 'mechanical';
  key: string;
  scale: number;
}[] = [
  { label: /\(Fs\)/, group: 'ts', key: 'fs', scale: 1 },
  { label: /\(Re\)/, group: 'ts', key: 're', scale: 1 },
  { label: /\(Le\)/, group: 'ts', key: 'le', scale: 1e-3 },
  { label: /\(Qms\)/, group: 'ts', key: 'qms', scale: 1 },
  { label: /\(Qes\)/, group: 'ts', key: 'qes', scale: 1 },
  { label: /\(Qts\)/, group: 'ts', key: 'qts', scale: 1 },
  { label: /\(Mms\)/, group: 'ts', key: 'mms', scale: 1e-3 },
  { label: /\(Cms\)/, group: 'ts', key: 'cms', scale: 1e-3 },
  { label: /\(Sd\)/, group: 'ts', key: 'sd', scale: 1e-4 },
  { label: /\(BL\)/, group: 'ts', key: 'bl', scale: 1 },
  { label: /\(Vas\)/, group: 'ts', key: 'vas', scale: 1e-3 },
  { label: /\(Xmax\)/, group: 'ts', key: 'xmax', scale: 1e-3 },
  { label: /^Impedance \(Z\)/, group: 'electrical', key: 'zNominal', scale: 1 },
  { label: /^Sensitivity/, group: 'electrical', key: 'sensitivity', scale: 1 },
  { label: /^Power Handling \(RMS\)/, group: 'electrical', key: 'powerRms', scale: 1 },
  { label: /^Overall Outside Diameter/, group: 'mechanical', key: 'outerDiameter', scale: 1e-3 },
  { label: /^Baffle Cutout Diameter/, group: 'mechanical', key: 'cutoutDiameter', scale: 1e-3 },
  { label: /^Overall Depth/, group: 'mechanical', key: 'depth', scale: 1e-3 },
];

export interface SpecComparison {
  field: string;
  retailer: number;
  bank?: number;
  unit: string;
  /** Relative difference, %, when both exist. */
  differencePct?: number;
}

/** Retailer specifications against the bank record, field by field (SI units). */
export function compareSpecs(specs: Record<string, string>, driver: Driver): SpecComparison[] {
  const out: SpecComparison[] = [];
  for (const [label, text] of Object.entries(specs)) {
    const map = SPEC_MAP.find((m) => m.label.test(label));
    const n = /-?\d+(?:[.,]\d+)?/.exec(text);
    if (!map || !n) continue;
    const retailer = +(Number(n[0].replace(',', '.')) * map.scale).toPrecision(6);
    const group = driver[map.group] as Record<string, { value: number; unit: string } | undefined>;
    const own = group[map.key];
    const row: SpecComparison = { field: map.key, retailer, unit: own?.unit ?? '' };
    if (own) {
      row.bank = own.value;
      if (own.value !== 0)
        row.differencePct = +((100 * (retailer - own.value)) / own.value).toFixed(1);
    }
    out.push(row);
  }
  return out;
}

/* ---------- measurement files ---------- */

/** The entries of a zip archive (stored or deflated), read from its central directory. */
export function unzip(buf: Buffer): { name: string; data: Buffer }[] {
  let eocd = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 65557); i--) {
    if (buf.readUInt32LE(i) === 0x06054b50) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) throw new Error('Not a zip archive.');
  const count = buf.readUInt16LE(eocd + 10);
  let p = buf.readUInt32LE(eocd + 16);
  const out: { name: string; data: Buffer }[] = [];
  for (let n = 0; n < count; n++) {
    if (buf.readUInt32LE(p) !== 0x02014b50) throw new Error('Damaged zip archive.');
    const method = buf.readUInt16LE(p + 10);
    const size = buf.readUInt32LE(p + 20);
    const nameLen = buf.readUInt16LE(p + 28);
    const extraLen = buf.readUInt16LE(p + 30);
    const commentLen = buf.readUInt16LE(p + 32);
    const local = buf.readUInt32LE(p + 42);
    const name = buf.toString('utf8', p + 46, p + 46 + nameLen);
    p += 46 + nameLen + extraLen + commentLen;
    if (name.endsWith('/')) continue;
    const start = local + 30 + buf.readUInt16LE(local + 26) + buf.readUInt16LE(local + 28);
    const raw = buf.subarray(start, start + size);
    if (method === 0) out.push({ name, data: Buffer.from(raw) });
    else if (method === 8) out.push({ name, data: inflateRawSync(raw) });
  }
  return out;
}

export interface MeasurementFile {
  kind: 'frd' | 'zma';
  /** Measurement angle for FRD files named "…@30.frd". */
  angle?: number;
  path: string;
}

/**
 * Download the product's measurement archive and keep only its FRD and ZMA
 * text files, written flat into `dir` (names reduced to their base name).
 */
export async function downloadMeasurements(
  product: RetailerProduct,
  dir: string,
): Promise<MeasurementFile[]> {
  const url = product.documents.measurements;
  if (!url) throw new Error('This product page has no measurement files.');
  const files = unzip(await politeFetch(url));
  mkdirSync(dir, { recursive: true });
  const out: MeasurementFile[] = [];
  for (const f of files) {
    const name = basename(f.name.replace(/\\/g, '/'));
    const ext = name.toLowerCase().split('.').at(-1);
    if (ext !== 'frd' && ext !== 'zma') continue;
    const path = join(dir, name.replace(/[^\w@.+-]/g, '_'));
    writeFileSync(path, f.data);
    const angle = /@(-?\d+)\.frd$/i.exec(name);
    out.push({ kind: ext, path, ...(angle ? { angle: Number(angle[1]) } : {}) });
  }
  if (!out.length) throw new Error('The measurement archive holds no FRD or ZMA file.');
  return out.sort((a, b) => a.kind.localeCompare(b.kind) || (a.angle ?? 0) - (b.angle ?? 0));
}
