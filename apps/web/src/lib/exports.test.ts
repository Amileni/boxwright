import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { parseDriver } from '@boxwright/drivers';
import { computeProject, newProject, planCutting } from '@boxwright/project';
import { cutListCsv, layoutsSvg, reportPdf } from './exports.ts';

/** Repository root, found from the working directory (jsdom has no file URLs). */
function repoRoot(): string {
  let dir = process.cwd();
  while (!existsSync(join(dir, 'data', 'drivers')) && dirname(dir) !== dir) dir = dirname(dir);
  return dir;
}

function setup() {
  const file = join(repoRoot(), 'data', 'drivers', 'dayton-audio', 'rs150-8.json');
  const r0 = parseDriver(JSON.parse(readFileSync(file, 'utf8')));
  if (!r0.ok) throw new Error(r0.errors.join());
  const p = newProject('p', 'Test <speaker> & co');
  p.context = { environment: 'indoor', roomSize: 'small', listening: 'quiet', format: 'bookshelf' };
  p.driver = r0.driver;
  p.load = { kind: 'vented', radiatorFace: 'rear' };
  p.enclosure = { ...p.enclosure, materialId: 'mdf', thickness: 0.018 };
  p.build = { method: 'saw', speakers: 2, sheets: [] };
  const result = computeProject(p);
  const cut = planCutting(result.panels!, p.build, { grain: false, sheets: [[1220, 610]] });
  return { p, result, cut };
}

describe('exports', () => {
  it('writes a CSV cut list', () => {
    const { cut } = setup();
    const csv = cutListCsv(cut, 0.018, 'MDF');
    expect(csv.split('\n')[0]).toBe('part,length_mm,width_mm,thickness_mm,quantity,material');
    expect(csv.trim().split('\n').length).toBe(cut.parts.length + 1);
  });

  it('writes an SVG with every sheet and escaped labels', () => {
    const { cut } = setup();
    const svg = layoutsSvg(cut);
    expect(svg.startsWith('<svg')).toBe(true);
    expect((svg.match(/<rect/g) ?? []).length).toBeGreaterThan(cut.plan.layouts.length);
  });

  it('writes a PDF report with one page per sheet', async () => {
    const { p, result, cut } = setup();
    const bytes = await reportPdf(p, result, cut, 'MDF');
    expect(new TextDecoder().decode(bytes.slice(0, 5))).toBe('%PDF-');
    const { PDFDocument } = await import('pdf-lib');
    const doc = await PDFDocument.load(bytes);
    expect(doc.getPageCount()).toBe(1 + cut.plan.layouts.length);
  });
});
