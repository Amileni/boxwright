import { useEffect, useRef } from 'react';
import uPlot from 'uplot';
import 'uplot/dist/uPlot.min.css';

export interface ChartSeries {
  label: string;
  values: number[];
  /** CSS variable name or colour. */
  color: string;
  width?: number;
  dash?: number[];
  /** Faded series (previous result, other options). */
  faded?: boolean;
  /** Opacity of a faded series, default 0.4. */
  alpha?: number;
}

export interface ChartProps {
  freq: number[];
  series: ChartSeries[];
  yLabel: string;
  /** Horizontal reference lines (limits). */
  lines?: { value: number; label: string; color: string }[];
  /** Shade frequencies above this value (model less reliable). */
  shadeFrom?: number;
  yRange?: [number, number];
  /** Re-create the chart when the theme changes. */
  theme: string;
  height?: number;
}

function cssColor(value: string): string {
  if (!value.startsWith('--')) return value;
  return getComputedStyle(document.documentElement).getPropertyValue(value).trim() || '#888';
}

function withAlpha(color: string, alpha: number): string {
  const m = /^#([0-9a-f]{6})$/i.exec(color);
  if (!m) return color;
  const n = parseInt(m[1]!, 16);
  return `rgba(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}, ${alpha})`;
}

/** Non-finite values become gaps in the line. */
const gaps = (values: number[]) => values.map((v) => (Number.isFinite(v) ? v : null));

/** Log-frequency line chart (uPlot). */
export function Chart({
  freq,
  series,
  yLabel,
  lines = [],
  shadeFrom,
  yRange,
  theme,
  height = 260,
}: ChartProps) {
  const host = useRef<HTMLDivElement>(null);
  const plot = useRef<uPlot | null>(null);
  const extras = useRef({ lines, shadeFrom });

  const signature = series.map((s) => `${s.label}|${s.color}|${s.faded}|${s.dash}`).join(';');

  useEffect(() => {
    const el = host.current;
    if (!el || typeof window === 'undefined' || !('ResizeObserver' in window)) return;
    const axisColor = cssColor('--muted');
    const gridColor = cssColor('--grid');
    const opts: uPlot.Options = {
      width: el.clientWidth || 400,
      height,
      legend: { show: true },
      cursor: { drag: { x: false, y: false } },
      scales: {
        x: { distr: 3, log: 10 },
        y: yRange ? { range: () => yRange } : { auto: true },
      },
      axes: [
        {
          stroke: axisColor,
          grid: { stroke: gridColor, width: 1 },
          ticks: { stroke: gridColor },
          // Log axis: label only 1-2-5 steps; uPlot passes null for hidden ticks.
          values: (_u, vals) =>
            vals.map((v) => {
              if (v == null) return '';
              const lead = Math.round(v / 10 ** Math.floor(Math.log10(v)));
              if (![1, 2, 5].includes(lead)) return '';
              return v >= 1000 ? `${v / 1000}k` : String(v);
            }),
        },
        {
          stroke: axisColor,
          grid: { stroke: gridColor, width: 1 },
          ticks: { stroke: gridColor },
          label: yLabel,
          size: 56,
        },
      ],
      series: [
        { label: 'Hz', value: (_u, v) => (v == null ? '—' : `${v.toFixed(v < 100 ? 1 : 0)} Hz`) },
        ...series.map((s) => {
          const c = cssColor(s.color);
          return {
            label: s.label,
            stroke: s.faded ? withAlpha(c, s.alpha ?? 0.4) : c,
            width: s.width ?? (s.faded ? 1.25 : 2),
            ...(s.dash ? { dash: s.dash } : {}),
            value: (_u: uPlot, v: number | null) =>
              v == null ? '—' : v.toFixed(Math.abs(v) < 10 ? 2 : 1),
          };
        }),
      ],
      hooks: {
        draw: [
          (u) => {
            const ctx = u.ctx;
            const { left, top, width, height: h } = u.bbox;
            const { lines: ls, shadeFrom: sf } = extras.current;
            ctx.save();
            if (sf !== undefined && sf < (u.scales.x?.max ?? Infinity)) {
              const x = Math.max(left, u.valToPos(sf, 'x', true));
              ctx.fillStyle = withAlpha(cssColor('--muted'), 0.12);
              ctx.fillRect(x, top, left + width - x, h);
            }
            for (const l of ls) {
              const y = u.valToPos(l.value, 'y', true);
              if (y < top || y > top + h) continue;
              ctx.strokeStyle = cssColor(l.color);
              ctx.setLineDash([6, 4]);
              ctx.lineWidth = 1.5;
              ctx.beginPath();
              ctx.moveTo(left, y);
              ctx.lineTo(left + width, y);
              ctx.stroke();
              ctx.fillStyle = cssColor(l.color);
              ctx.font = `${12 * devicePixelRatio}px system-ui`;
              ctx.fillText(l.label, left + 6, y - 4 * devicePixelRatio);
            }
            ctx.restore();
          },
        ],
      },
    };
    const data = [freq, ...series.map((s) => gaps(s.values))] as uPlot.AlignedData;
    const u = new uPlot(opts, data, el);
    plot.current = u;
    const ro = new ResizeObserver(() => u.setSize({ width: el.clientWidth, height }));
    ro.observe(el);
    return () => {
      ro.disconnect();
      u.destroy();
      plot.current = null;
    };
    // Re-create when the series layout, theme or axis changes; data updates below.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [signature, theme, yLabel, height, yRange?.[0], yRange?.[1]]);

  useEffect(() => {
    extras.current = { lines, shadeFrom };
    plot.current?.setData([freq, ...series.map((s) => gaps(s.values))] as uPlot.AlignedData);
  }, [freq, series, lines, shadeFrom]);

  return <div className="chart" ref={host} />;
}
