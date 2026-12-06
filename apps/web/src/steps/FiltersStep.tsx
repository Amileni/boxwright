import { eqText, portPipeResonance, type EqBand } from '@boxwright/engine';
import {
  DEFAULT_FILTERS,
  speakerImpedance,
  targetImpedance,
  ELECTRONICS_VOLUME,
  type FilterChoice,
  type FilterResult,
  type ProjectResult,
} from '@boxwright/project';
import { AmplifierCard } from '../components/AmplifierCard.tsx';
import { CrossoverPanel } from '../components/CrossoverPanel.tsx';
import { Choice, NumberField, SelectField } from '../components/fields.tsx';
import { download, fileBase } from '../lib/exports.ts';
import { fmt, hz, litres } from '../lib/format.ts';
import { useApp } from '../lib/store.ts';

const BAND_COUNTS = [1, 2, 3, 4, 5, 6, 7, 8, 10, 12, 15];
const SAMPLE_RATES = [44100, 48000, 96000];

const TYPE_LABELS: Record<EqBand['type'], string> = {
  peak: 'Peak (PK)',
  lowShelf: 'Low shelf (LS)',
  highShelf: 'High shelf (HS)',
  highPass: 'High-pass (HP)',
  lowPass: 'Low-pass (LP)',
};

const signed = (x: number) => `${x > 0 ? '+' : ''}${x.toFixed(1)} dB`;

/** Filters for the driver: digital EQ or passive network (DESIGN.md, section 10.8). */
export function FiltersStep({ result }: { result: ProjectResult }) {
  const project = useApp((s) => s.project);
  const update = useApp((s) => s.update);
  const choice = project.filters;
  const set = (change: (f: FilterChoice) => void) =>
    update((p) => {
      p.filters = { ...(p.filters ?? DEFAULT_FILTERS) };
      change(p.filters);
    });
  const sel = result.selected;

  if (!sel || !result.driver?.sim) {
    return (
      <div className="step-body">
        <p className="notice">Choose a driver and a loading first.</p>
      </div>
    );
  }

  const mode = choice?.mode;
  const f = result.filters;

  if ((project.ways ?? []).length) {
    // Several ways: the crossover replaces the single-driver filters.
    const active = (project.crossover?.mode ?? 'active') === 'active';
    const electronics: FilterChoice = {
      ...(choice ?? DEFAULT_FILTERS),
      mode: active ? 'digital' : 'passive',
    };
    return (
      <div className="step-body">
        <p className="muted">
          The crossover splits the signal between the ways. The curves show each way through its
          filters and their sum at the listening point.
        </p>
        <CrossoverPanel result={result} />
        <ImpedanceNote result={result} />
        <AmplifierCard result={result} />
        <Electronics
          choice={electronics}
          set={set}
          result={result}
          ways={1 + (project.ways ?? []).length}
        />
        <PortNote result={result} highPass={false} />
      </div>
    );
  }

  return (
    <div className="step-body">
      <p className="muted">
        Filters shape the response of the driver in its box: they compensate the baffle step and
        smooth the bass. One driver needs no crossover; multi-way crossovers come in lot 3.
      </p>
      <Choice<FilterChoice['mode']>
        label="Filters"
        node="filters"
        value={mode}
        options={[
          { value: 'none', label: 'None', detail: 'The driver straight on the amplifier' },
          {
            value: 'digital',
            label: 'Digital (DSP)',
            detail: 'EQ values to enter in a DSP, nothing to solder',
          },
          {
            value: 'passive',
            label: 'Analog (passive)',
            detail: 'A small network of standard parts, any amplifier',
          },
        ]}
        onChange={(v) => set((x) => void (x.mode = v))}
      />

      {mode && mode !== 'none' && (
        <Choice<'free' | 'wall'>
          label="Speaker placement"
          node="filters"
          value={choice?.placement ?? 'wall'}
          options={[
            {
              value: 'wall',
              label: 'Near a wall',
              detail: 'Shelf, desk, < 50 cm from the wall: half the baffle step corrected',
            },
            {
              value: 'free',
              label: 'Free-standing',
              detail: 'On a stand, away from walls: the whole baffle step corrected',
            },
          ]}
          onChange={(v) => set((x) => void (x.placement = v))}
        />
      )}

      {mode === 'digital' && choice && <DigitalOptions choice={choice} set={set} result={result} />}
      {mode === 'passive' && choice && <PassiveOptions choice={choice} set={set} />}

      {f && <FilterOutput result={result} filters={f} />}
      {mode && <ImpedanceNote result={result} />}
      {mode && <AmplifierCard result={result} />}

      {mode && <Electronics choice={choice!} set={set} result={result} />}
      <PortNote result={result} highPass={!!f?.digital?.highPass} />
    </div>
  );
}

type Setter = (change: (f: FilterChoice) => void) => void;

function DigitalOptions({
  choice,
  set,
  result,
}: {
  choice: FilterChoice;
  set: Setter;
  result: ProjectResult;
}) {
  const sel = result.selected!;
  const vented = sel.kind !== 'sealed';
  return (
    <div className="field-grid">
      <SelectField
        label="Adjustable bands in your DSP"
        node="filters"
        value={choice.bands ?? 5}
        options={BAND_COUNTS.map((n) => ({ value: n, label: `${n} band${n > 1 ? 's' : ''}` }))}
        onChange={(v) => set((x) => void (x.bands = v))}
      />
      <NumberField
        label="Largest boost"
        node="filters"
        unit="dB"
        value={choice.maxBoost}
        auto={6}
        min={-0.001}
        hint="Each dB of boost costs a dB of headroom."
        onChange={(v) =>
          set((x) => (v === undefined ? delete x.maxBoost : (x.maxBoost = Math.min(v, 24))))
        }
      />
      <NumberField
        label="Target F3"
        node="filters"
        unit="Hz"
        value={choice.targetF3}
        auto={sel.f3}
        hint="Lower than the natural F3 = bass boost: watch the excursion chart."
        onChange={(v) => set((x) => (v === undefined ? delete x.targetF3 : (x.targetF3 = v)))}
      />
      <SelectField
        label="High-pass (subsonic)"
        node="filters"
        value={(choice.highPass ?? vented) ? 'on' : 'off'}
        options={[
          { value: 'on', label: vented ? 'On (protects below the tuning)' : 'On' },
          { value: 'off', label: 'Off' },
        ]}
        onChange={(v) => set((x) => void (x.highPass = v === 'on'))}
      />
      <SelectField
        label="DSP sample rate"
        node="filters"
        value={choice.sampleRate ?? 48000}
        options={SAMPLE_RATES.map((r) => ({ value: r, label: `${r / 1000} kHz` }))}
        onChange={(v) => set((x) => void (x.sampleRate = v))}
      />
    </div>
  );
}

function PassiveOptions({ choice, set }: { choice: FilterChoice; set: Setter }) {
  return (
    <div className="field-grid">
      <SelectField
        label="Baffle step network"
        node="filters"
        value={choice.baffleCompensation === false ? 'off' : 'on'}
        options={[
          { value: 'on', label: 'On (coil ∥ resistor in series)' },
          { value: 'off', label: 'Off' },
        ]}
        onChange={(v) => set((x) => void (x.baffleCompensation = v === 'on'))}
      />
      <SelectField
        label="Coil"
        node="filters"
        value={choice.coil ?? 'air'}
        options={[
          { value: 'air', label: 'Air core (no distortion, more resistance)' },
          { value: 'iron', label: 'Iron core (smaller, less resistance)' },
        ]}
        onChange={(v) => set((x) => void (x.coil = v))}
      />
      <SelectField
        label="Impedance compensation (Zobel)"
        node="filters"
        value={choice.zobel === false ? 'off' : 'on'}
        options={[
          { value: 'on', label: 'On (resistor + capacitor across the driver)' },
          { value: 'off', label: 'Off' },
        ]}
        onChange={(v) => set((x) => void (x.zobel = v === 'on'))}
      />
    </div>
  );
}

function FilterOutput({ result, filters }: { result: ProjectResult; filters: FilterResult }) {
  const project = useApp((s) => s.project);
  return (
    <section className="card">
      <h2>{filters.mode === 'digital' ? 'DSP settings' : 'Network'}</h2>
      <dl className="facts">
        <dt>Corrected band</dt>
        <dd>
          {hz(filters.band[0])} to {hz(filters.band[1])}
        </dd>
        <dt>Deviation</dt>
        <dd>
          ± {filters.errorBefore.toFixed(1)} dB → ± {filters.errorAfter.toFixed(1)} dB
        </dd>
      </dl>
      {filters.digital && <DigitalTable filters={filters} />}
      {filters.passive && <PassiveTable filters={filters} />}
      {filters.notes.map((n, i) => (
        <p key={i} className="notice small">
          {n}
        </p>
      ))}
      {filters.digital && (
        <button
          type="button"
          className="button"
          onClick={() => {
            const d = filters.digital!;
            const all = d.highPass ? [d.highPass, ...d.bands] : d.bands;
            download(`${fileBase(project)}-eq.txt`, eqText(all, d.preamp), 'text/plain');
          }}
        >
          Download the filters (Equalizer APO / REW text)
        </button>
      )}
      <p className="small muted">
        Fitted on the simulated response (T/S model, baffle, no room). Above{' '}
        {hz(result.driver?.pistonLimit)} the filters are kept flat: correcting the treble needs a
        measurement of the real driver.
      </p>
    </section>
  );
}

function DigitalTable({ filters }: { filters: FilterResult }) {
  const d = filters.digital!;
  const all = d.highPass ? [d.highPass, ...d.bands] : d.bands;
  return (
    <>
      <table className="params">
        <thead>
          <tr>
            <th scope="col">#</th>
            <th scope="col">Type</th>
            <th scope="col">Frequency</th>
            <th scope="col">Gain</th>
            <th scope="col">Q</th>
          </tr>
        </thead>
        <tbody>
          <tr>
            <th scope="row">In</th>
            <td>Preamp / input gain</td>
            <td>—</td>
            <td>{signed(d.preamp)}</td>
            <td>—</td>
          </tr>
          {all.map((b, i) => (
            <tr key={i}>
              <th scope="row">{d.highPass && i === 0 ? 'HP' : d.highPass ? i : i + 1}</th>
              <td>{TYPE_LABELS[b.type]}</td>
              <td>{b.freq} Hz</td>
              <td>{b.type === 'highPass' || b.type === 'lowPass' ? '—' : signed(b.gain)}</td>
              <td>{b.q.toFixed(2)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {d.bands.length === 0 && (
        <p className="small muted">The response is already flat here: no band is worth setting.</p>
      )}
      <p className="small muted">
        {d.bands.length} band{d.bands.length === 1 ? '' : 's'} used
        {d.highPass ? ', plus the high-pass (most DSPs have a separate slot for it)' : ''}. Natural
        F3 {hz(d.naturalF3)}, target {hz(d.targetF3)}.
      </p>
      <details className="small">
        <summary>Biquad coefficients at {d.sampleRate / 1000} kHz</summary>
        <p className="muted">
          y = b0·x + b1·x₁ + b2·x₂ − a1·y₁ − a2·y₂. Some tools (SigmaStudio) want a1 and a2 with the
          opposite sign.
        </p>
        <table className="params mono">
          <thead>
            <tr>
              <th scope="col">#</th>
              <th scope="col">b0</th>
              <th scope="col">b1</th>
              <th scope="col">b2</th>
              <th scope="col">a1</th>
              <th scope="col">a2</th>
            </tr>
          </thead>
          <tbody>
            {d.coefficients.map((q, i) => (
              <tr key={i}>
                <th scope="row">{d.highPass && i === 0 ? 'HP' : d.highPass ? i : i + 1}</th>
                {[q.b0, q.b1, q.b2, q.a1, q.a2].map((v, k) => (
                  <td key={k}>{v.toFixed(9)}</td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </details>
    </>
  );
}

const PART_UNIT = { inductor: 'mH', resistor: 'ohm', capacitor: 'uF' } as const;

function PassiveTable({ filters }: { filters: FilterResult }) {
  const p = filters.passive!;
  return (
    <>
      <NetworkSchematic bsc={!!p.network.bsc} zobel={!!p.network.zobel} />
      {p.parts.length ? (
        <table className="params">
          <tbody>
            {p.parts.map((part) => (
              <tr key={part.ref}>
                <th scope="row">{part.ref}</th>
                <td>{fmt(part.value, PART_UNIT[part.kind], 2)}</td>
                <td>{part.spec}</td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : (
        <p className="small muted">No part needed: connect the driver directly.</p>
      )}
      <p className="small muted">
        Standard values only (E12 resistors, stock coils and film capacitors): the curves use these
        exact values. Two of each for a pair of speakers.
      </p>
    </>
  );
}

/** Amplifier → (L1 ∥ R1) → driver, with R2 + C1 across the driver. */
function NetworkSchematic({ bsc, zobel }: { bsc: boolean; zobel: boolean }) {
  return (
    <svg
      className="schematic"
      viewBox="0 0 360 130"
      role="img"
      aria-label="Network schematic"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
    >
      <text x="6" y="38" fontSize="11" fill="currentColor" stroke="none">
        Amp +
      </text>
      <text x="6" y="118" fontSize="11" fill="currentColor" stroke="none">
        Amp −
      </text>
      <path d="M44 34 H90" />
      {bsc ? (
        <>
          <path d="M90 34 V18 H110 M170 18 H190 V34 M90 34 V50 H120 M160 50 H190 V34" />
          <path d="M110 18 q5 -10 10 0 q5 -10 10 0 q5 -10 10 0 q5 -10 10 0 q5 -10 10 0 q5 -10 10 0" />
          <rect x="120" y="44" width="40" height="12" />
          <text x="132" y="10" fontSize="10" fill="currentColor" stroke="none">
            L1
          </text>
          <text x="132" y="70" fontSize="10" fill="currentColor" stroke="none">
            R1
          </text>
        </>
      ) : (
        <path d="M90 34 H190" />
      )}
      <path d="M190 34 H300 V52 M300 98 V114 H44" />
      <rect x="292" y="52" width="16" height="46" />
      <path d="M308 56 L326 44 V106 L308 94" />
      <text x="320" y="122" fontSize="10" fill="currentColor" stroke="none">
        Driver
      </text>
      {zobel && (
        <>
          <path d="M240 34 V44 M240 64 V76 M232 76 H248 M232 82 H248 M240 82 V114" />
          <rect x="234" y="44" width="12" height="20" />
          <text x="252" y="58" fontSize="10" fill="currentColor" stroke="none">
            R2
          </text>
          <text x="252" y="84" fontSize="10" fill="currentColor" stroke="none">
            C1
          </text>
        </>
      )}
    </svg>
  );
}

function Electronics({
  choice,
  set,
  result,
  ways = 1,
}: {
  choice: FilterChoice;
  set: Setter;
  result: ProjectResult;
  ways?: number;
}) {
  const inside = choice.electronics === 'inside';
  const mode = choice.mode;
  const tips: string[] = [];
  if (ways > 1 && mode === 'digital') {
    tips.push(
      `A DSP with a crossover block and ${ways} outputs per speaker, each on its own amplifier channel (${2 * ways} channels for a stereo pair): an ADAU1701 or similar DSP amplifier board, a miniDSP with a multichannel amplifier.`,
    );
  } else if (mode === 'digital') {
    tips.push(
      'Any DSP with enough parametric bands and a high-pass per channel will do: an ADAU1701 board (SigmaStudio), a DSP amplifier board with its app, a miniDSP, or Equalizer APO on a computer.',
    );
  }
  if (inside && mode === 'digital') {
    tips.push(
      'Mount the board on an aluminium plate screwed over a cut-out in the back, with a gasket: the plate cools the amplifier and the box stays airtight.',
      'Keep on the outside: the power input, the audio input and the DSP programming port (USB), to change the EQ later without opening the box.',
    );
  } else if (inside && mode === 'passive') {
    tips.push(
      'Screw the network to the floor or the back panel, away from the port mouth and at least 5 cm from the magnet; put coils at right angles to each other.',
      'Outside: a terminal cup or binding posts on the back, sealed.',
    );
  } else if (inside) {
    tips.push('Outside: a terminal cup or binding posts on the back, sealed.');
  } else {
    tips.push(
      mode === 'passive'
        ? 'The network sits outside (next to the amplifier, in a small box): only a terminal cup on the back, and other values are easy to try.'
        : 'Only a terminal cup or binding posts on the back of the speaker.',
    );
  }
  return (
    <section className="card">
      <h2>Electronics</h2>
      <Choice<'outside' | 'inside'>
        label="Where does the electronics go?"
        node="electronics"
        value={choice.electronics}
        options={[
          { value: 'outside', label: 'Outside the box', detail: 'Separate amplifier or DSP' },
          {
            value: 'inside',
            label: 'Inside the box',
            detail: 'Active speaker: the box grows to keep its net volume',
          },
        ]}
        onChange={(v) => set((x) => void (x.electronics = v))}
      />
      {inside && (
        <NumberField
          label="Volume of the electronics"
          node="electronics"
          unit="L"
          value={choice.electronicsVolume}
          auto={ELECTRONICS_VOLUME[mode]}
          hint={`Added to the box: ${litres(result.electronicsVolume)} now.`}
          onChange={(v) =>
            set((x) => (v === undefined ? delete x.electronicsVolume : (x.electronicsVolume = v)))
          }
        />
      )}
      <ul className="small">
        {tips.map((t, i) => (
          <li key={i}>{t}</li>
        ))}
      </ul>
    </section>
  );
}

function PortNote({ result, highPass }: { result: ProjectResult; highPass: boolean }) {
  const load = result.selected?.load;
  if (load?.kind !== 'vented' && load?.kind !== 'passive-radiator') return null;
  return (
    <section className="card">
      <h2>{load.kind === 'vented' ? 'Port output' : 'Radiator output'}</h2>
      <p className="small">
        The {load.kind === 'vented' ? 'port' : 'radiator'} is part of the simulated response: the
        filters correct the sum of the cone and the {load.kind === 'vented' ? 'port' : 'radiator'}.
        Below the tuning ({hz(result.selected?.response.fb)}) the cone is no longer held by the air
        in the box:{' '}
        {highPass
          ? 'the DSP high-pass keeps it within Xmax.'
          : 'avoid deep bass content at high level, or use a DSP with a high-pass.'}
      </p>
      {load.kind === 'vented' && (
        <p className="small">
          The port pipe resonance near {portPipeResonance(load.port).toFixed(0)} Hz is not in the
          model and comes out of the port: damp it with wadding on the inner walls (not in front of
          the inner mouth) rather than with EQ.
        </p>
      )}
    </section>
  );
}

/** The finished speaker's impedance against the target (DESIGN.md, section 10.14). */
function ImpedanceNote({ result }: { result: ProjectResult }) {
  const project = useApp((s) => s.project);
  const target = targetImpedance(project);
  const sys = result.system;
  if (sys && sys.ways.length > 1 && !sys.totalImpedance) {
    // Active: one amplifier channel per driver.
    return (
      <p className="small">
        Impedance: each driver on its own amplifier channel,{' '}
        {sys.ways
          .map((w) => {
            const z = w.driver?.driver.electrical.zNominal?.value;
            return `${w.label.split(':')[0]} ${z ? `${z} Ω` : '?'}`;
          })
          .join(', ')}
        .
      </p>
    );
  }
  const z = speakerImpedance(project, result);
  if (!z) return null;
  const low = target !== undefined && z.min < 0.8 * target - 0.05;
  return (
    <p className={low ? 'notice notice-warn small' : 'small'}>
      Speaker impedance: <strong>{z.nominal} Ω nominal</strong> (lowest {z.min.toFixed(1)} Ω near{' '}
      {hz(z.minFreq)}){target ? `, target ${target} Ω` : ''}.
      {low &&
        ` It falls below ${(0.8 * target!).toFixed(1)} Ω (80 % of ${target} Ω): check that the amplifier accepts it, or pick drivers of higher impedance.`}
    </p>
  );
}
