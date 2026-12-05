import { useMemo, useState } from 'react';
import {
  LOAD_LABELS,
  voltageForPower,
  type Candidate,
  type LoadKind,
  type Response,
} from '@boxwright/engine';
import type { OutputId, ProjectResult } from '@boxwright/project';
import { Chart, type ChartSeries } from './Chart.tsx';
import { Output } from './influence.tsx';
import { hz } from '../lib/format.ts';

const COLORS: Record<LoadKind, string> = {
  sealed: '--c-sealed',
  vented: '--c-vented',
  'passive-radiator': '--c-radiator',
};

/** Woofer, midrange, tweeter (or woofer, tweeter). */
const WAY_COLORS = ['--c-sealed', '--c-radiator', '--accent'];

type Tab = 'response' | 'impedance' | 'excursion' | 'vent' | 'maxspl' | 'delay';
const TABS: { id: Tab; label: string; output: OutputId }[] = [
  { id: 'response', label: 'Response', output: 'chart-response' },
  { id: 'impedance', label: 'Impedance', output: 'chart-impedance' },
  { id: 'excursion', label: 'Excursion', output: 'chart-excursion' },
  { id: 'vent', label: 'Port / radiator', output: 'chart-vent' },
  { id: 'maxspl', label: 'Max SPL', output: 'chart-maxspl' },
  { id: 'delay', label: 'Group delay', output: 'chart-delay' },
];

/**
 * Keep the previous version of the selected design, to show it faded after a
 * change. `signature` identifies the curve content; `key` resets the history
 * (another driver or loading).
 */
function usePrevious<T>(value: T | undefined, signature: string, key: string): T | undefined {
  const [hist, setHist] = useState<{ key: string; signature: string; current?: T; previous?: T }>({
    key,
    signature,
    ...(value !== undefined ? { current: value } : {}),
  });
  if (hist.key !== key) {
    setHist({ key, signature, ...(value !== undefined ? { current: value } : {}) });
  } else if (hist.signature !== signature && value !== undefined) {
    setHist({
      key,
      signature,
      current: value,
      ...(hist.current !== undefined ? { previous: hist.current } : {}),
    });
  }
  return hist.key === key ? hist.previous : undefined;
}

interface Props {
  result: ProjectResult;
  theme: string;
  /** Show all three loadings (comparison) or only the selected one. */
  compare: boolean;
}

export function ChartsPanel({ result, theme, compare }: Props) {
  const [tab, setTab] = useState<Tab>('response');
  const sim = result.driver?.sim;
  const selected = result.selected;

  // With filters, the selected design is shown through them (not while comparing loadings).
  const filters = compare ? undefined : result.filters;
  const filtered = useMemo<Candidate | undefined>(() => {
    if (!selected || !filters) return selected;
    const r = selected.response;
    return {
      ...selected,
      response: {
        ...r,
        spl: r.spl.map((v, i) => v + filters.gain[i]!),
        excursion: r.excursion.map((x, i) => x * filters.ratio[i]!),
        ...(r.portVelocity
          ? { portVelocity: r.portVelocity.map((x, i) => x * filters.ratio[i]!) }
          : {}),
        ...(r.radiatorExcursion
          ? { radiatorExcursion: r.radiatorExcursion.map((x, i) => x * filters.ratio[i]!) }
          : {}),
        ...(filters.impedance
          ? { impedance: filters.impedance, impedancePhase: filters.impedancePhase! }
          : {}),
      },
    };
  }, [selected, filters]);

  const previous = usePrevious<Candidate>(
    filtered,
    filtered ? filtered.response.spl.map((x) => x.toFixed(2)).join() : '',
    `${result.driver?.driver.id}|${selected?.kind}|${filters?.mode}`,
  );

  const shown = useMemo<Candidate[]>(() => {
    if (!result.recommendation || !selected || !filtered) return [];
    if (!compare) return [filtered];
    return result.recommendation.candidates.map((c) => (c.kind === selected.kind ? selected : c));
  }, [result.recommendation, selected, filtered, compare]);

  if (!sim || !selected) {
    return (
      <div className="charts empty">
        <p className="muted">Curves appear here once a driver with complete data is chosen.</p>
      </div>
    );
  }

  // Multi-way, or one way with its FRD (not while comparing loadings).
  const sys = compare ? undefined : result.system;
  const measured = !!sys && sys.ways.every((w) => w.source !== 'model');
  const power = sim.powerRms ? Math.min(result.targets.power, sim.powerRms) : result.targets.power;
  const scale = (r: Response) => voltageForPower(sim, power) / r.voltage;
  const freq = selected.response.freq;
  const baffle = result.baffle;

  const series = (pick: (c: Candidate) => number[] | undefined): ChartSeries[] => {
    const out: ChartSeries[] = [];
    for (const c of shown) {
      const values = pick(c);
      if (!values) continue;
      const isSel = c.kind === selected.kind;
      out.push({
        label:
          LOAD_LABELS[c.kind] +
          (isSel && compare ? ' (selected)' : '') +
          (isSel && filters ? `, ${filters.mode === 'digital' ? 'DSP' : 'network'}` : ''),
        values,
        color: COLORS[c.kind],
        faded: !isSel,
        alpha: 0.8,
        width: isSel ? 2.5 : 1.25,
        ...(isSel ? {} : { dash: [4, 3] }),
      });
    }
    if (filters && selected !== filtered) {
      const values = pick(selected);
      if (values) {
        out.push({
          label: 'Without filters',
          values,
          color: COLORS[selected.kind],
          faded: true,
          alpha: 0.6,
          width: 1.25,
          dash: [2, 3],
        });
      }
    }
    if (previous && previous.kind === selected.kind && previous !== filtered) {
      const values = pick(previous);
      if (values && values.length === freq.length) {
        out.push({
          label: 'Before',
          values,
          color: '--muted',
          faded: true,
          alpha: 0.6,
          width: 1.5,
        });
      }
    }
    return out;
  };

  let chart: {
    series: ChartSeries[];
    yLabel: string;
    lines?: { value: number; label: string; color: string }[];
    yRange?: [number, number];
  };
  switch (tab) {
    case 'response': {
      if (sys) {
        const s: ChartSeries[] = [
          {
            label: sys.ways.length > 1 ? 'Sum' : `${LOAD_LABELS[selected.kind]}, with FRD`,
            values: sys.sum.db,
            color: COLORS[selected.kind],
            width: 2.5,
          },
        ];
        if (sys.ways.length > 1) {
          sys.ways.forEach((w, i) =>
            s.push({
              label: w.label.split(':')[0]!,
              values: sys.sum.ways[i]!,
              color: WAY_COLORS[i] ?? '--muted',
              alpha: 0.85,
              width: 1.25,
              dash: [4, 3],
            }),
          );
        } else if (baffle && baffle.length === freq.length) {
          s.push({
            label: 'Model only',
            values: selected.response.spl.map((v, i) => v + baffle[i]!),
            color: '--muted',
            faded: true,
            alpha: 0.6,
            width: 1.25,
            dash: [2, 3],
          });
        }
        const top = Math.max(...s.flatMap((x) => x.values)) + 3;
        chart = { series: s, yLabel: 'dB SPL (2.83 V, 1 m)', yRange: [top - 45, top] };
        break;
      }
      // With a box, add the baffle step and edge diffraction (same baffle for all).
      const b = baffle && baffle.length === freq.length ? baffle : undefined;
      const s = series((c) => (b ? c.response.spl.map((v, i) => v + b[i]!) : c.response.spl));
      const top = Math.max(...s.flatMap((x) => x.values)) + 3;
      chart = {
        series: s,
        yLabel: 'dB SPL (2.83 V, 1 m)',
        yRange: [top - 45, top],
      };
      break;
    }
    case 'impedance':
      if (sys?.totalImpedance) {
        chart = {
          series: [
            {
              label: 'Speaker (amplifier load)',
              values: sys.totalImpedance,
              color: COLORS[selected.kind],
              width: 2.5,
            },
            ...sys.ways.map((w, i) => ({
              label: `${w.label.split(':')[0]} branch`,
              values: w.inputImpedance ?? w.impedance,
              color: WAY_COLORS[i] ?? '--muted',
              alpha: 0.8,
              width: 1.25,
              dash: [4, 3],
            })),
          ],
          yLabel: 'Ω',
          yRange: [0, Math.min(60, Math.max(...sys.totalImpedance) * 1.2)],
        };
      } else if (sys && sys.ways.length > 1) {
        chart = {
          series: sys.ways.map((w, i) => ({
            label: `${w.label.split(':')[0]}${w.impedanceSource === 'zma' ? ' (ZMA)' : ''}`,
            values: w.impedance.map((z) => (Number.isFinite(z) ? z : 0)),
            color: WAY_COLORS[i] ?? '--muted',
            width: 1.75,
          })),
          yLabel: 'Ω (each way on its own amplifier channel)',
        };
      } else if (sys?.ways[0]?.impedanceSource === 'zma') {
        chart = {
          series: [
            {
              label: 'Measured (ZMA)',
              values: sys.ways[0].impedance,
              color: COLORS[selected.kind],
              width: 2.5,
            },
            ...series((c) => c.response.impedance).map((x) => ({
              ...x,
              label: 'Model',
              faded: true,
              dash: [2, 3],
            })),
          ],
          yLabel: 'Ω',
        };
      } else {
        chart = { series: series((c) => c.response.impedance), yLabel: 'Ω' };
      }
      break;
    case 'excursion':
      chart = {
        series: series((c) => c.response.excursion.map((x) => x * scale(c.response) * 1000)),
        yLabel: `mm peak at ${power.toFixed(0)} W`,
        lines: sim.xmax
          ? [
              {
                value: sim.xmax * 1000,
                label: `Xmax ${(sim.xmax * 1000).toFixed(1)} mm`,
                color: '--danger',
              },
            ]
          : [],
      };
      break;
    case 'vent': {
      if (selected.response.portVelocity) {
        chart = {
          series: series((c) => c.response.portVelocity?.map((v) => v * scale(c.response))),
          yLabel: `port air speed, m/s at ${power.toFixed(0)} W`,
          lines: [{ value: 17, label: '17 m/s: noise risk', color: '--danger' }],
        };
      } else if (selected.response.radiatorExcursion) {
        const load = selected.load.kind === 'passive-radiator' ? selected.load.radiator : undefined;
        chart = {
          series: series((c) =>
            c.response.radiatorExcursion?.map((x) => x * scale(c.response) * 1000),
          ),
          yLabel: `radiator mm peak at ${power.toFixed(0)} W`,
          lines: load?.xmax
            ? [
                {
                  value: load.xmax * 1000,
                  label: `Radiator Xmax ${(load.xmax * 1000).toFixed(1)} mm`,
                  color: '--danger',
                },
              ]
            : [],
        };
      } else {
        chart = { series: [], yLabel: '' };
      }
      break;
    }
    case 'maxspl':
      chart = {
        series: series((c) => c.maxSpl.spl),
        yLabel: `dB SPL max (≤ ${power.toFixed(0)} W)`,
      };
      break;
    case 'delay':
      chart = {
        series: series((c) => c.response.groupDelay.map((t) => t * 1000)),
        yLabel: 'ms',
        yRange: [0, 40],
      };
      break;
  }

  const activeOutput = TABS.find((t) => t.id === tab)!.output;
  return (
    <div className="charts">
      <div className="tabs" role="tablist">
        {TABS.map((t) => (
          <Output key={t.id} id={t.output} className="tab-wrap">
            <button
              type="button"
              role="tab"
              aria-selected={tab === t.id}
              className={tab === t.id ? 'tab active' : 'tab'}
              onClick={() => setTab(t.id)}
            >
              {t.label}
            </button>
          </Output>
        ))}
      </div>
      <Output id={activeOutput} className="chart-frame">
        {chart.series.length ? (
          <Chart
            freq={freq}
            series={chart.series}
            yLabel={chart.yLabel}
            {...(chart.lines ? { lines: chart.lines } : {})}
            {...(chart.yRange ? { yRange: chart.yRange } : {})}
            {...(result.driver?.pistonLimit && !measured
              ? { shadeFrom: result.driver.pistonLimit }
              : {})}
            theme={theme}
          />
        ) : (
          <p className="muted chart-empty">A sealed box has no port or radiator.</p>
        )}
      </Output>
      <p className="reliability">
        {measured && (
          <>
            <span className="badge badge-published">FRD</span> Measured curves above the splice, box
            simulation below, minimum phase.{' '}
          </>
        )}
        <span className="badge badge-model">T/S model</span>{' '}
        {baffle
          ? 'Free space with baffle step and edge diffraction (simplified model), no room.'
          : 'Half-space (2π), no baffle step or room.'}{' '}
        Reliable in the bass; indicative above {hz(result.driver?.pistonLimit)} (shaded), where real
        measurements (FRD) are needed.
      </p>
    </div>
  );
}
