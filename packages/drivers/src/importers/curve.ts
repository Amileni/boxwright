import type { Curve } from '../types.ts';

export type CurveParseResult =
  { ok: true; curve: Curve; warnings: string[] } | { ok: false; errors: string[] };

/**
 * Parse an FRD (freq, dB[, phase]) or ZMA (freq, ohm[, phase]) text file.
 * Accepts whitespace, comma, semicolon or tab separators; ignores comment and
 * header lines (anything that does not start with a number).
 */
export function parseCurve(text: string): CurveParseResult {
  const freq: number[] = [];
  const magnitude: number[] = [];
  const phase: number[] = [];
  let withPhase = true;
  const warnings: string[] = [];

  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || !/^[+-]?\d/.test(line)) continue;
    const cols = line
      .split(/[\s,;]+/)
      .filter(Boolean)
      .map(Number);
    if (cols.length < 2 || cols.slice(0, 2).some((n) => !Number.isFinite(n))) {
      warnings.push(`Skipped line: "${line.slice(0, 40)}"`);
      continue;
    }
    freq.push(cols[0]!);
    magnitude.push(cols[1]!);
    if (cols.length >= 3 && Number.isFinite(cols[2])) phase.push(cols[2]!);
    else withPhase = false;
  }

  if (freq.length < 2) return { ok: false, errors: ['No numeric data found.'] };
  for (let i = 1; i < freq.length; i++) {
    if (freq[i]! <= freq[i - 1]!) {
      return { ok: false, errors: [`Frequencies must increase (line ${i + 1} of data).`] };
    }
  }
  if (freq[0]! <= 0) return { ok: false, errors: ['Frequencies must be positive.'] };

  const curve: Curve = { freq, magnitude };
  if (withPhase && phase.length === freq.length) curve.phase = phase;
  else warnings.push('No phase column: magnitude only.');
  return { ok: true, curve, warnings };
}
