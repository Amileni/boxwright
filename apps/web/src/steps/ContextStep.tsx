import {
  FORMATS,
  contextTargets,
  formatOf,
  type FormatId,
  type ProjectResult,
} from '@boxwright/project';
import type { Priority } from '@boxwright/engine';
import { Choice, NumberField, SelectField } from '../components/fields.tsx';
import { useApp } from '../lib/store.ts';

export function ContextStep({ result }: { result: ProjectResult }) {
  const project = useApp((s) => s.project);
  const update = useApp((s) => s.update);
  const c = project.context;
  const auto = contextTargets(c);
  const t = project.targets;

  return (
    <div className="step-body">
      <p className="lead">
        Describe where and how the speaker will be used. Boxwright turns this into targets you can
        fine-tune.
      </p>

      <Choice<FormatId>
        label="Format"
        node="context"
        value={c.format}
        options={FORMATS.map((f) => ({
          value: f.id,
          label: f.label,
          detail: f.volume
            ? `${volumeRange(f.volume)} · e.g. ${f.examples.join(' to ')}`
            : f.detail,
        }))}
        onChange={(v) =>
          update((p) => {
            p.context.format = v;
            const f = formatOf(v);
            if (!f) return;
            // The format also sets the box proportions and the radiator position.
            p.enclosure.ratios = { ...f.ratios };
            p.load.radiatorFace = f.radiatorFace;
            if (p.enclosure.thickness === undefined) p.enclosure.thickness = f.thickness;
          })
        }
      />

      <Choice
        label="Environment"
        node="context"
        value={c.environment}
        options={[
          { value: 'indoor', label: 'Indoor', detail: 'Room gain helps the bass' },
          { value: 'outdoor', label: 'Outdoor', detail: 'No walls: more power needed' },
        ]}
        onChange={(v) => update((p) => void (p.context.environment = v))}
      />

      {c.environment !== 'outdoor' && (
        <Choice
          label="Room size"
          node="context"
          value={c.roomSize}
          options={[
            { value: 'small', label: 'Small', detail: 'Bedroom, office' },
            { value: 'large', label: 'Large', detail: 'Living room, hall' },
            { value: 'custom', label: 'Exact size', detail: 'Enter dimensions' },
          ]}
          onChange={(v) =>
            update((p) => {
              p.context.roomSize = v;
              if (v === 'custom' && !p.context.room)
                p.context.room = { width: 4, height: 2.5, depth: 5 };
            })
          }
        />
      )}

      {c.environment !== 'outdoor' && c.roomSize === 'custom' && c.room && (
        <div className="field-row">
          {(['width', 'depth', 'height'] as const).map((k) => (
            <NumberField
              key={k}
              label={`Room ${k}`}
              node="context"
              unit="m"
              value={c.room![k]}
              onChange={(v) =>
                update((p) => void (v !== undefined && p.context.room && (p.context.room[k] = v)))
              }
            />
          ))}
        </div>
      )}

      <Choice
        label="Listening"
        node="context"
        value={c.listening}
        options={[
          { value: 'quiet', label: 'Quiet music', detail: 'Background, detail, comfort' },
          { value: 'party', label: 'Party', detail: 'Loud, dancing, bass first' },
        ]}
        onChange={(v) => update((p) => void (p.context.listening = v))}
      />

      <details className="targets" open>
        <summary>Targets</summary>
        <p className="muted small">
          Leave a field empty to use the value suggested by the context.
        </p>
        <div className="field-grid">
          <NumberField
            label="Lowest frequency"
            node="targets"
            unit="Hz"
            value={t.fLow}
            auto={auto.fLow}
            onChange={(v) => update((p) => setOrDelete(p.targets, 'fLow', v))}
          />
          <NumberField
            label="Level at listening position"
            node="targets"
            unit="dB"
            value={t.spl}
            auto={auto.spl}
            onChange={(v) => update((p) => setOrDelete(p.targets, 'spl', v))}
          />
          <NumberField
            label="Amplifier power per driver"
            node="targets"
            unit="W"
            value={t.power}
            auto={auto.power}
            onChange={(v) => update((p) => setOrDelete(p.targets, 'power', v))}
          />
          <NumberField
            label="Maximum box volume"
            node="targets"
            unit="L"
            value={t.maxVolume}
            auto={auto.maxVolume}
            onChange={(v) => update((p) => setOrDelete(p.targets, 'maxVolume', v))}
          />
        </div>
        <SelectField<number>
          label="Speaker impedance"
          node="targets"
          value={t.impedance ?? 0}
          options={[
            {
              value: 0,
              label: `Same as the main driver${project.driver?.electrical.zNominal ? ` (${project.driver.electrical.zNominal.value} Ω)` : ''}`,
            },
            { value: 4, label: '4 Ω' },
            { value: 6, label: '6 Ω' },
            { value: 8, label: '8 Ω' },
          ]}
          onChange={(v) => update((p) => setOrDelete(p.targets, 'impedance', v || undefined))}
        />
        <p className="small muted">
          With a passive crossover the finished speaker stays at 80 % of it or more (the IEC rule
          for a rated impedance), so an amplifier rated for it can drive it.
        </p>
        <Choice<Priority>
          label="Priority"
          node="targets"
          value={t.priority ?? result.targets.priority}
          options={[
            { value: 'extension', label: 'Deep bass' },
            { value: 'output', label: 'Loudness' },
            { value: 'compact', label: 'Compact box' },
          ]}
          onChange={(v) => update((p) => void (p.targets.priority = v))}
        />
      </details>
    </div>
  );
}

function setOrDelete<T extends object, K extends keyof T>(obj: T, key: K, value: T[K] | undefined) {
  if (value === undefined) delete obj[key];
  else obj[key] = value;
}

function volumeRange([lo, hi]: [number, number]): string {
  const l = (v: number) => String(Math.round(v * 1000));
  return `${l(lo)}–${l(hi)} L`;
}
