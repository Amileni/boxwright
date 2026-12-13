import {
  amplifierPower,
  crossoverParts,
  speakerImpedance,
  portRouteText,
  STUFFING,
  type CuttingResult,
  type Project,
  type ProjectResult,
} from '@boxwright/project';
import type { SheetLayout } from '@boxwright/cutting';
import { LOAD_LABELS } from '@boxwright/engine';
import { specialText, stressText } from './partText.ts';

const mm = (m: number) => Math.round(m * 1000);
const esc = (s: string) =>
  s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);

/** One sheet layout as an SVG document, 1 unit = 1 mm. */
export function sheetSvg(layout: SheetLayout, title: string): string {
  const L = mm(layout.sheet.length);
  const W = mm(layout.sheet.width);
  const pad = 20;
  const font = Math.max(14, Math.min(L, W) / 30);
  const parts = layout.placements
    .map((p) => {
      const x = mm(p.x) + pad;
      const y = mm(p.y) + pad;
      const l = mm(p.length);
      const w = mm(p.width);
      const fs = Math.min(font, w / 3, l / 8);
      return `<g><rect x="${x}" y="${y}" width="${l}" height="${w}" fill="#e8d3ad" stroke="#5b4a2f" stroke-width="2"/>
<text x="${x + l / 2}" y="${y + w / 2}" font-size="${fs}" text-anchor="middle" dominant-baseline="middle" fill="#2b2216">${esc(p.label)}</text>
<text x="${x + l / 2}" y="${y + w / 2 + fs * 1.2}" font-size="${fs * 0.85}" text-anchor="middle" dominant-baseline="middle" fill="#2b2216">${l} × ${w}</text></g>`;
    })
    .join('\n');
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${L + 2 * pad} ${W + 2 * pad + font * 2}" font-family="system-ui, sans-serif">
<rect x="${pad}" y="${pad}" width="${L}" height="${W}" fill="#ffffff" stroke="#333" stroke-width="3"/>
${parts}
<text x="${pad}" y="${W + pad + font * 1.5}" font-size="${font}" fill="#333">${esc(title)} · ${L} × ${W} mm</text>
</svg>`;
}

export function download(name: string, content: BlobPart, type: string): void {
  const blob = new Blob([content], { type });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

export const fileBase = (p: Project) => p.name.replace(/[^\w-]+/g, '_') || 'boxwright';

/** Cut list as CSV (one line per part shape). */
export function cutListCsv(cut: CuttingResult, thickness: number, material: string): string {
  const rows = [['part', 'length_mm', 'width_mm', 'thickness_mm', 'quantity', 'material']];
  for (const p of cut.parts) {
    rows.push([
      p.label,
      String(mm(p.length)),
      String(mm(p.width)),
      String(mm(thickness)),
      String(p.quantity),
      material,
    ]);
  }
  return (
    rows
      .map((r) => r.map((c) => (/[",;\n]/.test(c) ? `"${c.replace(/"/g, '""')}"` : c)).join(','))
      .join('\n') + '\n'
  );
}

/** All sheet layouts stacked in one SVG. */
export function layoutsSvg(cut: CuttingResult): string {
  const docs = cut.plan.layouts.map((l, i) => sheetSvg(l, `Sheet ${i + 1}`));
  let y = 0;
  const inner = docs
    .map((d) => {
      const vb = /viewBox="0 0 ([\d.]+) ([\d.]+)"/.exec(d)!;
      const g = `<svg y="${y}" width="${vb[1]}" height="${vb[2]}" ${d.slice(d.indexOf('viewBox'))}`;
      y += Number(vb[2]) + 20;
      return g;
    })
    .join('\n');
  const width = Math.max(...docs.map((d) => Number(/viewBox="0 0 ([\d.]+)/.exec(d)![1])));
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${y}">\n${inner}\n</svg>\n`;
}

/** PDF report: summary, cut list and one page per sheet (pdf-lib, loaded on demand). */
export async function reportPdf(
  project: Project,
  result: ProjectResult,
  cut: CuttingResult,
  material: string,
): Promise<Uint8Array> {
  const { PDFDocument, StandardFonts, rgb } = await import('pdf-lib');
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);
  const A4: [number, number] = [595, 842];
  // WinAnsi fonts: keep plain characters.
  const clean = (s: string) =>
    s
      .replace(/×/g, 'x')
      .replace(/Ω/g, 'ohm')
      .replace(/[^\x20-\x7e°²³]/g, '');

  let page = doc.addPage(A4);
  let y = 790;
  const line = (text: string, size = 11, f = font) => {
    if (y < 60) {
      page = doc.addPage(A4);
      y = 790;
    }
    page.drawText(clean(text), { x: 50, y, size, font: f });
    y -= size * 1.6;
  };

  line(`Boxwright - ${project.name}`, 18, bold);
  line(new Date().toISOString().slice(0, 10), 9);
  y -= 6;
  const d = result.driver?.driver;
  const sel = result.selected;
  const box = result.box;
  if (d) line(`Driver: ${d.brand} ${d.model}`, 12, bold);
  if (sel) {
    line(`Loading: ${LOAD_LABELS[sel.kind]}, net volume ${(sel.load.vb * 1000).toFixed(1)} L`);
    const stuffing = project.load.stuffing;
    if (stuffing && stuffing !== 'none') {
      line(`Stuffing: ${STUFFING[stuffing].label.toLowerCase()} (wool or polyester fibre)`, 10);
    }
    if (sel.f3) line(`F3 ${sel.f3.toFixed(0)} Hz, F10 ${sel.f10?.toFixed(0) ?? '-'} Hz`);
    if (sel.load.kind === 'vented') {
      const p = sel.load.port;
      line(`Port: ${p.count} x diameter ${mm(p.diameter)} mm, length ${mm(p.length)} mm`);
      if (result.box?.portFit === 'too-long') line('! The port does not fit in the box.', 10);
      const r = result.portRoutes?.[0];
      if (r) {
        line(`Port ${portRouteText(r, project.load.portStyle ?? 'tube')}`, 10);
        line(
          `${project.load.portStyle === 'printed' ? '3D-printed port (STL export), ' : ''}hole ${mm(r.baffleHole)} mm${p.flare ? `, mouths flared to ${mm(p.diameter + 2 * p.flare)} mm` : ''}`,
          10,
        );
      }
    }
    if (sel.load.kind === 'passive-radiator') {
      const r = sel.load.radiator;
      line(
        `Passive radiator: ${r.count} x ${(r.sd * 1e4).toFixed(0)} cm2, moving mass ${(r.mms * 1000).toFixed(0)} g each`,
      );
      if (project.load.radiator?.label) line(`Radiator model: ${project.load.radiator.label}`);
    }
  }
  if (box) {
    const e = box.external;
    line(`Outside: ${mm(e.width)} x ${mm(e.height)} x ${mm(e.depth)} mm (W x H x D)`);
    line(
      `Material: ${material}, ${mm(project.enclosure.thickness ?? 0.018)} mm, ${project.enclosure.joinery ?? 'butt'} joints`,
    );
    if (box.feetHeight) line(`Feet: at least ${mm(box.feetHeight)} mm high`);
  }
  const zs = speakerImpedance(project, result);
  if (zs) {
    line(
      `Impedance: ${zs.nominal} ohm nominal (lowest ${zs.min.toFixed(1)} ohm near ${Math.round(zs.minFreq)} Hz)`,
    );
  }
  if (result.layout && box) {
    line(
      `Driver centre: ${mm(result.layout.driver.x)} mm from the left, ${mm(result.layout.driver.y)} mm from the top`,
    );
  }
  const filters = result.filters;
  if (filters?.digital) {
    const f = filters.digital;
    y -= 8;
    line(`DSP filters (${f.sampleRate / 1000} kHz)`, 13, bold);
    line(`Preamp ${f.preamp.toFixed(1)} dB`, 10);
    for (const b of f.highPass ? [f.highPass, ...f.bands] : f.bands) {
      line(
        `${b.type}: ${b.freq} Hz${b.type === 'highPass' || b.type === 'lowPass' ? '' : `, ${b.gain.toFixed(1)} dB`}, Q ${b.q.toFixed(2)}`,
        10,
      );
    }
  } else if (filters?.passive) {
    y -= 8;
    line('Passive network (per speaker)', 13, bold);
    const unit = { inductor: [1e3, 'mH'], resistor: [1, 'ohm'], capacitor: [1e6, 'uF'] } as const;
    for (const part of filters.passive.parts) {
      const [k, u] = unit[part.kind];
      line(`${part.ref}: ${Number((part.value * k).toPrecision(3))} ${u}, ${part.spec}`, 10);
    }
    if (!filters.passive.parts.length) line('No part needed.', 10);
  }
  const sys = result.system;
  if (sys && sys.ways.some((w) => w.network || w.netlist)) {
    y -= 8;
    line(`Passive crossover (${sys.ways.length} ways), parts for one speaker`, 13, bold);
    if (sys.kit) line(`Ready-made board: ${sys.kit.brand} ${sys.kit.model} (${sys.kit.url})`, 10);
    const unit = { L: [1e3, 'mH'], C: [1e6, 'uF'], R: [1, 'ohm'] } as const;
    const parts = crossoverParts(sys, amplifierPower(project, result));
    sys.ways.forEach((w, k) => {
      line(`${w.label}${w.inverted ? ' (inverted polarity)' : ''}`, 10, bold);
      for (const p of parts.filter((x) => x.way === k)) {
        const [f, u] = unit[p.part.kind];
        const use = stressText(p);
        line(
          `${p.ref}: ${Number((p.part.value * f).toPrecision(3))} ${u} +/-${Math.round(p.tolerance * 100)} %, ${p.spec}${use ? `; in use ${use}` : ''}${p.overload ? ` (WARNING: ${p.overload})` : ''}`,
          9,
        );
        if (p.special) line(`   special value: ${specialText(p)}`, 9);
      }
    });
    line(
      `${parts.length} parts per speaker, about ${Math.round(parts.reduce((a, p) => a + p.price, 0))} EUR (typical retail)${project.crossover?.goal === 'cost' ? ', cost-optimised' : ''}`,
      9,
    );
    if (sys.minImpedance) {
      line(`Lowest impedance ${sys.minImpedance.value.toFixed(1)} ohm`, 9);
    }
  } else if (sys && sys.ways.length > 1) {
    y -= 8;
    line(`Active crossover (${sys.ways.length} ways)`, 13, bold);
    for (const w of sys.ways) {
      line(w.label, 10, bold);
      const parts = [
        w.highPass
          ? `high-pass ${w.highPass.family}${w.highPass.order * 6} ${Math.round(w.highPass.freq)} Hz`
          : '',
        w.lowPass
          ? `low-pass ${w.lowPass.family}${w.lowPass.order * 6} ${Math.round(w.lowPass.freq)} Hz`
          : '',
        `gain ${w.gain.toFixed(1)} dB`,
        w.inverted ? 'inverted' : 'normal polarity',
        `delay ${(w.delay * 1000).toFixed(2)} ms`,
        ...(w.eq ?? []).map(
          (b) => `EQ ${b.type} ${b.freq} Hz ${b.gain.toFixed(1)} dB Q ${b.q.toFixed(2)}`,
        ),
      ];
      line(parts.filter(Boolean).join(', '), 9);
    }
  }
  if (project.filters && project.filters.mode !== 'none') {
    line(
      project.filters.electronics === 'inside'
        ? `Electronics inside the box (${((result.electronicsVolume ?? 0) * 1000).toFixed(2)} L included in the dimensions)`
        : 'Electronics outside the box',
      10,
    );
  }
  // Assembly: what keeps the box airtight (DESIGN.md, section 10.12).
  y -= 8;
  line('Assembly and sealing', 13, bold);
  for (const t of assemblyNotes(project, result)) line(`- ${t}`, 9);
  y -= 8;
  line(
    `Cut list (${project.build?.speakers ?? 2} speakers, kerf ${mm(cut.options.kerf)} mm)`,
    13,
    bold,
  );
  for (const p of cut.parts)
    line(`${p.quantity} x ${p.label}: ${mm(p.length)} x ${mm(p.width)} mm`, 10);
  line(`Sheets used: ${cut.plan.layouts.length}, waste ${(cut.plan.waste * 100).toFixed(0)} %`, 10);
  for (const w of cut.warnings) line(`! ${w}`, 9);
  if (result.panels) {
    y -= 8;
    line('Holes', 13, bold);
    for (const p of result.panels) {
      for (const h of p.holes) {
        line(
          `${p.name}: ${h.kind} cutout diameter ${mm(h.diameter)} mm, centre ${mm(h.u)} mm from the left, ${mm(h.v)} mm from the top`,
          9,
        );
      }
    }
  }

  // One page per sheet, landscape, to scale.
  cut.plan.layouts.forEach((l, i) => {
    const pg = doc.addPage([842, 595]);
    pg.drawText(clean(`Sheet ${i + 1} - ${mm(l.sheet.length)} x ${mm(l.sheet.width)} mm`), {
      x: 40,
      y: 560,
      size: 14,
      font: bold,
    });
    const scale = Math.min(760 / l.sheet.length, 480 / l.sheet.width);
    const ox = 40;
    const oy = 530;
    pg.drawRectangle({
      x: ox,
      y: oy - l.sheet.width * scale,
      width: l.sheet.length * scale,
      height: l.sheet.width * scale,
      borderColor: rgb(0.2, 0.2, 0.2),
      borderWidth: 1.5,
    });
    for (const p of l.placements) {
      const x = ox + p.x * scale;
      const yTop = oy - p.y * scale;
      pg.drawRectangle({
        x,
        y: yTop - p.width * scale,
        width: p.length * scale,
        height: p.width * scale,
        color: rgb(0.91, 0.83, 0.68),
        borderColor: rgb(0.36, 0.29, 0.18),
        borderWidth: 1,
      });
      const size = Math.max(6, Math.min(10, p.width * scale * 0.25));
      pg.drawText(clean(p.label), { x: x + 4, y: yTop - size - 3, size, font });
      pg.drawText(`${mm(p.length)} x ${mm(p.width)}`, {
        x: x + 4,
        y: yTop - 2 * size - 5,
        size: size * 0.9,
        font,
      });
    }
    pg.drawText(
      clean(
        `Cut order: ${l.cuts.length} cuts, first the trims, then each strip. Kerf ${mm(cut.options.kerf)} mm.`,
      ),
      { x: 40, y: 30, size: 9, font },
    );
  });
  return doc.save();
}

/** Airtightness and damping instructions for the PDF. */
export function assemblyNotes(project: Project, result: ProjectResult): string[] {
  const out = [
    'Glue every joint and run a bead of sealant along the inside edges: the tuning assumes an airtight box.',
    'Seal the cable holes and the terminal cup (sealant or hot glue).',
  ];
  const load = result.selected?.load.kind;
  out.push(
    load === 'sealed'
      ? 'Damping: fill the box loosely with wool or polyester fibre.'
      : 'Damping: line the walls with wool or felt; keep the port or radiator free.',
  );
  const ch = result.chamber;
  if (ch?.style === 'partition') {
    out.push(
      `Midrange chamber: glue the shelf${ch.backWall ? ' and its back wall' : ''} on every edge, seal the corners and the cable hole; fill it loosely with wool.`,
    );
  } else if (ch?.style === 'tube' && ch.tube) {
    out.push(
      `Midrange chamber: PVC pipe ${Math.round(ch.tube.outer * 1000)} mm, ${Math.round(ch.tube.length * 1000)} mm long, glued and sealed behind the midrange cutout, closed by a glued cap; fill it loosely with wool.`,
    );
  }
  for (const w of project.ways ?? []) {
    if (w.role === 'tweeter' && w.driver?.back === 'open') {
      out.push('The tweeter has an open back: close it with its own small sealed chamber.');
    }
  }
  if (project.filters?.electronics === 'inside') {
    out.push(
      'Electronics plate: screw it over its cut-out with a gasket, so the box stays airtight.',
    );
  }
  return out;
}
