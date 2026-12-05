import { useId, useState, type ReactNode } from 'react';
import { UNITS, fromSI, toSI, type UnitId } from '@boxwright/units';
import type { GraphNode } from '@boxwright/project';
import { useInfluence } from './influence.tsx';

interface NumberFieldProps {
  label: string;
  /** Current value in SI, undefined = automatic. */
  value: number | undefined;
  unit: UnitId;
  /** Value used when the field is empty, SI. */
  auto?: number | undefined;
  onChange: (valueSI: number | undefined) => void;
  node: GraphNode;
  step?: number;
  min?: number;
  hint?: ReactNode | undefined;
  digits?: number;
}

const round = (x: number, digits: number) => Number(x.toPrecision(digits));

/** Numeric input in a display unit; empty means "automatic" when `auto` is given. */
export function NumberField({
  label,
  value,
  unit,
  auto,
  onChange,
  node,
  step,
  min = 0,
  hint,
  digits = 4,
}: NumberFieldProps) {
  const id = useId();
  const influence = useInfluence(node);
  const shown = value === undefined ? '' : String(round(fromSI(value, unit), digits));
  const [text, setText] = useState(shown);
  const [synced, setSynced] = useState(value);
  // The value changed from outside (reset, other field): show it, unless it is
  // just what the user is typing (keeps "1." while typing "1.5").
  if (synced !== value) {
    setSynced(value);
    const typed = text === '' ? undefined : toSI(Number(text), unit);
    const same =
      typed === undefined || value === undefined
        ? typed === value
        : Math.abs(typed - value) <= 1e-9 * Math.max(1e-12, Math.abs(value));
    if (!same) setText(shown);
  }

  return (
    <div className="field" {...influence}>
      <label htmlFor={id}>{label}</label>
      <div className="input-unit">
        <input
          id={id}
          type="number"
          inputMode="decimal"
          step={step ?? 'any'}
          min={min}
          value={text}
          placeholder={auto === undefined ? '' : `auto: ${round(fromSI(auto, unit), 3)}`}
          onChange={(e) => {
            setText(e.target.value);
            const n = Number(e.target.value);
            if (e.target.value === '') onChange(undefined);
            else if (Number.isFinite(n) && n > min) onChange(toSI(n, unit));
          }}
        />
        <span className="unit">{UNITS[unit].symbol}</span>
      </div>
      {hint && <small className="field-hint">{hint}</small>}
    </div>
  );
}

interface ChoiceProps<T extends string> {
  label: string;
  value: T | undefined;
  options: { value: T; label: string; detail?: string }[];
  onChange: (v: T) => void;
  node: GraphNode;
}

/** Row of large toggle buttons (radio group). */
export function Choice<T extends string>({
  label,
  value,
  options,
  onChange,
  node,
}: ChoiceProps<T>) {
  const influence = useInfluence(node);
  return (
    <fieldset className="choice" {...influence}>
      <legend>{label}</legend>
      <div className="choice-options" role="radiogroup" aria-label={label}>
        {options.map((o) => (
          <button
            key={o.value}
            type="button"
            role="radio"
            aria-checked={value === o.value}
            className={value === o.value ? 'choice-option selected' : 'choice-option'}
            onClick={() => onChange(o.value)}
          >
            <span className="choice-label">{o.label}</span>
            {o.detail && <span className="choice-detail">{o.detail}</span>}
          </button>
        ))}
      </div>
    </fieldset>
  );
}

export function SelectField<T extends string | number>({
  label,
  value,
  options,
  onChange,
  node,
  placeholder,
}: {
  label: string;
  value: T | undefined;
  options: { value: T; label: string }[];
  onChange: (v: T) => void;
  node: GraphNode;
  placeholder?: string;
}) {
  const id = useId();
  const influence = useInfluence(node);
  return (
    <div className="field" {...influence}>
      <label htmlFor={id}>{label}</label>
      <select
        id={id}
        value={value === undefined ? '' : String(value)}
        onChange={(e) => {
          const o = options.find((x) => String(x.value) === e.target.value);
          if (o) onChange(o.value);
        }}
      >
        {value === undefined && <option value="">{placeholder ?? 'Choose…'}</option>}
        {options.map((o) => (
          <option key={String(o.value)} value={String(o.value)}>
            {o.label}
          </option>
        ))}
      </select>
    </div>
  );
}
