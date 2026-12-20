import {
  AlertCircle,
  AlertTriangle,
  Check,
  CheckCircle2,
  ChevronDown,
  Info,
  X,
} from 'lucide-react';
import {
  type KeyboardEvent as ReactKeyboardEvent,
  type ReactNode,
  useEffect,
  useId,
  useRef,
  useState,
} from 'react';

interface FacebookBrandMarkProps {
  size?: 'sm' | 'md' | 'lg';
  statusTone?: 'success' | 'warning' | 'danger' | 'neutral';
  pulse?: boolean;
}

const EXTENSION_ICON_URL =
  typeof chrome !== 'undefined' && typeof chrome.runtime?.getURL === 'function'
    ? chrome.runtime.getURL('icons/icon-128.png')
    : 'icons/icon-128.png';

export function FacebookBrandMark({
  size = 'md',
  statusTone,
  pulse = false,
}: FacebookBrandMarkProps) {
  const boxCls =
    size === 'sm' ? 'h-8 w-8' : size === 'lg' ? 'h-10 w-10' : 'h-9 w-9';
  const dotColor =
    statusTone === 'success'
      ? 'bg-fb-green'
      : statusTone === 'warning'
        ? 'bg-fb-amber'
        : statusTone === 'danger'
          ? 'bg-fb-red'
          : 'bg-fb-muted';

  return (
    <span className={`relative inline-flex shrink-0 items-center justify-center ${boxCls}`}>
      <img
        src={EXTENSION_ICON_URL}
        alt="Marketplace AutoReply AI"
        className="h-full w-full rounded-[22%] object-cover shadow-sm"
      />
      {statusTone && (
        <span className="absolute -right-0.5 -bottom-0.5 inline-flex h-3 w-3 items-center justify-center rounded-full bg-fb-surface">
          {pulse && (
            <span
              className={`absolute inline-flex h-2 w-2 animate-ping rounded-full opacity-60 ${dotColor}`}
            />
          )}
          <span className={`relative inline-flex h-2 w-2 rounded-full ${dotColor}`} />
        </span>
      )}
    </span>
  );
}

interface ToggleProps {
  checked: boolean;
  onChange: (checked: boolean) => void;
  label?: string;
  ariaLabel?: string;
  description?: string;
  accent?: 'blue' | 'neutral' | 'emerald';
  size?: 'sm' | 'md';
  disabled?: boolean;
}

export function Toggle({
  checked,
  onChange,
  label,
  ariaLabel,
  description,
  accent = 'blue',
  size = 'md',
  disabled = false,
}: ToggleProps) {
  const trackSize = size === 'sm' ? 'h-5 w-9' : 'h-6 w-11';
  const thumbSize = size === 'sm' ? 'h-4 w-4' : 'h-5 w-5';
  const translate =
    size === 'sm'
      ? checked
        ? 'translate-x-[18px]'
        : 'translate-x-0.5'
      : checked
        ? 'translate-x-[22px]'
        : 'translate-x-0.5';
  const trackColor = checked
    ? accent === 'emerald'
      ? 'bg-fb-green'
      : accent === 'neutral'
        ? 'bg-fb-primary'
        : 'bg-fb-blue'
    : 'bg-fb-switch-off';

  const switchBtn = (
    <button
      type="button"
      role="switch"
      disabled={disabled}
      aria-checked={checked}
      aria-label={ariaLabel ?? label ?? 'Alternar opção'}
      onClick={() => onChange(!checked)}
      className={`relative inline-flex shrink-0 items-center rounded-full transition-colors duration-150 disabled:cursor-not-allowed disabled:opacity-45 ${trackSize} ${trackColor}`}
    >
      <span
        className={`pointer-events-none inline-block rounded-full bg-white shadow-sm transition-transform duration-150 ${thumbSize} ${translate}`}
      />
    </button>
  );

  if (!label) return switchBtn;

  return (
    <div className={`flex items-start justify-between gap-4 py-3 first:pt-0 last:pb-0 ${disabled ? 'opacity-55' : ''}`}>
      <div className="min-w-0">
        <div className="text-[15px] font-medium leading-[1.3333] text-fb-primary">{label}</div>
        {description && (
          <p className="mt-0.5 text-[13px] leading-[1.3] text-fb-secondary-text">
            {description}
          </p>
        )}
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
      ? 'bg-fb-green'
      : tone === 'warning'
        ? 'bg-fb-amber'
        : tone === 'danger'
          ? 'bg-fb-red'
          : 'bg-fb-muted';

  return (
    <span className="relative inline-flex h-2.5 w-2.5 shrink-0 items-center justify-center">
      {pulse && (
        <span
          className={`absolute inline-flex h-full w-full animate-ping rounded-full opacity-50 ${color}`}
        />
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
  ariaLabel?: string;
}

export function SegmentedControl<T extends string>({
  options,
  value,
  onChange,
  size = 'md',
  ariaLabel,
}: SegmentedControlProps<T>) {
  const handleKeyDown = (e: ReactKeyboardEvent<HTMLButtonElement>, idx: number) => {
    if (options.length === 0) return;
    let nextIdx = -1;
    if (e.key === 'ArrowRight' || e.key === 'ArrowDown') {
      nextIdx = (idx + 1) % options.length;
    } else if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') {
      nextIdx = (idx - 1 + options.length) % options.length;
    } else if (e.key === 'Home') {
      nextIdx = 0;
    } else if (e.key === 'End') {
      nextIdx = options.length - 1;
    }
    if (nextIdx >= 0) {
      e.preventDefault();
      const target = options[nextIdx];
      if (target) onChange(target.value);
      const group = e.currentTarget.parentElement;
      const buttons = group?.querySelectorAll<HTMLButtonElement>('[role="radio"]');
      buttons?.[nextIdx]?.focus();
    }
  };

  return (
    <div
      role="radiogroup"
      aria-label={ariaLabel}
      className="inline-flex w-full rounded-[10px] bg-fb-input-bar p-1"
    >
      {options.map((opt, idx) => {
        const active = opt.value === value;
        return (
          <button
            key={opt.value}
            type="button"
            role="radio"
            aria-checked={active}
            tabIndex={active ? 0 : -1}
            onClick={() => onChange(opt.value)}
            onKeyDown={(e) => handleKeyDown(e, idx)}
            className={`flex-1 rounded-lg font-semibold transition ${
              size === 'sm' ? 'px-2.5 py-1.5 text-[12px]' : 'px-3 py-1.5 text-[13px]'
            } ${
              active
                ? 'bg-fb-surface text-fb-blue-text shadow-fb-card'
                : 'text-fb-secondary-text hover:text-fb-primary'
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
  const styles =
    tone === 'success'
      ? 'bg-fb-green-soft text-fb-green-text border-fb-green/25'
      : tone === 'error'
        ? 'bg-fb-red-soft text-fb-red-text border-fb-red/25'
        : tone === 'warning'
          ? 'bg-fb-amber-soft text-fb-amber-text border-fb-amber/30'
          : 'bg-fb-active text-fb-blue-text border-fb-blue/25';

  const Icon =
    tone === 'success'
      ? CheckCircle2
      : tone === 'error'
        ? AlertCircle
        : tone === 'warning'
          ? AlertTriangle
          : Info;

  const isAssertive = tone === 'error' || tone === 'warning';

  return (
    <div
      role={isAssertive ? 'alert' : 'status'}
      aria-live={isAssertive ? 'assertive' : 'polite'}
      className={`flex items-start gap-2.5 rounded-xl border px-3.5 py-2.5 text-[12px] leading-snug ${styles}`}
    >
      <Icon className="mt-0.5 h-4 w-4 shrink-0" />
      <div className="min-w-0 flex-1">{children}</div>
      {onDismiss && (
        <button
          type="button"
          onClick={onDismiss}
          className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-full opacity-75 transition hover:bg-current/10 hover:opacity-100"
          aria-label="Fechar aviso"
        >
          <X className="h-3.5 w-3.5" />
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
  children: ReactNode | ((controlId: string) => ReactNode);
  className?: string;
  disabled?: boolean;
}

export function Field({
  label,
  htmlFor,
  hint,
  action,
  children,
  className = '',
  disabled = false,
}: FieldProps) {
  const generatedId = useId();
  const controlId = htmlFor ?? generatedId;
  const content = typeof children === 'function' ? children(controlId) : children;

  return (
    <div className={`${disabled ? 'opacity-60' : ''} ${className}`}>
      <div className="mb-1.5 flex items-center justify-between gap-2">
        <label
          htmlFor={controlId}
          className={`text-[14px] font-semibold leading-[1.35] text-fb-primary ${
            disabled ? 'cursor-not-allowed' : ''
          }`}
        >
          {label}
        </label>
        {action}
      </div>
      {content}
      {hint && <p className="mt-1 text-[13px] leading-[1.3] text-fb-secondary-text">{hint}</p>}
    </div>
  );
}

interface EmptyStateProps {
  icon: ReactNode;
  title: string;
  description?: string;
  action?: ReactNode;
}

export function EmptyState({ icon, title, description, action }: EmptyStateProps) {
  return (
    <div className="fb-card flex flex-col items-center justify-center px-6 py-10 text-center">
      <div className="flex h-12 w-12 items-center justify-center rounded-full bg-fb-secondary text-fb-secondary-text">
        {icon}
      </div>
      <p className="mt-3 text-[17px] font-bold leading-[1.2] text-fb-primary">{title}</p>
      {description && (
        <p className="mt-1 max-w-xs text-[14px] leading-[1.35] text-fb-secondary-text">
          {description}
        </p>
      )}
      {action && <div className="mt-4">{action}</div>}
    </div>
  );
}

export interface SelectOption<T extends string = string> {
  value: T;
  label: string;
}

interface SelectProps<T extends string = string> {
  id?: string;
  value: T;
  onChange: (value: T) => void;
  options: Array<SelectOption<T>>;
  placeholder?: string;
  className?: string;
  disabled?: boolean;
  ariaLabel?: string;
}

export function Select<T extends string = string>({
  id,
  value,
  onChange,
  options,
  placeholder = 'Selecionar...',
  className = '',
  disabled = false,
  ariaLabel,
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
      if (e.key === 'Escape' || e.key === 'Tab') setOpen(false);
    };
    document.addEventListener('mousedown', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [open, selectedIndex]);

  const handleTriggerKeyDown = (e: ReactKeyboardEvent<HTMLButtonElement>) => {
    if (disabled || options.length === 0) return;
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
        id={id}
        type="button"
        disabled={disabled}
        aria-label={ariaLabel}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={open ? listboxId : undefined}
        aria-activedescendant={
          open && highlightedIdx >= 0 ? `${listboxId}-opt-${highlightedIdx}` : undefined
        }
        onClick={() => setOpen((v) => !v)}
        onKeyDown={handleTriggerKeyDown}
        className={`flex min-h-[38px] w-full items-center justify-between gap-2 rounded-xl border px-3 py-2 text-left text-[14px] transition disabled:cursor-not-allowed disabled:opacity-55 ${
          open
            ? 'border-fb-blue bg-fb-input ring-2 ring-fb-blue/20'
            : 'border-fb-input-border bg-fb-input hover:border-fb-secondary-text'
        }`}
      >
        <span className={`truncate ${selected ? 'text-fb-primary' : 'text-fb-secondary-text'}`}>
          {selected?.label ?? placeholder}
        </span>
        <ChevronDown
          className={`h-4 w-4 shrink-0 text-fb-secondary-text transition-transform ${
            open ? 'rotate-180 text-fb-blue-text' : ''
          }`}
        />
      </button>

      {open && (
        <ul
          id={listboxId}
          role="listbox"
          className="absolute right-0 left-0 z-50 mt-1.5 max-h-60 overflow-y-auto rounded-xl border border-fb-divider-subtle bg-fb-popover p-1.5 shadow-fb-popover"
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
                  className={`flex w-full items-center justify-between gap-2 rounded-lg px-2.5 py-2 text-left text-[14px] transition ${
                    active
                      ? 'bg-fb-active font-semibold text-fb-blue-text'
                      : highlighted
                        ? 'bg-fb-hover text-fb-primary'
                        : 'text-fb-primary hover:bg-fb-hover'
                  }`}
                >
                  <span className="truncate">{opt.label}</span>
                  {active && <Check className="h-4 w-4 shrink-0 text-fb-blue" />}
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

/* Novos primitivos extraídos do sistema de design */

interface SectionHeaderProps {
  title: string;
  description?: string;
  actions?: ReactNode;
}

export function SectionHeader({ title, description, actions }: SectionHeaderProps) {
  return (
    <header className="flex flex-wrap items-start justify-between gap-x-4 gap-y-3">
      <div className="min-w-[240px] flex-1 space-y-1">
        <h2 className="text-[24px] font-bold leading-[1.1667] tracking-[-0.015em] text-fb-primary">
          {title}
        </h2>
        {description && (
          <p className="max-w-[65ch] text-[15px] leading-[1.3333] text-fb-secondary-text">
            {description}
          </p>
        )}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </header>
  );
}

interface CardHeaderProps {
  title: string;
  description?: string;
  actions?: ReactNode;
  bordered?: boolean;
}

export function CardHeader({ title, description, actions, bordered = false }: CardHeaderProps) {
  return (
    <div
      className={`flex flex-wrap items-start justify-between gap-3 ${
        bordered ? 'border-b border-fb-divider-subtle pb-3.5' : ''
      }`}
    >
      <div className="min-w-0 space-y-0.5">
        <h3 className="text-[17px] font-bold leading-[1.2] text-fb-primary">{title}</h3>
        {description && (
          <p className="text-[13px] leading-[1.3] text-fb-secondary-text">{description}</p>
        )}
      </div>
      {actions && <div className="flex shrink-0 flex-wrap items-center gap-2">{actions}</div>}
    </div>
  );
}

export type BadgeTone = 'neutral' | 'blue' | 'green' | 'amber' | 'red' | 'purple' | 'counter';

interface BadgeProps {
  tone?: BadgeTone;
  children: ReactNode;
  className?: string;
  mono?: boolean;
}

const BADGE_TONE_CLASS: Record<BadgeTone, string> = {
  neutral: 'bg-fb-secondary text-fb-secondary-text',
  blue: 'bg-fb-active text-fb-blue-text',
  green: 'bg-fb-green-soft text-fb-green-text',
  amber: 'bg-fb-amber-soft text-fb-amber-text',
  red: 'bg-fb-red-soft text-fb-red-text',
  purple: 'bg-fb-purple-soft text-fb-purple-text',
  counter: 'bg-fb-red-badge text-white min-w-[18px] justify-center',
};

export function Badge({ tone = 'neutral', children, className = '', mono = false }: BadgeProps) {
  return (
    <span
      className={`inline-flex shrink-0 items-center rounded-full px-2 py-0.5 text-[11px] font-semibold leading-none tabular-nums ${
        BADGE_TONE_CLASS[tone]
      } ${mono ? 'font-mono' : ''} ${className}`}
    >
      {children}
    </span>
  );
}

interface FilterChipProps {
  active: boolean;
  onClick: () => void;
  children: ReactNode;
  size?: 'sm' | 'md';
}

export function FilterChip({ active, onClick, children, size = 'sm' }: FilterChipProps) {
  return (
    <button
      type="button"
      aria-pressed={active}
      onClick={onClick}
      className={`inline-flex shrink-0 items-center rounded-full font-semibold transition ${
        size === 'sm' ? 'h-7 px-3 text-[12px]' : 'h-9 px-3.5 text-[13px]'
      } ${
        active
          ? 'bg-fb-tint text-fb-blue-text hover:bg-fb-tint-hover'
          : 'bg-fb-secondary text-fb-primary hover:bg-fb-secondary-hover'
      }`}
    >
      {children}
    </button>
  );
}

interface ProgressBarProps {
  value: number;
  label?: string;
}

export function ProgressBar({ value, label }: ProgressBarProps) {
  const clamped = Math.max(0, Math.min(100, Math.round(value)));
  return (
    <div
      role="progressbar"
      aria-valuenow={clamped}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-label={label ?? 'Progresso'}
      className="h-2 w-full overflow-hidden rounded-full bg-fb-secondary"
    >
      <div
        className="h-full rounded-full bg-fb-blue transition-[width] duration-300"
        style={{ width: `${clamped}%` }}
      />
    </div>
  );
}

interface CollapsibleProps {
  title: ReactNode;
  description?: string;
  badge?: ReactNode;
  open: boolean;
  onToggle: () => void;
  children: ReactNode;
  compact?: boolean;
}

export function Collapsible({
  title,
  description,
  badge,
  open,
  onToggle,
  children,
  compact = false,
}: CollapsibleProps) {
  const panelId = useId();
  return (
    <div className={compact ? '' : 'fb-card overflow-hidden'}>
      <button
        type="button"
        aria-expanded={open}
        aria-controls={panelId}
        onClick={onToggle}
        className={
          compact
            ? 'inline-flex items-center gap-1 text-[12px] font-semibold text-fb-blue-text hover:underline'
            : 'flex w-full items-center justify-between gap-3 px-4 py-3.5 text-left transition hover:bg-fb-hover'
        }
      >
        {compact ? (
          <>
            <ChevronDown
              className={`h-3.5 w-3.5 transition-transform ${open ? 'rotate-180' : ''}`}
            />
            <span>{title}</span>
          </>
        ) : (
          <>
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2 text-[14px] font-semibold text-fb-primary">
                <span>{title}</span>
                {badge}
              </div>
              {description && (
                <p className="mt-0.5 text-[12px] leading-snug text-fb-secondary-text">
                  {description}
                </p>
              )}
            </div>
            <ChevronDown
              className={`h-4 w-4 shrink-0 text-fb-secondary-text transition-transform ${
                open ? 'rotate-180 text-fb-blue-text' : ''
              }`}
            />
          </>
        )}
      </button>

      {open && (
        <div
          id={panelId}
          className={compact ? 'mt-2' : 'space-y-4 border-t border-fb-divider-subtle px-4 py-4'}
        >
          {children}
        </div>
      )}
    </div>
  );
}

interface SkeletonProps {
  className?: string;
}

export function Skeleton({ className = '' }: SkeletonProps) {
  return <div aria-hidden="true" className={`fb-skeleton ${className}`} />;
}
