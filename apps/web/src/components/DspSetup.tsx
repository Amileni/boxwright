import { FAMILY_LABELS, biquad, type EqBand } from '@boxwright/engine';
import { WAY_LABELS, type SystemResult, type WayResult } from '@boxwright/project';

/**
 * Active crossover: what to type into each DSP output, and how the DSP, the
 * amplifier channels and the drivers are wired (DESIGN.md, section 10.9).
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

/** Lowest channel number of each way for the left speaker, 1-based. */
export const outputOf = (way: number, side: 0 | 1, ways: number) => side * ways + way + 1;

export const driverName = (w: WayResult) =>
  w.driver ? `${w.driver.driver.brand} ${w.driver.driver.model}` : w.label;

/** Settings of one DSP output, in the order a DSP chain usually has them. */
export function DspChannelTable({
  way,
  index,
  sys,
}: {
  way: WayResult;
  index: number;
  sys: SystemResult;
}) {
  const n = sys.ways.length;
  const bands = way.eq ?? [];
  return (
    <>
      <table className="params dsp-channel">
        <caption className="small">
          DSP output {outputOf(index, 0, n)} (left) and {outputOf(index, 1, n)} (right): same
          settings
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
          {way.highPass && (
            <tr>
              <th scope="row">Crossover</th>
              <td>High-pass, {FAMILY_LABELS[way.highPass.family]}</td>
              <td>{Math.round(way.highPass.freq)} Hz</td>
              <td>—</td>
              <td>{way.highPass.order * 6} dB/oct</td>
            </tr>
          )}
          {way.lowPass && (
            <tr>
              <th scope="row">Crossover</th>
              <td>Low-pass, {FAMILY_LABELS[way.lowPass.family]}</td>
              <td>{Math.round(way.lowPass.freq)} Hz</td>
              <td>—</td>
              <td>{way.lowPass.order * 6} dB/oct</td>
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
            <td>{signed(way.gain)}</td>
            <td>—</td>
          </tr>
          <tr>
            <th scope="row">Delay</th>
            <td>Time alignment</td>
            <td>—</td>
            <td>{(way.delay * 1000).toFixed(3)} ms</td>
            <td>—</td>
          </tr>
          <tr>
            <th scope="row">Polarity</th>
            <td>{way.inverted ? 'Inverted (180°)' : 'Normal'}</td>
            <td>—</td>
            <td>—</td>
            <td>—</td>
          </tr>
        </tbody>
      </table>
      {bands.length === 0 && (
        <p className="small muted">
          No EQ band on this output: none made the sum closer to the expected curve
          {way.source === 'model'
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
    </>
  );
}

/** The chain of one active speaker pair: source → DSP → amplifier channels → drivers. */
export function ActiveWiring({ sys, speakers }: { sys: SystemResult; speakers: number }) {
  const ways = sys.ways;
  const n = ways.length;
  const sides = speakers >= 2 ? ([0, 1] as const) : ([0] as const);
  const channels = sides.length * n;
  const rowH = 30;
  const height = channels * rowH + 40;
  const yOf = (side: number, way: number) => 30 + (side * n + way) * rowH + rowH / 2;
  const impedances = ways.map((w) => w.driver?.driver.electrical.zNominal?.value);
  const distinct = new Set(impedances.filter(Boolean));
  const lowest = Math.min(...impedances.filter((z): z is number => !!z));

  return (
    <section className="card">
      <h2>Wiring (active)</h2>
      <svg
        className="schematic wiring-schematic"
        viewBox={`0 0 640 ${height}`}
        role="img"
        aria-label="Active speaker wiring: source, DSP, amplifier channels, drivers"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.2"
      >
        <g fontSize="11" fill="currentColor" stroke="none">
          <text x={10} y={16}>
            Source
          </text>
          <text x={110} y={16}>
            DSP
          </text>
          <text x={300} y={16}>
            Amplifier
          </text>
          <text x={470} y={16}>
            Drivers
          </text>
        </g>
        {/* Source */}
        <rect x={6} y={24} width={64} height={height - 34} rx={4} />
        {sides.map((side) => {
          const y = 30 + side * n * rowH + (n * rowH) / 2;
          return (
            <g key={side}>
              <text x={14} y={y + 3} fontSize="10" fill="currentColor" stroke="none">
                {side ? 'Right' : sides.length > 1 ? 'Left' : 'Mono'}
              </text>
              <path d={`M70 ${y} H106`} />
            </g>
          );
        })}
        {/* DSP */}
        <rect x={106} y={24} width={120} height={height - 34} rx={4} />
        {/* Amplifier */}
        <rect x={296} y={24} width={110} height={height - 34} rx={4} />
        {sides.map((side) =>
          ways.map((w, i) => {
            const y = yOf(side, i);
            const inY = 30 + side * n * rowH + (n * rowH) / 2;
            const z = impedances[i];
            return (
              <g key={`${side}-${w.id}`}>
                <path d={`M112 ${inY} L188 ${y}`} strokeDasharray="3 2" opacity="0.6" />
                <text x={194} y={y + 3} fontSize="10" fill="currentColor" stroke="none">
                  Out {outputOf(i, side, n)}
                </text>
                <path d={`M226 ${y} H296`} />
                <text x={302} y={y + 3} fontSize="10" fill="currentColor" stroke="none">
                  Ch {outputOf(i, side, n)}
                  {z ? ` · ${z} Ω load` : ''}
                </text>
                <path d={`M406 ${y} H462`} />
                <circle cx={472} cy={y} r={9} />
                <text x={488} y={y + 3} fontSize="10" fill="currentColor" stroke="none">
                  {side ? 'R' : sides.length > 1 ? 'L' : ''} {WAY_LABELS[w.id]} {z ? `${z} Ω` : ''}
                </text>
              </g>
            );
          }),
        )}
      </svg>
      <table className="params">
        <thead>
          <tr>
            <th scope="col">DSP output / amp channel</th>
            <th scope="col">Speaker</th>
            <th scope="col">Way</th>
            <th scope="col">Driver</th>
            <th scope="col">Impedance</th>
            <th scope="col">Amp channel</th>
          </tr>
        </thead>
        <tbody>
          {sides.flatMap((side) =>
            ways.map((w, i) => {
              const z = impedances[i];
              const p = w.driver?.driver.electrical.powerRms?.value;
              return (
                <tr key={`${side}-${w.id}`}>
                  <th scope="row">{outputOf(i, side, n)}</th>
                  <td>{side ? 'Right' : sides.length > 1 ? 'Left' : '—'}</td>
                  <td>{WAY_LABELS[w.id]}</td>
                  <td>{driverName(w)}</td>
                  <td>{z ? `${z} Ω` : '—'}</td>
                  <td>
                    {z ? `stable at ${z} Ω` : 'check the driver impedance'}
                    {p ? `, up to about ${p} W` : ''}
                  </td>
                </tr>
              );
            }),
          )}
        </tbody>
      </table>
      <ol className="small">
        <li>
          Source (streamer, DAC, phone…) into the DSP inputs
          {sides.length > 1 ? ': left and right' : ''}.
        </li>
        <li>
          In the DSP, route each input to {n} outputs and set each output as in its table above
          (crossover, EQ, gain, delay, polarity). Start with the volume low.
        </li>
        <li>
          Each DSP output into its own amplifier channel ({channels} channels
          {sides.length > 1 ? ' for the pair' : ''}), each channel straight to one driver: no
          passive part between them.
        </li>
        <li>
          Check before playing loud: a tweeter must never get the full-range signal (a missing
          high-pass can destroy it in seconds). Turn the DSP on before the amplifier, off after.
        </li>
      </ol>
      <p className="small">
        <strong>Drivers of different impedances</strong> are fine here: each amplifier channel only
        sees its own driver, so a{' '}
        {distinct.size > 1 ? `${[...distinct].join(' Ω and ')} Ω` : '4 Ω and 8 Ω'} mix needs no
        correction. Check two things: every channel must be rated for its driver's impedance (with
        one multichannel amplifier, take one rated for{' '}
        {Number.isFinite(lowest) ? `${lowest} Ω` : 'the lowest impedance'}), and the level is set by
        the DSP gains, not by the impedance. At the same voltage a 4 Ω driver draws twice the power
        of an 8 Ω one; the gains above already include the sensitivity of each driver.
      </p>
    </section>
  );
}
