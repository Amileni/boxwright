import type { Dimensions } from '@boxwright/geometry';
import type { ProjectResult } from '@boxwright/project';
import { BoxDrawing } from '../components/BoxDrawing.tsx';
import { Choice, NumberField, SelectField } from '../components/fields.tsx';
import { Output } from '../components/influence.tsx';
import { hz, litres, mm } from '../lib/format.ts';
import { MATERIALS, material } from '../lib/materials.ts';
import { useApp } from '../lib/store.ts';
import { FACE_OPTIONS } from './LoadingStep.tsx';
import { FormatWarning } from '../components/FormatWarning.tsx';

const PRESETS: { id: string; label: string; ratios: Dimensions }[] = [
  { id: 'golden', label: 'Golden ratio', ratios: { width: 0.62, height: 1.62, depth: 1 } },
  { id: 'bookshelf', label: 'Bookshelf', ratios: { width: 0.75, height: 1.25, depth: 1 } },
  { id: 'tower', label: 'Tower', ratios: { width: 0.6, height: 2.6, depth: 1 } },
  { id: 'wide', label: 'Wide (portable)', ratios: { width: 1.8, height: 0.8, depth: 0.7 } },
];

const same = (a: Dimensions, b: Dimensions) =>
  Math.abs(a.width - b.width) < 1e-6 &&
  Math.abs(a.height - b.height) < 1e-6 &&
  Math.abs(a.depth - b.depth) < 1e-6;

export function EnclosureStep({ result }: { result: ProjectResult }) {
  const project = useApp((s) => s.project);
  const update = useApp((s) => s.update);
  const box = result.box;
  const encl = project.enclosure;
  const mat = material(encl.materialId);
  const preset = PRESETS.find((p) => same(p.ratios, encl.ratios))?.id ?? 'custom';
  const load = result.selected?.load;
  const estimated = Object.values(result.driver?.driver.mechanical ?? {}).some(
    (s) => s?.status === 'estimated',
  );

  if (!box || !load) {
    return (
      <div className="step-body">
        <p className="notice">Choose a driver and a loading first.</p>
      </div>
    );
  }

  return (
    <div className="step-body">
      <FormatWarning result={result} />
      <p className="lead">
        Rectangular box sized for {litres(load.vb)} net. Right click a panel in the 3D view to see
        through it.
      </p>

      <div className="field-grid">
        <SelectField
          label="Material"
          node="enclosure"
          value={encl.materialId}
          placeholder="Choose a material…"
          options={MATERIALS.map((m) => ({ value: m.id, label: `${m.name} (${m.cost} cost)` }))}
          onChange={(id) =>
            update((p) => {
              p.enclosure.materialId = id;
              const m = material(id);
              const t = p.enclosure.thickness;
              if (m && (t === undefined || !m.thicknesses.includes(Math.round(t * 1000)))) {
                p.enclosure.thickness =
                  (m.thicknesses.find((x) => x >= 18) ?? m.thicknesses.at(-1)!) / 1000;
              }
            })
          }
        />
        <SelectField
          label="Thickness"
          node="enclosure"
          value={encl.thickness === undefined ? undefined : Math.round(encl.thickness * 1000)}
          placeholder="Choose…"
          options={(mat?.thicknesses ?? [12, 15, 16, 18, 19, 22]).map((t) => ({
            value: t,
            label: `${t} mm`,
          }))}
          onChange={(t) => update((p) => void (p.enclosure.thickness = t / 1000))}
        />
      </div>
      {mat && <p className="muted small">{mat.notes}</p>}

      <Choice
        label="Proportions"
        node="enclosure"
        value={preset}
        options={[
          ...PRESETS.map((p) => ({ value: p.id, label: p.label })),
          { value: 'custom', label: 'Custom' },
        ]}
        onChange={(id) =>
          update((p) => {
            const found = PRESETS.find((x) => x.id === id);
            if (found) p.enclosure.ratios = { ...found.ratios };
          })
        }
      />
      {preset === 'custom' && (
        <div className="field-row">
          {(['width', 'height', 'depth'] as const).map((k) => (
            <NumberField
              key={k}
              label={`Ratio ${k}`}
              node="enclosure"
              unit="ratio"
              value={encl.ratios[k]}
              onChange={(v) => update((p) => void (v && (p.enclosure.ratios[k] = v)))}
            />
          ))}
        </div>
      )}

      <div className="field-grid">
        <SelectField
          label="Joints"
          node="enclosure"
          value={encl.joinery ?? 'butt'}
          options={[
            { value: 'butt', label: 'Butt joints (simple)' },
            { value: 'mitre', label: 'Mitre joints (45°)' },
          ]}
          onChange={(v) => update((p) => void (p.enclosure.joinery = v))}
        />
        <SelectField
          label="Front edges"
          node="enclosure"
          value={Math.round((encl.edgeRadius ?? 0) * 1000)}
          options={[
            { value: 0, label: 'Sharp' },
            { value: 6, label: 'Rounded 6 mm' },
            { value: 12, label: 'Rounded 12 mm' },
            { value: 20, label: 'Rounded 20 mm' },
          ]}
          onChange={(v) => update((p) => void (p.enclosure.edgeRadius = v / 1000))}
        />
        <NumberField
          label="Driver offset, right"
          node="enclosure"
          unit="mm"
          min={-1000}
          value={encl.driverOffset?.x}
          auto={0}
          onChange={(v) =>
            update((p) => {
              p.enclosure.driverOffset = { x: v ?? 0, y: p.enclosure.driverOffset?.y ?? 0 };
            })
          }
          hint="Off-centre spreads the diffraction."
        />
        <NumberField
          label="Driver offset, down"
          node="enclosure"
          unit="mm"
          min={-1000}
          value={encl.driverOffset?.y}
          auto={0}
          onChange={(v) =>
            update((p) => {
              p.enclosure.driverOffset = { x: p.enclosure.driverOffset?.x ?? 0, y: v ?? 0 };
            })
          }
        />
      </div>

      <details className="locks">
        <summary>Fix an outside dimension</summary>
        <p className="muted small">The other dimensions adapt to keep the volume.</p>
        <div className="field-row">
          {(['width', 'height', 'depth'] as const).map((k) => (
            <NumberField
              key={k}
              label={`${k[0]!.toUpperCase()}${k.slice(1)}`}
              node="enclosure"
              unit="mm"
              value={encl.locked[k]}
              onChange={(v) =>
                update((p) =>
                  v === undefined ? delete p.enclosure.locked[k] : (p.enclosure.locked[k] = v),
                )
              }
            />
          ))}
        </div>
      </details>

      {load.kind === 'passive-radiator' && (
        <Choice
          label="Radiator position"
          node="enclosure"
          value={project.load.radiatorFace}
          options={FACE_OPTIONS}
          onChange={(v) => update((p) => void (p.load.radiatorFace = v))}
        />
      )}

      <Output id="dimensions" className="card dims">
        <div className="dims-grid">
          <BoxDrawing
            box={box}
            driverOuter={result.driver?.driver.mechanical.outerDiameter?.value ?? 0.1}
            {...(load.kind === 'vented'
              ? { port: { diameter: load.port.diameter, count: load.port.count } }
              : {})}
            {...(load.kind === 'passive-radiator'
              ? { radiatorFace: project.load.radiatorFace, radiatorCount: load.radiator.count }
              : {})}
          />
          <dl className="facts">
            <dt>Outside (W × H × D)</dt>
            <dd>
              {mm(box.external.width)} × {mm(box.external.height)} × {mm(box.external.depth)}
            </dd>
            <dt>Inside</dt>
            <dd>
              {mm(box.internal.width)} × {mm(box.internal.height)} × {mm(box.internal.depth)}
            </dd>
            <dt>Gross / net volume</dt>
            <dd>
              {litres(box.grossVolume)} / {litres(box.netVolume)}
            </dd>
            <dt>Taken by parts</dt>
            <dd>
              driver {litres(box.displaced.driver)}
              {box.displaced.port > 0 && `, port ${litres(box.displaced.port)}`}
              {box.displaced.radiator > 0 && `, radiator ${litres(box.displaced.radiator)}`}
              {box.displaced.extra > 0 && `, electronics ${litres(box.displaced.extra)}`}
            </dd>
            <dt>Baffle step</dt>
            <dd>≈ {hz(box.baffleStep)}</dd>
            {box.portFit && (
              <>
                <dt>Port</dt>
                <dd className={box.portFit === 'too-long' ? 'danger' : ''}>
                  {result.portRoutes?.[0]
                    ? result.portRoutes[0].fits
                      ? `3D-printed, ${result.portRoutes[0].kind === 'straight' ? 'straight' : result.portRoutes[0].kind === 'L' ? 'one bend' : 'two bends'} (STL in Export)`
                      : '3D-printed, does not fit'
                    : box.portFit === 'straight'
                      ? 'fits straight'
                      : box.portFit === 'needs-bend'
                        ? 'needs an elbow (or a 3D-printed port)'
                        : 'does not fit'}
                </dd>
              </>
            )}
            {box.feetHeight !== undefined && (
              <>
                <dt>Feet height</dt>
                <dd>at least {mm(box.feetHeight)}</dd>
              </>
            )}
            {load.kind === 'passive-radiator' && project.load.radiatorFace === 'rear' && (
              <>
                <dt>Wall distance</dt>
                <dd>
                  at least{' '}
                  {mm(Math.sqrt(load.radiator.sd / Math.PI) / 2 + (load.radiator.xmax ?? 0))} behind
                  the box
                </dd>
              </>
            )}
            {box.mass !== undefined && (
              <>
                <dt>Panels mass</dt>
                <dd>≈ {box.mass.toFixed(1)} kg</dd>
              </>
            )}
          </dl>
        </div>
        {box.warnings.map((w, i) => (
          <p key={i} className="notice notice-warning small">
            {w}
          </p>
        ))}
        {estimated && (
          <p className="notice notice-info small">
            Some driver dimensions are estimated from its size. Confirm them in step 2 before
            cutting.
          </p>
        )}
      </Output>
    </div>
  );
}
