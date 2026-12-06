import { useState } from 'react';
import {
  amplifierPower,
  compareAmplifiers,
  type AmpOption,
  type ProjectResult,
} from '@boxwright/project';
import { NumberField } from './fields.tsx';
import { material } from '../lib/materials.ts';
import { useApp } from '../lib/store.ts';

const watts = (w: number) => (w < 10 ? `${w.toFixed(1)} W` : `${Math.round(w)} W`);

/** Amplifier power for the target level (DESIGN.md, section 10.17). */
export function AmplifierCard({ result }: { result: ProjectResult }) {
  const project = useApp((s) => s.project);
  const update = useApp((s) => s.update);
  const [options, setOptions] = useState<AmpOption[]>();
  const amp = amplifierPower(project, result);
  if (!amp) return null;
  const indoor = project.context.environment !== 'outdoor';
  const perSpeaker =
    amp.kind === 'active'
      ? `${amp.channels.length} channels per speaker`
      : 'one channel per speaker';

  return (
    <section className="card">
      <h2>Amplifier power</h2>
      <p className="small">
        For {Math.round(amp.spl)} dB average at the listener (
        {amp.speakers >= 2 ? 'the pair' : 'one speaker'} at {amp.distance} m
        {indoor ? ', with the room' : ', outdoors'}), music peaks {amp.headroom} dB above that, and
        a speaker sensitivity of {amp.sensitivity.toFixed(1)} dB at 2.83 V / 1 m as built:{' '}
        {perSpeaker}.
      </p>
      <NumberField
        label="Level at listening position"
        node="targets"
        unit="dB"
        value={project.targets.spl}
        auto={Math.round(result.targets.spl)}
        onChange={(v) =>
          update((p) => {
            if (v === undefined) delete p.targets.spl;
            else p.targets.spl = v;
          })
        }
      />
      <table className="params">
        <thead>
          <tr>
            <th scope="col">Channel</th>
            <th scope="col">Load</th>
            <th scope="col">Average</th>
            <th scope="col">Peaks</th>
            <th scope="col">Amplifier to look for</th>
            <th scope="col">Driver rating</th>
          </tr>
        </thead>
        <tbody>
          {amp.channels.map((c) => (
            <tr key={c.label}>
              <th scope="row">{c.label}</th>
              <td>
                {c.impedance} Ω{c.minImpedance ? ` (min ${c.minImpedance.toFixed(1)} Ω)` : ''}
              </td>
              <td>
                {watts(c.average)} ({c.voltage.toFixed(1)} V)
              </td>
              <td>{watts(c.peak)}</td>
              <td>
                <strong>
                  {c.recommended} W into {c.impedance} Ω
                </strong>
                {c.limitedByDriver ? ' (2 × the driver rating: the peaks asked are beyond it)' : ''}
              </td>
              <td>
                {c.driverRms ? `${c.driverRms} W RMS` : '—'}
                {c.thermalLimit !== undefined
                  ? `, about ${Math.round(c.thermalLimit)} dB at most`
                  : ''}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {amp.notes.map((n, i) => (
        <p key={i} className="notice small">
          {n}
        </p>
      ))}
      <p className="small muted">
        Average: what the target level takes continuously; peaks: what the amplifier must deliver
        without clipping. An amplifier between the average and about twice the driver rating is
        right: more only adds headroom the driver cannot use, and a clipping amplifier is more
        dangerous for a tweeter than a large one.
        {amp.kind === 'active' &&
          ' The tweeter figure is a worst case (a peak at full level in its band): real music puts far less energy there.'}
        {amp.kind !== 'active' &&
          ' A passive network turns part of the power into heat: its losses are in the lower sensitivity.'}
      </p>
      <button
        type="button"
        className="button"
        onClick={() => setOptions(compareAmplifiers(project, (id) => material(id)?.density))}
      >
        {(project.ways ?? []).length
          ? 'Compare active and passive'
          : 'Compare no filter, DSP and passive filter'}
      </button>
      {options && (
        <table className="params">
          <thead>
            <tr>
              <th scope="col">Filtering</th>
              <th scope="col">Sensitivity</th>
              <th scope="col">Per channel</th>
              <th scope="col">
                Channels ({amp.speakers} speaker{amp.speakers > 1 ? 's' : ''})
              </th>
              <th scope="col">Total</th>
            </tr>
          </thead>
          <tbody>
            {options.map((o) => (
              <tr key={o.label}>
                <th scope="row">{o.label}</th>
                <td>{o.power.sensitivity.toFixed(1)} dB</td>
                <td>
                  {o.power.channels
                    .map((c) => `${c.label} ${c.recommended} W / ${c.impedance} Ω`)
                    .join(', ')}
                </td>
                <td>{o.channels}</td>
                <td>{o.total} W</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </section>
  );
}
