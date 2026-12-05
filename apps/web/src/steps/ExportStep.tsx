import { useState } from 'react';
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
      <p className="muted small">DXF and CNC files come in lot 5.</p>
    </div>
  );
}
