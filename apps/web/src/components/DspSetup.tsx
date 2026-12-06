import { useState } from 'react';
import { FAMILY_LABELS, biquad, type EqBand } from '@boxwright/engine';
import {
  WAY_LABELS,
  wiringOptions,
  type ChannelPlan,
  type CrossoverChoice,
  type ProjectResult,
  type SystemResult,
  type Verdict,
  type WayResult,
} from '@boxwright/project';
import { useApp } from '../lib/store.ts';

/**
 * Amplification of a multi-way speaker: what to type into each DSP output,
 * how the DSP, the amplifier channels, the passive networks and the drivers
 * are wired, and the other layouts (DESIGN.md, sections 10.9 and 10.18).
 */

export const EQ_TYPE_LABELS: Record<EqBand['type'], string> = {
  peak: 'Peak (PEQ)',
  lowShelf: 'Low shelf',
  highShelf: 'High shelf',
  highPass: 'High-pass',
  lowPass: 'Low-pass',
};

const signed = (x: number, unit = 'dB', digits = 1) =>
  `${x > 0 ? '+' : ''}${x.toFixed(digits)} ${unit}`;

/** Output (and amplifier channel) number of a channel of one speaker, 1-based. */
export const outputOf = (channel: number, side: 0 | 1, channels: number) =>
  side * channels + channel + 1;

export const driverName = (w: WayResult) =>
  w.driver ? `${w.driver.driver.brand} ${w.driver.driver.model}` : w.label;

/** Settings of one DSP output, in the order a DSP chain usually has them. */
export function DspChannelTable({
  channel,
  index,
  sys,
}: {
  channel: ChannelPlan;
  index: number;
  sys: SystemResult;
}) {
  const n = sys.channels.length;
  const dsp = channel.dsp!;
  const bands = dsp.eq;
  const source = sys.ways[channel.ways[0]!]!.source;
  return (
    <div className="measurements">
      <table className="params dsp-channel">
        <caption className="small">
          <strong>{channel.label}</strong>: DSP output {outputOf(index, 0, n)} (left) and{' '}
          {outputOf(index, 1, n)} (right), same settings
          {channel.passive ? ', into the passive crossover' : ''}
        </caption>
        <thead>
          <tr>
            <th scope="col">Block</th>
            <th scope="col">Type</th>
            <th scope="col">Frequency</th>
            <th scope="col">Gain</th>
            <th scope="col">Q / slope</th>
          </tr>
        </thead>
        <tbody>
          {dsp.highPass && (
            <tr>
              <th scope="row">Crossover</th>
              <td>High-pass, {FAMILY_LABELS[dsp.highPass.family]}</td>
              <td>{Math.round(dsp.highPass.freq)} Hz</td>
              <td>—</td>
              <td>{dsp.highPass.order * 6} dB/oct</td>
            </tr>
          )}
          {dsp.lowPass && (
            <tr>
              <th scope="row">Crossover</th>
              <td>Low-pass, {FAMILY_LABELS[dsp.lowPass.family]}</td>
              <td>{Math.round(dsp.lowPass.freq)} Hz</td>
              <td>—</td>
              <td>{dsp.lowPass.order * 6} dB/oct</td>
            </tr>
          )}
          {bands.map((b, k) => (
            <tr key={k}>
              <th scope="row">EQ {k + 1}</th>
              <td>{EQ_TYPE_LABELS[b.type]}</td>
              <td>{b.freq} Hz</td>
              <td>{signed(b.gain)}</td>
              <td>{b.q.toFixed(2)}</td>
            </tr>
          ))}
          <tr>
            <th scope="row">Gain</th>
            <td>Output level</td>
            <td>—</td>
            <td>{signed(dsp.gain)}</td>
            <td>—</td>
          </tr>
          <tr>
            <th scope="row">Delay</th>
            <td>Time alignment</td>
            <td>—</td>
            <td>{(dsp.delay * 1000).toFixed(3)} ms</td>
            <td>—</td>
          </tr>
          <tr>
            <th scope="row">Polarity</th>
            <td>{dsp.inverted ? 'Inverted (180°)' : 'Normal'}</td>
            <td>—</td>
            <td>—</td>
            <td>—</td>
          </tr>
        </tbody>
      </table>
      {bands.length === 0 && (
        <p className="small muted">
          No EQ band on this output: none made the sum closer to the expected curve
          {source === 'model'
            ? ' (with the model curve; an imported FRD gives the real peaks to correct)'
            : ''}
          .
        </p>
      )}
      {bands.length > 0 && (
        <details className="small">
          <summary>Biquad coefficients at 48 kHz (for DSPs that take raw coefficients)</summary>
          <p className="muted">
            y = b0·x + b1·x₁ + b2·x₂ − a1·y₁ − a2·y₂. SigmaStudio (ADAU1701) wants a1 and a2 with
            the opposite sign.
          </p>
          <table className="params mono">
            <thead>
              <tr>
                <th scope="col">EQ</th>
                <th scope="col">b0</th>
                <th scope="col">b1</th>
                <th scope="col">b2</th>
                <th scope="col">a1</th>
                <th scope="col">a2</th>
              </tr>
            </thead>
            <tbody>
              {bands.map((b, k) => {
                const q = biquad(b);
                return (
                  <tr key={k}>
                    <th scope="row">{k + 1}</th>
                    {[q.b0, q.b1, q.b2, q.a1, q.a2].map((v, j) => (
                      <td key={j}>{v.toFixed(8)}</td>
                    ))}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </details>
      )}
    </div>
  );
}

/** Every DSP output of the speaker, when there is a DSP. */
export function DspOutputs({ sys }: { sys: SystemResult }) {
  const withDsp = sys.channels.flatMap((c, i) => (c.dsp ? [{ c, i }] : []));
  if (!withDsp.length) return null;
  return (
    <section className="card">
      <h2>DSP outputs</h2>
      {withDsp.map(({ c, i }) => (
        <DspChannelTable key={c.label} channel={c} index={i} sys={sys} />
      ))}
    </section>
  );
}

/** The chain of the speakers: source → (DSP) → amplifier channels → (passive network) → drivers. */
export function Wiring({ sys, speakers }: { sys: SystemResult; speakers: number }) {
  const ways = sys.ways;
  const n = ways.length;
  const plan = sys.channels;
  const nCh = plan.length;
  const hasDsp = plan.some((c) => c.dsp);
  const sides = speakers >= 2 ? ([0, 1] as const) : ([0] as const);
  const rowH = 30;
  const height = sides.length * n * rowH + 40;
  const yWay = (side: number, way: number) => 30 + (side * n + way) * rowH + rowH / 2;
  const yCh = (side: number, c: ChannelPlan) =>
    (yWay(side, c.ways[0]!) + yWay(side, c.ways.at(-1)!)) / 2;
  const impedances = ways.map((w) => w.driver?.driver.electrical.zNominal?.value);
  const distinct = [...new Set(impedances.filter((z): z is number => !!z))];
  const xAmp = hasDsp ? 296 : 150;
  const xNet = 430;
  const sideName = (side: number) => (side ? 'Right' : sides.length > 1 ? 'Left' : 'Mono');

  return (
    <section className="card">
      <h2>Wiring</h2>
      <svg
        className="schematic wiring-schematic"
        viewBox={`0 0 640 ${height}`}
        role="img"
        aria-label="Wiring: source, DSP, amplifier channels, crossover, drivers"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.2"
      >
        <g fontSize="11" fill="currentColor" stroke="none">
          <text x={10} y={16}>
            Source
          </text>
          {hasDsp && (
            <text x={110} y={16}>
              DSP
            </text>
          )}
          <text x={xAmp + 4} y={16}>
            Amplifier
          </text>
          {plan.some((c) => c.passive) && (
            <text x={xNet} y={16}>
              Crossover
            </text>
          )}
          <text x={520} y={16}>
            Drivers
          </text>
        </g>
        <rect x={6} y={24} width={64} height={height - 34} rx={4} />
        {hasDsp && <rect x={106} y={24} width={120} height={height - 34} rx={4} />}
        <rect x={xAmp} y={24} width={110} height={height - 34} rx={4} />
        {sides.map((side) => {
          const inY = 30 + side * n * rowH + (n * rowH) / 2;
          return (
            <g key={side}>
              <text x={14} y={inY + 3} fontSize="10" fill="currentColor" stroke="none">
                {sideName(side)}
              </text>
              <path d={`M70 ${inY} H${hasDsp ? 106 : xAmp}`} />
              {plan.map((c, k) => {
                const y = yCh(side, c);
                const out = outputOf(k, side, nCh);
                return (
                  <g key={c.label}>
                    {hasDsp && (
                      <>
                        <path d={`M112 ${inY} L188 ${y}`} strokeDasharray="3 2" opacity="0.6" />
                        <text x={194} y={y + 3} fontSize="10" fill="currentColor" stroke="none">
                          {c.dsp ? `Out ${out}` : 'Through'}
                        </text>
                        <path d={`M226 ${y} H${xAmp}`} />
                      </>
                    )}
                    <text x={xAmp + 6} y={y + 3} fontSize="10" fill="currentColor" stroke="none">
                      Ch {out}
                    </text>
                    {c.passive ? (
                      <>
                        <path d={`M${xAmp + 110} ${y} H${xNet}`} />
                        <rect
                          x={xNet}
                          y={yWay(side, c.ways[0]!) - 11}
                          width={60}
                          height={yWay(side, c.ways.at(-1)!) - yWay(side, c.ways[0]!) + 22}
                          rx={3}
                        />
                        {c.ways.map((i) => (
                          <path key={i} d={`M${xNet + 60} ${yWay(side, i)} H510`} />
                        ))}
                      </>
                    ) : (
                      <path d={`M${xAmp + 110} ${y} H510`} />
                    )}
                  </g>
                );
              })}
              {ways.map((w, i) => {
                const y = yWay(side, i);
                return (
                  <g key={w.id}>
                    <circle cx={520} cy={y} r={9} />
                    <text x={534} y={y + 3} fontSize="10" fill="currentColor" stroke="none">
                      {side ? 'R' : sides.length > 1 ? 'L' : ''} {WAY_LABELS[w.id]}
                      {impedances[i] ? ` ${impedances[i]} Ω` : ''}
                    </text>
                  </g>
                );
              })}
            </g>
          );
        })}
      </svg>
      <table className="params">
        <thead>
          <tr>
            <th scope="col">{hasDsp ? 'DSP output / amp channel' : 'Amp channel'}</th>
            <th scope="col">Speaker</th>
            <th scope="col">Drives</th>
            <th scope="col">Through</th>
          </tr>
        </thead>
        <tbody>
          {sides.flatMap((side) =>
            plan.map((c, k) => (
              <tr key={`${side}-${c.label}`}>
                <th scope="row">{outputOf(k, side, nCh)}</th>
                <td>{sideName(side)}</td>
                <td>
                  {c.ways
                    .map((i) => `${WAY_LABELS[ways[i]!.id]} (${driverName(ways[i]!)})`)
                    .join(', ')}
                </td>
                <td>{c.passive ? 'Passive crossover' : 'Straight to the driver'}</td>
              </tr>
            )),
          )}
        </tbody>
      </table>
      <ol className="small">
        <li>
          Source (streamer, DAC, phone…) into the {hasDsp ? 'DSP' : 'amplifier'} inputs
          {sides.length > 1 ? ': left and right' : ''}.
        </li>
        {hasDsp && (
          <li>
            In the DSP, route each input to {nCh} output{nCh > 1 ? 's' : ''} and set each output as
            in the DSP outputs card. Start with the volume low.
          </li>
        )}
        <li>
          {nCh * sides.length} amplifier channel{nCh * sides.length > 1 ? 's' : ''} in all.{' '}
          {plan.some((c) => c.passive)
            ? 'A channel that drives several drivers goes to the crossover board, whose outputs go to each driver (+ to +, unless the crossover card says a driver is wired inverted).'
            : 'Each channel straight to one driver: no passive part between them.'}
        </li>
        {plan.some((c) => !c.passive && c.ways.some((i) => ways[i]!.id !== 'main')) && (
          <li>
            Check before playing loud: a tweeter on its own channel must never get the full-range
            signal (a missing high-pass can destroy it in seconds). Turn the DSP on before the
            amplifier, off after.
          </li>
        )}
      </ol>
      {distinct.length > 1 && (
        <p className="small">
          <strong>Drivers of different impedances</strong> ({distinct.join(' Ω and ')} Ω) are fine.{' '}
          {plan.some((c) => !c.passive)
            ? 'On its own channel a driver needs only an amplifier rated for its impedance; the levels come from the DSP gains. '
            : ''}
          {plan.some((c) => c.passive)
            ? "Through the passive crossover, each network is computed on its driver's real impedance; the speaker's rating is set by its lowest point (Impedance tab), and the levels come from the L-pads."
            : ''}
        </p>
      )}
    </section>
  );
}

const VERDICT_CLASS: Record<Verdict, string> = {
  possible: 'ok',
  conditional: 'warn',
  'not possible': 'bad',
  'not applicable': 'muted',
};

/** Every way to wire the speaker, with what it costs and whether it fits. */
export function WiringOptions({ result }: { result: ProjectResult }) {
  const project = useApp((s) => s.project);
  const update = useApp((s) => s.update);
  const [open, setOpen] = useState(false);
  const options = wiringOptions(project, result);
  if (!options.length) return null;
  return (
    <section className="card">
      <h2>Wiring options</h2>
      <p className="small muted">
        How many DSP outputs and amplifier channels each layout takes, and whether it suits these
        drivers. Layouts with a Use button are computed by Boxwright.
      </p>
      <table className="params wiring-options">
        <thead>
          <tr>
            <th scope="col">Layout</th>
            <th scope="col">Verdict</th>
            <th scope="col">Channels / speaker</th>
            <th scope="col">DSP outputs</th>
            <th scope="col" />
          </tr>
        </thead>
        <tbody>
          {options
            .filter((o) => open || o.verdict !== 'not applicable')
            .map((o) => (
              <tr key={o.id}>
                <th scope="row">
                  <details>
                    <summary>{o.title}</summary>
                    <p className="small">{o.why}</p>
                    {o.hardware && <p className="small muted">{o.hardware}</p>}
                    {o.pros.length > 0 && (
                      <ul className="small">
                        {o.pros.map((p) => (
                          <li key={p}>+ {p}</li>
                        ))}
                        {o.cons.map((p) => (
                          <li key={p}>− {p}</li>
                        ))}
                      </ul>
                    )}
                  </details>
                </th>
                <td className={`verdict ${VERDICT_CLASS[o.verdict]}`}>{o.verdict}</td>
                <td>{o.channels ?? '—'}</td>
                <td>{o.dspOutputs ?? '—'}</td>
                <td>
                  {o.current ? (
                    <span className="small muted">current</span>
                  ) : (
                    o.apply && (
                      <button
                        type="button"
                        className="link-button"
                        onClick={() =>
                          update((p) => {
                            const c: CrossoverChoice = structuredClone(
                              p.crossover ?? { mode: 'active', points: [] },
                            );
                            Object.assign(c, o.apply);
                            if (!c.dspEq) delete c.dspEq;
                            if (!c.biamp) delete c.biamp;
                            c.points = c.points.map((x) => ({
                              ...(x.freq ? { freq: x.freq } : {}),
                              ...(x.family ? { family: x.family } : {}),
                            }));
                            p.crossover = c;
                          })
                        }
                      >
                        Use
                      </button>
                    )
                  )}
                </td>
              </tr>
            ))}
        </tbody>
      </table>
      <button type="button" className="link-button small" onClick={() => setOpen(!open)}>
        {open ? 'Hide the layouts that do not apply' : 'Show the layouts that do not apply'}
      </button>
    </section>
  );
}
