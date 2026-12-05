/** Normalise text for search: lowercase, ASCII, alphanumerics only. */
export function normalise(text: string): string {
  return text
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '');
}

export interface Searchable {
  brand: string;
  model: string;
}

/**
 * Rank items for a free-text query. Every query word must match brand+model
 * (ignoring spaces and punctuation, so "sb17nrx" finds "SB17NRX2C35-8").
 * Prefix matches on the model rank first.
 */
export function search<T extends Searchable>(items: T[], query: string, limit = 50): T[] {
  const words = query.split(/\s+/).map(normalise).filter(Boolean);
  if (!words.length) return items.slice(0, limit);
  const scored: { item: T; score: number }[] = [];
  for (const item of items) {
    const brand = normalise(item.brand);
    const model = normalise(item.model);
    const hay = brand + model;
    let score = 0;
    let ok = true;
    for (const w of words) {
      const i = hay.indexOf(w);
      if (i < 0) {
        ok = false;
        break;
      }
      if (model.startsWith(w)) score += 3;
      else if (brand.startsWith(w)) score += 2;
      else score += 1;
    }
    if (ok) scored.push({ item, score: score - model.length / 1000 });
  }
  scored.sort((a, b) => b.score - a.score);
  return scored.slice(0, limit).map((s) => s.item);
}
