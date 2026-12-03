import { ReactNode, useEffect, useState } from 'react';

interface NumProps {
  label: string;
  value: number;
  onChange: (v: number) => void;
  unit?: string;
  scale?: number; // displayed = value / scale
  disabled?: boolean;
  title?: string;
}

const show = (v: number) => String(Number(v.toPrecision(10)));

/** Number input that only commits complete, finite numbers. */
export function Num({ label, value, onChange, unit, scale = 1, disabled, title }: NumProps) {
  const [text, setText] = useState(show(value / scale));
  const [editing, setEditing] = useState(false);
  useEffect(() => {
    if (!editing) setText(show(value / scale));
  }, [value, scale, editing]);
  const bad = text.trim() === '' || !Number.isFinite(Number(text));
  return (
    <label className="field" title={title}>
      <span>
        {label} {unit && <em>{unit}</em>}
      </span>
      <input
        className={bad ? 'bad' : ''}
        inputMode="decimal"
        value={text}
        disabled={disabled}
        onFocus={() => setEditing(true)}
        onBlur={() => setEditing(false)}
        onChange={(e) => {
          setText(e.target.value);
          const v = Number(e.target.value);
          if (e.target.value.trim() !== '' && Number.isFinite(v)) onChange(v * scale);
        }}
      />
    </label>
  );
}

export function Select<T extends string>({ label, value, options, onChange }: { label: string; value: T; options: readonly T[]; onChange: (v: T) => void }) {
  return (
    <label className="field">
      <span>{label}</span>
      <select value={value} onChange={(e) => onChange(e.target.value as T)}>
        {options.map((o) => (
          <option key={o}>{o}</option>
        ))}
      </select>
    </label>
  );
}

export function Check({ label, checked, onChange }: { label: string; checked: boolean; onChange: (v: boolean) => void }) {
  return (
    <label className="check">
      <input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} /> {label}
    </label>
  );
}

export function Group({ title, open, children }: { title: string; open?: boolean; children: ReactNode }) {
  return (
    <details open={open}>
      <summary>{title}</summary>
      <div className="group">{children}</div>
    </details>
  );
}
