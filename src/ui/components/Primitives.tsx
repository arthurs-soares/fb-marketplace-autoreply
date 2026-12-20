import { Check, ChevronDown } from 'lucide-react';
import { type KeyboardEvent as ReactKeyboardEvent, type ReactNode, useEffect, useId, useRef, useState } from 'react';

interface ToggleProps {
  checked: boolean;
  onChange: (checked: boolean) => void;
  label?: string;
  ariaLabel?: string;
  description?: string;
  accent?: 'neutral' | 'emerald';
  size?: 'sm' | 'md';
}

export function Toggle({
  checked,
  onChange,
  label,
  ariaLabel,
  description,
  accent = 'emerald',
  size = 'md',
}: ToggleProps) {
  const trackSize = size === 'sm' ? 'h-4.5 w-8' : 'h-5 w-9';
  const thumbSize = size === 'sm' ? 'h-3.5 w-3.5' : 'h-4 w-4';
  const translate = size === 'sm' ? (checked ? 'translate-x-3.5' : 'translate-x-0.5') : checked ? 'translate-x-4' : 'translate-x-0.5';
  const trackColor = checked
    ? accent === 'emerald'
      ? 'bg-emerald-500'
      : 'bg-zinc-100'
    : 'bg-white/12';
  const thumbColor = checked && accent === 'neutral' ? 'bg-[#0b0b0d]' : 'bg-white';

  const switchBtn = (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={ariaLabel ?? label ?? 'Alternar opção'}
      onClick={() => onChange(!checked)}
      className={`relative inline-flex shrink-0 items-center rounded-full transition-colors duration-150 focus:outline-none focus-visible:ring-2 focus-visible:ring-white/30 ${trackSize} ${trackColor}`}
    >
      <span
        className={`pointer-events-none inline-block rounded-full shadow-sm transition-transform duration-150 ${thumbSize} ${thumbColor} ${translate}`}
      />
    </button>
  );

  if (!label) return switchBtn;

  return (
    <div className="flex items-start justify-between gap-4 py-3 first:pt-0 last:pb-0">
      <div className="min-w-0">
        <div className="text-[13px] font-medium text-zinc-200">{label}</div>
        {description && <p className="mt-0.5 text-xs leading-relaxed text-zinc-500">{description}</p>}
      </div>
      <div className="pt-0.5">{switchBtn}</div>
    </div>
  );
}

interface StatusDotProps {
  tone: 'success' | 'warning' | 'danger' | 'neutral';
  pulse?: boolean;
}

export function StatusDot({ tone, pulse = false }: StatusDotProps) {
  const color =
    tone === 'success'
      ? 'bg-emerald-400'
      : tone === 'warning'
        ? 'bg-amber-400'
        : tone === 'danger'
          ? 'bg-rose-400'
          : 'bg-zinc-600';

  return (
    <span className="relative inline-flex h-2 w-2 shrink-0 items-center justify-center">
      {pulse && (
        <span className={`absolute inline-flex h-full w-full animate-ping rounded-full opacity-50 ${color}`} />
      )}
      <span className={`relative inline-flex h-2 w-2 rounded-full ${color}`} />
    </span>
  );
}

interface SegmentedOption<T extends string> {
  value: T;
  label: string;
}

interface SegmentedControlProps<T extends string> {
  options: Array<SegmentedOption<T>>;
  value: T;
  onChange: (value: T) => void;
  size?: 'sm' | 'md';
}

export function SegmentedControl<T extends string>({
  options,
  value,
  onChange,
  size = 'md',
}: SegmentedControlProps<T>) {
  return (
    <div className="inline-flex w-full rounded-lg border border-white/[0.08] bg-[#121215] p-0.5">
      {options.map((opt) => {
        const active = opt.value === value;
        return (
          <button
            key={opt.value}
            type="button"
            onClick={() => onChange(opt.value)}
            className={`flex-1 rounded-[7px] font-medium transition ${
              size === 'sm' ? 'px-2.5 py-1.5 text-[11px]' : 'px-3 py-1.5 text-xs'
            } ${
              active
                ? 'bg-white/[0.11] text-zinc-100 shadow-sm'
                : 'text-zinc-500 hover:text-zinc-300'
            }`}
          >
            {opt.label}
          </button>
        );
      })}
    </div>
  );
}

interface NoticeProps {
  tone: 'success' | 'error' | 'warning' | 'info';
  children: ReactNode;
  onDismiss?: () => void;
}

export function Notice({ tone, children, onDismiss }: NoticeProps) {
  const accent =
    tone === 'success'
      ? 'border-l-emerald-400 text-emerald-200/95'
      : tone === 'error'
        ? 'border-l-rose-400 text-rose-200/95'
        : tone === 'warning'
          ? 'border-l-amber-400 text-amber-200/95'
          : 'border-l-zinc-400 text-zinc-300';

  return (
    <div
      className={`flex items-start justify-between gap-3 rounded-lg border border-white/[0.06] border-l-2 bg-[#141418] px-3 py-2 text-xs leading-relaxed ${accent}`}
    >
      <div className="min-w-0 flex-1">{children}</div>
      {onDismiss && (
        <button
          type="button"
          onClick={onDismiss}
          className="shrink-0 text-zinc-500 transition hover:text-zinc-200"
          aria-label="Fechar"
        >
          ×
        </button>
      )}
    </div>
  );
}

interface FieldProps {
  label: string;
  htmlFor?: string;
  hint?: string;
  action?: ReactNode;
  children: ReactNode;
  className?: string;
}

export function Field({ label, htmlFor, hint, action, children, className = '' }: FieldProps) {
  const labelId = useId();
  return (
    <div className={className}>
      <div className="mb-1.5 flex items-center justify-between gap-2">
        <label id={labelId} htmlFor={htmlFor} className="text-xs font-medium text-zinc-300">
          {label}
        </label>
        {action}
      </div>
      <div aria-labelledby={!htmlFor ? labelId : undefined}>{children}</div>
      {hint && <p className="mt-1 text-[11px] leading-normal text-zinc-500">{hint}</p>}
    </div>
  );
}

interface EmptyStateProps {
  icon: ReactNode;
  title: string;
  description: string;
  action?: ReactNode;
}

export function EmptyState({ icon, title, description, action }: EmptyStateProps) {
  return (
    <div className="flex flex-col items-center justify-center rounded-xl border border-dashed border-white/[0.08] px-6 py-10 text-center">
      <div className="text-zinc-600">{icon}</div>
      <p className="mt-3 text-[13px] font-medium text-zinc-200">{title}</p>
      <p className="mt-1 max-w-xs text-xs leading-relaxed text-zinc-500">{description}</p>
      {action && <div className="mt-4">{action}</div>}
    </div>
  );
}

export interface SelectOption<T extends string = string> {
  value: T;
  label: string;
}

interface SelectProps<T extends string = string> {
  value: T;
  onChange: (value: T) => void;
  options: Array<SelectOption<T>>;
  placeholder?: string;
  className?: string;
}

export function Select<T extends string = string>({
  value,
  onChange,
  options,
  placeholder = 'Selecionar...',
  className = '',
}: SelectProps<T>) {
  const [open, setOpen] = useState(false);
  const [highlightedIdx, setHighlightedIdx] = useState(-1);
  const rootRef = useRef<HTMLDivElement>(null);
  const listboxId = useId();

  const selectedIndex = options.findIndex((o) => o.value === value);
  const selected = selectedIndex >= 0 ? options[selectedIndex] : undefined;

  useEffect(() => {
    if (!open) return;
    setHighlightedIdx(selectedIndex >= 0 ? selectedIndex : 0);
    const handlePointerDown = (e: MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [open, selectedIndex]);

  const handleTriggerKeyDown = (e: ReactKeyboardEvent<HTMLButtonElement>) => {
    if (options.length === 0) return;
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      if (!open) {
        setOpen(true);
        setHighlightedIdx(selectedIndex >= 0 ? selectedIndex : 0);
      } else {
        setHighlightedIdx((prev) => (prev + 1) % options.length);
      }
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      if (!open) {
        setOpen(true);
        setHighlightedIdx(selectedIndex >= 0 ? selectedIndex : options.length - 1);
      } else {
        setHighlightedIdx((prev) => (prev - 1 + options.length) % options.length);
      }
    } else if (e.key === 'Home' && open) {
      e.preventDefault();
      setHighlightedIdx(0);
    } else if (e.key === 'End' && open) {
      e.preventDefault();
      setHighlightedIdx(options.length - 1);
    } else if ((e.key === 'Enter' || e.key === ' ') && open && highlightedIdx >= 0) {
      e.preventDefault();
      const target = options[highlightedIdx];
      if (target) {
        onChange(target.value);
        setOpen(false);
      }
    }
  };

  return (
    <div ref={rootRef} className={`relative ${className}`}>
      <button
        type="button"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={open ? listboxId : undefined}
        aria-activedescendant={
          open && highlightedIdx >= 0 ? `${listboxId}-opt-${highlightedIdx}` : undefined
        }
        onClick={() => setOpen((v) => !v)}
        onKeyDown={handleTriggerKeyDown}
        className="flex w-full items-center justify-between gap-2 rounded-[10px] border border-white/[0.08] bg-[#0b0b0d] px-3 py-2 text-left text-xs text-zinc-100 transition hover:border-white/[0.18] focus:border-white/40 focus:outline-none"
      >
        <span className={`truncate ${selected ? 'text-zinc-100' : 'text-zinc-500'}`}>
          {selected?.label ?? placeholder}
        </span>
        <ChevronDown
          className={`h-3.5 w-3.5 shrink-0 text-zinc-500 transition-transform ${
            open ? 'rotate-180 text-zinc-300' : ''
          }`}
        />
      </button>

      {open && (
        <ul
          id={listboxId}
          role="listbox"
          className="absolute right-0 left-0 z-50 mt-1 max-h-60 overflow-y-auto rounded-[10px] border border-white/[0.12] bg-[#16161a] p-1 shadow-2xl shadow-black/60"
        >
          {options.map((opt, idx) => {
            const active = opt.value === value;
            const highlighted = idx === highlightedIdx;
            return (
              <li
                key={opt.value}
                id={`${listboxId}-opt-${idx}`}
                role="option"
                aria-selected={active}
              >
                <button
                  type="button"
                  onMouseEnter={() => setHighlightedIdx(idx)}
                  onClick={() => {
                    onChange(opt.value);
                    setOpen(false);
                  }}
                  className={`flex w-full items-center justify-between gap-2 rounded-md px-2.5 py-2 text-left text-xs transition ${
                    active || highlighted
                      ? 'bg-white/[0.1] font-medium text-zinc-100'
                      : 'text-zinc-300 hover:bg-white/[0.06] hover:text-zinc-100'
                  }`}
                >
                  <span className="truncate">{opt.label}</span>
                  {active && <Check className="h-3.5 w-3.5 shrink-0 text-zinc-100" />}
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
