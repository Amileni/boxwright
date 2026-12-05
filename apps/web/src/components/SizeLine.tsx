import type { Format, SizeEstimate } from '@boxwright/project';

const cm = (m: number) => Math.round(m * 100);

/** "≈ 9–16 L · about 23 × 36 × 29 cm · fits Bookshelf" (DESIGN.md, 10.5). */
export function SizeLine({
  estimate,
  format,
  waiting = false,
}: {
  estimate: SizeEstimate | undefined;
  format: Format | undefined;
  /** Data is being fetched. */
  waiting?: boolean;
}) {
  if (!estimate) {
    return (
      <span className="size-line muted">
        {waiting ? 'size: loading…' : 'size shown once opened (refine the search to preview it)'}
      </span>
    );
  }
  if (!estimate.volume || !estimate.external) {
    return <span className="size-line muted">size unknown (incomplete data)</span>;
  }
  const [lo, hi] = estimate.volume;
  const l = (v: number) => (v < 0.01 ? (v * 1000).toFixed(1) : (v * 1000).toFixed(0));
  const e = estimate.external;
  const range = Math.abs(hi - lo) / hi < 0.08 ? `${l(lo)} L` : `${l(lo)}–${l(hi)} L`;
  const fitLabel =
    estimate.fit === 'fits'
      ? `fits ${format?.label}`
      : estimate.fit === 'larger'
        ? `larger than ${format?.label}`
        : estimate.fit === 'smaller'
          ? `small for ${format?.label}`
          : undefined;
  return (
    <span className="size-line">
      ≈ {range} · from {cm(e.width)} × {cm(e.height)} × {cm(e.depth)} cm
      {fitLabel && <span className={`badge badge-fit-${estimate.fit}`}>{fitLabel}</span>}
    </span>
  );
}
