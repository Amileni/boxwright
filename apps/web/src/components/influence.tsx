import type { ReactNode } from 'react';
import { affectedOutputs, type GraphNode, type OutputId } from '@boxwright/project';
import { useApp } from '../lib/store.ts';

const NODE_LABELS: Record<GraphNode, string> = {
  context: 'context',
  targets: 'targets',
  driver: 'driver',
  recommendation: 'recommendation',
  load: 'loading',
  boxVolume: 'box volume',
  response: 'response curves',
  maxSpl: 'maximum SPL',
  enclosure: 'enclosure',
  geometry: 'dimensions',
  baffle: 'baffle response',
  electronics: 'electronics',
  filters: 'filters',
  build: 'cutting settings',
  cutting: 'cutting plan',
};

const OUTPUT_LABELS: Record<OutputId, string> = {
  'chart-response': 'response',
  'chart-filters': 'filters',
  'chart-impedance': 'impedance',
  'chart-excursion': 'excursion',
  'chart-vent': 'port / radiator',
  'chart-maxspl': 'max SPL',
  'chart-delay': 'group delay',
  dimensions: 'dimensions',
  volume: 'volume',
  recommendation: 'recommendation',
  'view-3d': '3D view',
  'cut-plan': 'cutting plan',
};

/** Pointer and focus handlers that tell the app which graph node a field feeds. */
export function useInfluence(node: GraphNode) {
  const setHover = useApp((s) => s.setHover);
  return {
    onMouseEnter: () => setHover(node),
    onMouseLeave: () => setHover(undefined),
    onFocus: () => setHover(node),
    onBlur: () => setHover(undefined),
    title: `Affects: ${affectedOutputs(node)
      .map((o) => OUTPUT_LABELS[o])
      .filter((v, i, a) => a.indexOf(v) === i)
      .join(', ')}`,
  };
}

/** Wraps an output; highlighted while a field that affects it is hovered or focused. */
export function Output({
  id,
  children,
  className,
}: {
  id: OutputId;
  children: ReactNode;
  className?: string;
}) {
  const hover = useApp((s) => s.hover);
  const on = hover !== undefined && affectedOutputs(hover).includes(id);
  return (
    <div className={`${className ?? ''} ${on ? 'influenced' : ''}`.trim()} data-output={id}>
      {children}
    </div>
  );
}

export function InfluenceHint() {
  const hover = useApp((s) => s.hover);
  if (!hover) return <p className="hint">Hover a setting to see what it changes.</p>;
  const outs = affectedOutputs(hover)
    .map((o) => OUTPUT_LABELS[o])
    .filter((v, i, a) => a.indexOf(v) === i);
  return (
    <p className="hint hint-active">
      <strong>{NODE_LABELS[hover]}</strong> changes: {outs.join(', ') || 'nothing shown yet'}.
    </p>
  );
}
