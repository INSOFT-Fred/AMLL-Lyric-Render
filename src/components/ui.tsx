import { useEffect, useId, useState, type ReactNode } from 'react';
import * as Slider from '@radix-ui/react-slider';

/* ────────────────────────── Section ────────────────────────── */

interface SectionProps {
  title: string;
  hint?: string;
  defaultOpen?: boolean;
  children: ReactNode;
}

export function Section({ title, hint, defaultOpen = true, children }: SectionProps) {
  const [open, setOpen] = useState(defaultOpen);
  return (
    <section className="border-b border-white/[0.06]">
      <button
        type="button"
        onClick={() => setOpen(!open)}
        aria-expanded={open}
        className="flex w-full cursor-pointer items-center justify-between px-4 py-2.5 text-left transition-colors hover:bg-white/[0.03]"
      >
        <span className="text-[11px] font-semibold uppercase tracking-[0.1em] text-zinc-400">
          {title}
        </span>
        <span className="flex items-center gap-2">
          {hint && <span className="text-[10px] text-zinc-600">{hint}</span>}
          <svg
            width="10"
            height="10"
            viewBox="0 0 10 10"
            className={`text-zinc-600 transition-transform duration-200 ${open ? '' : '-rotate-90'}`}
          >
            <path d="M2 3.5l3 3 3-3" stroke="currentColor" strokeWidth="1.4" fill="none" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
        </span>
      </button>
      {open && <div className="space-y-3 px-4 pb-4 pt-1">{children}</div>}
    </section>
  );
}

/* ────────────────────────── Toggle ────────────────────────── */

interface ToggleProps {
  checked: boolean;
  onChange: (v: boolean) => void;
  label?: string;
}

export function Toggle({ checked, onChange, label }: ToggleProps) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      onClick={() => onChange(!checked)}
      className={`relative h-[18px] w-[32px] shrink-0 cursor-pointer rounded-full transition-colors duration-200 ${
        checked ? 'bg-sky-500' : 'bg-zinc-700'
      }`}
    >
      <span
        className={`absolute left-0 top-[2px] h-[14px] w-[14px] rounded-full bg-white shadow transition-transform duration-200 ${
          checked ? 'translate-x-[16px]' : 'translate-x-[2px]'
        }`}
      />
    </button>
  );
}

/* ────────────────────────── ToggleRow ────────────────────────── */

interface ToggleRowProps {
  label: string;
  checked: boolean;
  onChange: (v: boolean) => void;
  children?: ReactNode;
}

export function ToggleRow({ label, checked, onChange, children }: ToggleRowProps) {
  return (
    <div className="space-y-2.5">
      <div className="flex items-center justify-between">
        <span className="text-xs text-zinc-300">{label}</span>
        <Toggle checked={checked} onChange={onChange} label={label} />
      </div>
      {checked && children && (
        <div className="space-y-2.5 border-l border-white/[0.07] pl-3">{children}</div>
      )}
    </div>
  );
}

/* ────────────────────────── SliderField ────────────────────────── */

interface SliderFieldProps {
  label: string;
  value: number;
  min: number;
  max: number;
  step: number;
  onChange: (v: number) => void;
  format?: (v: number) => string;
}

export function SliderField({ label, value, min, max, step, onChange, format }: SliderFieldProps) {
  return (
    <div className="space-y-1">
      <div className="flex items-center justify-between">
        <label className="text-[11px] text-zinc-500">{label}</label>
        <span className="text-[11px] tabular-nums text-zinc-300">
          {format ? format(value) : value}
        </span>
      </div>
      <Slider.Root
        className="relative flex h-4 w-full cursor-pointer touch-none items-center"
        value={[value]}
        min={min}
        max={max}
        step={step}
        onValueChange={([v]) => onChange(v)}
      >
        <Slider.Track className="relative h-[3px] w-full rounded-full bg-zinc-700/80">
          <Slider.Range className="absolute h-full rounded-full bg-sky-500" />
        </Slider.Track>
        <Slider.Thumb aria-label={label} className="block h-3 w-3 rounded-full bg-white shadow-md transition-transform hover:scale-110 focus:outline-none focus:ring-2 focus:ring-sky-500/50" />
      </Slider.Root>
    </div>
  );
}

/* ────────────────────────── TextField ────────────────────────── */

interface TextFieldProps {
  label?: string;
  value: string;
  onChange: (v: string) => void;
  placeholder?: string;
  mono?: boolean;
  onBrowse?: () => void;
  browseLabel?: string;
}

export function TextField({ label, value, onChange, placeholder, mono, onBrowse, browseLabel = '浏览' }: TextFieldProps) {
  const id = useId();
  return (
    <div className="space-y-1">
      {label && <label htmlFor={id} className="text-[11px] text-zinc-500">{label}</label>}
      <div className="flex gap-1.5">
        <input
          id={id}
          type="text"
          value={value}
          onChange={(e) => onChange(e.target.value)}
          placeholder={placeholder}
          className={`input flex-1 ${mono ? 'font-mono' : ''}`}
          spellCheck={false}
        />
        {onBrowse && (
          <button type="button" onClick={onBrowse} className="btn-secondary shrink-0">
            {browseLabel}
          </button>
        )}
      </div>
    </div>
  );
}

/* ────────────────────────── NumberField ────────────────────────── */

interface NumberFieldProps {
  label?: string;
  value: number;
  onChange: (v: number) => void;
  min?: number;
  max?: number;
  step?: number;
  suffix?: string;
  className?: string;
}

export function NumberField({ label, value, onChange, min, max, step, suffix, className }: NumberFieldProps) {
  const id = useId();
  const [draft, setDraft] = useState(String(value));
  const [focused, setFocused] = useState(false);

  useEffect(() => {
    if (!focused) setDraft(String(value));
  }, [value, focused]);

  return (
    <div className={`flex items-center gap-1.5 ${className ?? ''}`}>
      {label && <label htmlFor={id} className="shrink-0 text-[11px] text-zinc-500">{label}</label>}
      <input
        id={id}
        type="number"
        value={draft}
        min={min}
        max={max}
        step={step}
        onFocus={() => setFocused(true)}
        onChange={(e) => {
          setDraft(e.target.value);
          const n = e.target.valueAsNumber;
          if (Number.isFinite(n) && (min === undefined || n >= min) && (max === undefined || n <= max)) onChange(n);
        }}
        onBlur={(event) => {
          const parsed = event.currentTarget.value.trim() ? event.currentTarget.valueAsNumber : value;
          const n = Number.isFinite(parsed) ? parsed : value;
          onChange(Math.min(max ?? Infinity, Math.max(min ?? -Infinity, n)));
          setFocused(false);
        }}
        className="input w-full text-center tabular-nums"
      />
      {suffix && <span className="shrink-0 text-[10px] text-zinc-600">{suffix}</span>}
    </div>
  );
}

/* ────────────────────────── Segmented ────────────────────────── */

interface SegmentedProps<T> {
  options: { value: T; label: string }[];
  value: T;
  onChange: (v: T) => void;
  isActive?: (option: T, current: T) => boolean;
}

export function Segmented<T extends string | number>({ options, value, onChange, isActive }: SegmentedProps<T>) {
  return (
    <div className="flex gap-1">
      {options.map((opt) => {
        const active = isActive ? isActive(opt.value, value) : opt.value === value;
        return (
          <button
            key={String(opt.value)}
            type="button"
            onClick={() => onChange(opt.value)}
            className={`h-7 flex-1 cursor-pointer rounded-md border text-[11px] font-medium transition-all duration-150 ${
              active
                ? 'border-sky-500/50 bg-sky-500/10 text-sky-300'
                : 'border-white/[0.08] bg-white/[0.03] text-zinc-400 hover:border-white/[0.16] hover:text-zinc-200'
            }`}
          >
            {opt.label}
          </button>
        );
      })}
    </div>
  );
}

/* ────────────────────────── Select ────────────────────────── */

interface SelectFieldProps {
  label?: string;
  value: string;
  onChange: (v: string) => void;
  options: { value: string; label: string }[];
  className?: string;
}

export function SelectField({ label, value, onChange, options, className }: SelectFieldProps) {
  const id = useId();
  return (
    <div className={`space-y-1 ${className ?? ''}`}>
      {label && <label htmlFor={id} className="text-[11px] text-zinc-500">{label}</label>}
      <select id={id} value={value} onChange={(e) => onChange(e.target.value)} className="input w-full cursor-pointer">
        {options.map((opt) => (
          <option key={opt.value} value={opt.value} className="bg-zinc-900 text-zinc-100">
            {opt.label}
          </option>
        ))}
      </select>
    </div>
  );
}

/* ────────────────────────── ProgressBar ────────────────────────── */

interface ProgressBarProps {
  percent: number;
  className?: string;
  barClassName?: string;
}

export function ProgressBar({ percent, className, barClassName }: ProgressBarProps) {
  return (
    <div className={`h-1.5 w-full overflow-hidden rounded-full bg-white/[0.07] ${className ?? ''}`}>
      <div
        className={`h-full rounded-full transition-[width] duration-300 ease-out ${barClassName ?? 'bg-sky-500'}`}
        style={{ width: `${Number.isFinite(percent) ? Math.min(Math.max(percent, 0), 100) : 0}%` }}
      />
    </div>
  );
}
