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
}

export function Toggle({
  checked,
  onChange,
  label,
  ariaLabel,
  description,
  accent = 'blue',
  size = 'md',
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
      aria-checked={checked}
      aria-label={ariaLabel ?? label ?? 'Alternar opção'}
      onClick={() => onChange(!checked)}
      className={`relative inline-flex shrink-0 items-center rounded-full transition-colors duration-150 ${trackSize} ${trackColor}`}
    >
      <span
        className={`pointer-events-none inline-block rounded-full bg-white shadow-sm transition-transform duration-150 ${thumbSize} ${translate}`}
      />
    </button>
  );

  if (!label) return switchBtn;

  return (
    <div className="flex items-start justify-between gap-4 py-3 first:pt-0 last:pb-0">
      <div className="min-w-0">
        <div className="text-[14px] font-medium text-fb-primary">{label}</div>
        {description && (
          <p className="mt-0.5 text-[12px] leading-relaxed text-fb-secondary-text">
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
}

export function SegmentedControl<T extends string>({
  options,
  value,
  onChange,
  size = 'md',
}: SegmentedControlProps<T>) {
  return (
    <div className="inline-flex w-full rounded-lg bg-fb-input p-1">
      {options.map((opt) => {
        const active = opt.value === value;
        return (
          <button
            key={opt.value}
            type="button"
            onClick={() => onChange(opt.value)}
            className={`flex-1 rounded-md font-semibold transition ${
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

  return (
    <div
      className={`flex items-start gap-2.5 rounded-lg border px-3 py-2.5 text-[12.5px] leading-snug ${styles}`}
    >
      <Icon className="mt-0.5 h-4 w-4 shrink-0" />
      <div className="min-w-0 flex-1">{children}</div>
      {onDismiss && (
        <button
          type="button"
          onClick={onDismiss}
          className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-full opacity-75 transition hover:opacity-100 hover:bg-fb-hover/50"
          aria-label="Fechar"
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
  children: ReactNode;
  className?: string;
}

export function Field({ label, htmlFor, hint, action, children, className = '' }: FieldProps) {
  const labelId = useId();
  return (
    <div className={className}>
      <div className="mb-1.5 flex items-center justify-between gap-2">
        <label id={labelId} htmlFor={htmlFor} className="text-[13px] font-semibold text-fb-primary">
          {label}
        </label>
        {action}
      </div>
      <div aria-labelledby={!htmlFor ? labelId : undefined}>{children}</div>
      {hint && <p className="mt-1 text-[12px] leading-snug text-fb-secondary-text">{hint}</p>}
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
    <div className="fb-card flex flex-col items-center justify-center px-6 py-10 text-center">
      <div className="flex h-12 w-12 items-center justify-center rounded-full bg-fb-secondary text-fb-secondary-text">
        {icon}
      </div>
      <p className="mt-3 text-[15px] font-bold text-fb-primary">{title}</p>
      <p className="mt-1 max-w-xs text-[13px] leading-relaxed text-fb-secondary-text">
        {description}
      </p>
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
        className={`flex w-full items-center justify-between gap-2 rounded-lg border px-3 py-2 text-left text-[13px] transition ${
          open
            ? 'border-fb-blue bg-fb-surface ring-2 ring-fb-blue/20'
            : 'border-transparent bg-fb-input hover:bg-fb-input-hover'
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
          className="absolute right-0 left-0 z-50 mt-1.5 max-h-60 overflow-y-auto rounded-lg border border-fb-divider-subtle bg-fb-surface p-1.5 shadow-fb-popover"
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
                  className={`flex w-full items-center justify-between gap-2 rounded-md px-2.5 py-2 text-left text-[13px] transition ${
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
