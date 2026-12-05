import { formatOf, type ProjectResult } from '@boxwright/project';
import { useApp } from '../lib/store.ts';

/** Warns when the chosen design is larger than the format (DESIGN.md, 10.5). */
export function FormatWarning({ result }: { result: ProjectResult }) {
  const format = formatOf(useApp((s) => s.project.context.format));
  const setStep = useApp((s) => s.setStep);
  const vb = result.selected?.load.vb;
  if (!format?.volume || vb === undefined) return null;
  const max = format.volume[1];
  const tooBig = vb > max * 1.05;
  const capped =
    result.selected?.notes.some((n) => n.message.startsWith('Volume limited')) ?? false;
  const f3 = result.selected?.f3 ?? Infinity;
  const strained = capped && f3 > result.targets.fLow * 1.3;
  if (!tooBig && !strained) return null;
  return (
    <div className="notice notice-warning">
      {tooBig ? (
        <>
          This design needs {(vb * 1000).toFixed(1)} L, more than a {format.label.toLowerCase()} box
          ({(max * 1000).toFixed(0)} L).
        </>
      ) : (
        <>
          This driver would like a larger box than a {format.label.toLowerCase()} one: the volume is
          capped, the bass rolls off earlier.
        </>
      )}{' '}
      Options: a smaller driver, a passive radiator, a higher Qtc (sealed), or another format.{' '}
      <button type="button" className="link" onClick={() => setStep('drivers')}>
        See builds that fit
      </button>
    </div>
  );
}
