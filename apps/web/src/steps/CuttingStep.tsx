import { CUT_METHODS, DEFAULT_BUILD, type CutMethod, type ProjectResult } from '@boxwright/project';
import { Choice, NumberField, SelectField } from '../components/fields.tsx';
import { Output } from '../components/influence.tsx';
import { useCutting } from '../lib/cutting.ts';
import { sheetSvg } from '../lib/exports.ts';
import { material } from '../lib/materials.ts';
import { useApp } from '../lib/store.ts';

const mm = (m: number) => Math.round(m * 1000);

export function CuttingStep({ result }: { result: ProjectResult }) {
  const project = useApp((s) => s.project);
  const update = useApp((s) => s.update);
  const cut = useCutting(project, result);
  const build = project.build ?? DEFAULT_BUILD;
  const mat = material(project.enclosure.materialId);
  const method = CUT_METHODS.find((m) => m.id === build.method)!;

  if (!result.panels || !cut) {
    return (
      <div className="step-body">
        <p className="notice">Size the enclosure first (step 4).</p>
      </div>
    );
  }

  const setBuild = (change: (b: typeof build) => void) =>
    update((p) => {
      const b = structuredClone(p.build ?? DEFAULT_BUILD);
      change(b);
      p.build = b;
    });

  return (
    <div className="step-body">
      <p className="lead">
        Guillotine cutting plan: every cut runs from edge to edge, as with a saw or in a store.
        {mat?.grain && ' The grain stays vertical on the front, back and sides.'}
      </p>

      <Choice<CutMethod>
        label="Cutting method"
        node="build"
        value={build.method}
        options={CUT_METHODS.map((m) => ({ value: m.id, label: m.label, detail: m.detail }))}
        onChange={(v) => setBuild((b) => void (b.method = v))}
      />

      <div className="field-grid">
        <SelectField
          label="Speakers to build"
          node="build"
          value={build.speakers}
          options={[1, 2, 3, 4, 5, 6, 8, 10, 12].map((n) => ({ value: n, label: String(n) }))}
          onChange={(v) => setBuild((b) => void (b.speakers = v))}
        />
        <NumberField
          label="Saw kerf"
          node="build"
          unit="mm"
          value={build.kerf}
          auto={method.kerf}
          onChange={(v) => setBuild((b) => (v === undefined ? delete b.kerf : (b.kerf = v)))}
        />
        <NumberField
          label="Edge trim per side"
          node="build"
          unit="mm"
          value={build.trim}
          auto={method.trim}
          onChange={(v) => setBuild((b) => (v === undefined ? delete b.trim : (b.trim = v)))}
        />
      </div>

      <section className="card">
        <h2>Sheets</h2>
        {build.sheets.length === 0 ? (
          <p className="muted small">
            No stock entered: the plan uses as many {cut.sheets[0]?.label} sheets as needed. Enter
            your sheets to know how many speakers they allow.
          </p>
        ) : (
          <table className="params">
            <thead>
              <tr>
                <th>Length (mm)</th>
                <th>Width (mm)</th>
                <th>Quantity</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {build.sheets.map((s, i) => (
                <tr key={i}>
                  {(['length', 'width', 'quantity'] as const).map((k) => (
                    <td key={k}>
                      <input
                        type="number"
                        aria-label={`Sheet ${i + 1} ${k}`}
                        defaultValue={k === 'quantity' ? s[k] : mm(s[k])}
                        onBlur={(e) => {
                          const n = Number(e.target.value);
                          if (!Number.isFinite(n) || n <= 0) return;
                          setBuild((b) => {
                            const sheet = b.sheets[i]!;
                            if (k === 'quantity') sheet.quantity = Math.round(n);
                            else sheet[k] = n / 1000;
                          });
                        }}
                      />
                    </td>
                  ))}
                  <td>
                    <button
                      type="button"
                      className="icon-button"
                      aria-label={`Remove sheet ${i + 1}`}
                      onClick={() => setBuild((b) => void b.sheets.splice(i, 1))}
                    >
                      ×
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        <div className="picker-actions">
          {(mat?.sheets ?? [[2440, 1220]]).map(([l, w]) => (
            <button
              key={`${l}x${w}`}
              type="button"
              className="chip"
              onClick={() =>
                setBuild(
                  (b) => void b.sheets.push({ length: l / 1000, width: w / 1000, quantity: 1 }),
                )
              }
            >
              + {l} × {w}
            </button>
          ))}
          <button
            type="button"
            className="chip"
            onClick={() =>
              setBuild((b) => void b.sheets.push({ length: 1.2, width: 0.6, quantity: 1 }))
            }
          >
            + other size
          </button>
        </div>
      </section>

      <Output id="cut-plan" className="card">
        <h2>Plan</h2>
        <dl className="facts">
          <dt>Sheets used</dt>
          <dd>{cut.plan.layouts.length}</dd>
          <dt>Waste</dt>
          <dd>{(cut.plan.waste * 100).toFixed(0)} %</dd>
          {Number.isFinite(cut.maxSpeakers) && (
            <>
              <dt>Speakers possible</dt>
              <dd>{cut.maxSpeakers} with these sheets</dd>
            </>
          )}
        </dl>
        {cut.warnings.map((w, i) => (
          <p key={i} className="notice notice-warning small">
            {w}
          </p>
        ))}
        <h3>Parts</h3>
        <table className="params">
          <tbody>
            {cut.parts.map((p) => (
              <tr key={p.id}>
                <th scope="row">{p.label}</th>
                <td>
                  {mm(p.length)} × {mm(p.width)} mm
                </td>
                <td>× {p.quantity}</td>
              </tr>
            ))}
          </tbody>
        </table>
        {cut.plan.layouts.map((l, i) => (
          <figure key={i} className="sheet">
            <div
              className="sheet-svg"
              // Generated by sheetSvg from numbers and fixed panel names (escaped).
              dangerouslySetInnerHTML={{ __html: sheetSvg(l, `Sheet ${i + 1}`) }}
            />
            <figcaption className="small muted">
              Sheet {i + 1}: {l.cuts.length} cuts. Cut order: trims first, then each cut in turn
              splits one piece in two.
            </figcaption>
            <details className="small">
              <summary>Cut order</summary>
              <ol>
                {l.cuts.map((c, k) => (
                  <li key={k}>
                    {c.direction === 'across' ? 'Across' : 'Along'} at {mm(c.at)} mm (from{' '}
                    {mm(c.from)} to {mm(c.to)} mm)
                  </li>
                ))}
              </ol>
            </details>
          </figure>
        ))}
      </Output>
    </div>
  );
}
