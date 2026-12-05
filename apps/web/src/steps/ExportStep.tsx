import { useMemo, useState } from 'react';
import { printParts, toStl } from '@boxwright/geometry';
import type { ProjectResult } from '@boxwright/project';
import { useCutting } from '../lib/cutting.ts';
import { cutListCsv, download, fileBase, layoutsSvg, reportPdf } from '../lib/exports.ts';
import { material } from '../lib/materials.ts';
import { useApp } from '../lib/store.ts';

export function ExportStep({ result }: { result: ProjectResult }) {
  const project = useApp((s) => s.project);
  const cut = useCutting(project, result);
  const [busy, setBusy] = useState(false);
  const mat = material(project.enclosure.materialId);
  const matName = mat?.name ?? 'Panel';
  const base = fileBase(project);

  if (!cut || !result.panels) {
    return (
      <div className="step-body">
        <p className="notice">Size the enclosure and the cutting plan first.</p>
      </div>
    );
  }

  return (
    <div className="step-body">
      <p className="lead">Download what you need to build the speaker.</p>
      <div className="export-grid">
        <button
          type="button"
          className="button primary"
          disabled={busy}
          onClick={async () => {
            setBusy(true);
            try {
              const pdf = await reportPdf(project, result, cut, matName);
              download(`${base}.pdf`, pdf.slice().buffer, 'application/pdf');
            } finally {
              setBusy(false);
            }
          }}
        >
          {busy ? 'Preparing…' : 'PDF: summary, cut list and sheet plans'}
        </button>
        <button
          type="button"
          className="button"
          onClick={() =>
            download(
              `${base}-cut-list.csv`,
              cutListCsv(cut, project.enclosure.thickness ?? 0.018, matName),
              'text/csv',
            )
          }
        >
          CSV: cut list (for a store or a spreadsheet)
        </button>
        <button
          type="button"
          className="button"
          onClick={() => download(`${base}-sheets.svg`, layoutsSvg(cut), 'image/svg+xml')}
        >
          SVG: sheet plans, 1 unit = 1 mm
        </button>
        <button
          type="button"
          className="button"
          onClick={() =>
            download(`${base}.boxwright.json`, JSON.stringify(project, null, 2), 'application/json')
          }
        >
          Project file (.boxwright.json)
        </button>
      </div>
      <PrintedPortExport result={result} base={base} />
      <p className="muted small">DXF and CNC files come in lot 5.</p>
    </div>
  );
}

/** Common printer bed: 220 × 220 × 250 mm. */
const BED: [number, number, number] = [0.22, 0.22, 0.25];

function PrintedPortExport({ result, base }: { result: ProjectResult; base: string }) {
  const routes = result.portRoutes;
  const geometry = result.portGeometry;
  const parts = useMemo(
    () => (routes?.[0]?.fits && geometry ? printParts(routes[0], geometry, BED[2]) : undefined),
    [routes, geometry],
  );
  if (!routes || !geometry) return null;
  if (!routes.every((r) => r.fits) || !parts) {
    return (
      <p className="notice notice-warning">
        The 3D-printed port does not fit yet: {routes[0]?.reason}
      </p>
    );
  }
  const mm = (m: number) => Math.round(m * 1000);
  const fitsBed = (z: [number, number, number]) => {
    const [a, b] = [z[0], z[1]].sort((x, y) => y - x);
    return a! <= BED[0] && b! <= BED[1] && z[2] <= BED[2];
  };
  return (
    <section className="card">
      <h2>3D-printed port</h2>
      <p className="small">
        {routes.length > 1 && `Print ${routes.length} of each part. `}Baffle hole Ø{' '}
        {mm(routes[0]!.baffleHole)} mm.
        {routes[0]!.kind !== 'straight' && ' The bend needs supports.'}
        {parts.length > 1 &&
          ' Too tall for a 250 mm build height in one piece: printed in two parts, the first ends in a socket the second slides into (0.2 mm clearance), to glue.'}
      </p>
      <ul className="small">
        {parts.map((p) => (
          <li key={p.name}>
            {p.name}: {mm(p.size[0])} × {mm(p.size[1])} × {mm(p.size[2])} mm
            {!fitsBed(p.size) && ' (larger than a 220 × 220 × 250 mm printer)'}{' '}
            <button
              type="button"
              className="button"
              onClick={() =>
                download(`${base}-${p.name}.stl`, toStl(p.mesh, `Boxwright ${p.name}`), 'model/stl')
              }
            >
              STL
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}
