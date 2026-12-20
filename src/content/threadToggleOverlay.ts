import { DS_FONT_FAMILY, DS_TOKENS } from '../shared/designTokens';
import type { SelectorOverrides, ThreadState } from '../shared/types';
import {
  detectDarkSurface,
  findAllChatPanes,
  isDarkColor,
  isFloatingChatPane,
  parseRgb,
} from './selectors';
import { extractPaneHeaderMeta, type PaneHeaderMeta } from './threadParser';

export interface ThreadToggleOverlayCallbacks {
  getOverrides: () => SelectorOverrides;
  getThreadStates: () => Record<string, ThreadState>;
  isGlobalEnabled: () => boolean;
  onToggleThread: (meta: PaneHeaderMeta, nextEnabled: boolean) => void;
  isContextValid: () => boolean;
}

interface ButtonStyleSnapshot {
  height: string;
  borderRadius: string;
  backgroundColor: string;
  color: string;
  fontFamily: string;
  fontSize: string;
  fontWeight: string;
  hoverBg: string;
  isDarkSurface: boolean;
  gapBeforePx: number;
}

interface ActionRowMatch {
  row: HTMLElement;
  referenceButton: HTMLElement;
  referenceSlot: HTMLElement;
  usesFlexGap: boolean;
  isGridRow: boolean;
  siblingCount: number;
}

interface ToggleEntry {
  mode: 'inline' | 'floating';
  wrapper: HTMLDivElement;
  button: HTMLButtonElement;
  dot: HTMLSpanElement;
  label: HTMLSpanElement;
  meta: PaneHeaderMeta;
  currentOn: boolean;
  compact: boolean;
  styleSnap: ButtonStyleSnapshot;
  attachedRow?: HTMLElement;
}

const FALLBACK_OVERLAY_ATTR = 'data-fb-autoreply-thread-toggles';
const TOGGLE_ATTR = 'data-fb-autoreply-thread-toggle';
const INTERACTIVE_SELECTOR = '[role="button"], button, a[href], [role="link"]';

const ACTION_BUTTON_LABELS = [
  'mark as sold',
  'marcar como vendido',
  'mark as available',
  'marcar como disponível',
  'marcar como disponivel',
  'mark as pending',
  'marcar como pendente',
  'more options',
  'mais opções',
  'mais opcoes',
  'view listing',
  'ver anúncio',
  'ver anuncio',
  'view buyer',
  'ver comprador',
  'view seller',
  'ver vendedor',
  'see profile',
  'ver perfil',
  'rate buyer',
  'avaliar comprador',
  'rate seller',
  'avaliar vendedor',
];

const DARK_FALLBACK_STYLE: ButtonStyleSnapshot = {
  height: '36px',
  borderRadius: '8px',
  backgroundColor: DS_TOKENS.dark.secondary,
  color: DS_TOKENS.dark.textPrimary,
  fontFamily: DS_FONT_FAMILY,
  fontSize: '14px',
  fontWeight: '600',
  hoverBg: DS_TOKENS.dark.secondaryHover,
  isDarkSurface: true,
  gapBeforePx: 8,
};

const LIGHT_FALLBACK_STYLE: ButtonStyleSnapshot = {
  height: '36px',
  borderRadius: '8px',
  backgroundColor: DS_TOKENS.light.secondary,
  color: DS_TOKENS.light.textPrimary,
  fontFamily: DS_FONT_FAMILY,
  fontSize: '14px',
  fontWeight: '600',
  hoverBg: DS_TOKENS.light.secondaryHover,
  isDarkSurface: false,
  gapBeforePx: 8,
};

function detectPageFallbackStyle(pane: HTMLElement): ButtonStyleSnapshot {
  return detectDarkSurface([pane, document.body, document.documentElement], false)
    ? DARK_FALLBACK_STYLE
    : LIGHT_FALLBACK_STYLE;
}

function isActionButtonText(el: HTMLElement): boolean {
  const text = (el.textContent ?? '').replace(/\s+/g, ' ').trim().toLowerCase();
  const aria = (el.getAttribute('aria-label') ?? '').replace(/\s+/g, ' ').trim().toLowerCase();
  if (!text && !aria) return false;
  return ACTION_BUTTON_LABELS.some(
    (label) =>
      text === label ||
      aria === label ||
      (text.length > 0 && text.length <= 28 && text.includes(label))
  );
}

function isVisible(el: HTMLElement): boolean {
  if (typeof window === 'undefined' || !window.getComputedStyle) return true;
  const style = window.getComputedStyle(el);
  if (style.display === 'none' || style.visibility === 'hidden' || style.opacity === '0') {
    return false;
  }
  const rect = el.getBoundingClientRect();
  return rect.width > 0 && rect.height > 0;
}

function hasInteractiveChild(el: HTMLElement): boolean {
  return el.matches(INTERACTIVE_SELECTOR) || Boolean(el.querySelector(INTERACTIVE_SELECTOR));
}

function getInteractiveTarget(el: HTMLElement): HTMLElement | null {
  return el.matches(INTERACTIVE_SELECTOR)
    ? el
    : el.querySelector<HTMLElement>(INTERACTIVE_SELECTOR);
}

function childrenSitOnSingleHorizontalRow(children: HTMLElement[]): boolean {
  if (children.length < 2) return false;
  const rects = children.map((c) => c.getBoundingClientRect());
  // Se os rects forem válidos, confirma alinhamento horizontal na mesma faixa vertical
  if (rects.every((r) => r.height > 0 && r.width > 0)) {
    const tops = rects.map((r) => r.top + r.height / 2);
    const minCenter = Math.min(...tops);
    const maxCenter = Math.max(...tops);
    return maxCenter - minCenter <= 12;
  }
  return true;
}

/**
 * Encontra a barra horizontal nativa de ações do anúncio (ex.: "View buyer" / "Mark as sold" / "More options")
 * dentro do painel da conversa — suporta botões (`[role="button"]`), links (`<a>`) e barras `flex` ou `grid`.
 */
function findActionButtonsRow(
  chatPane: HTMLElement,
  composer: HTMLElement
): ActionRowMatch | null {
  const candidates = Array.from(
    chatPane.querySelectorAll<HTMLElement>(INTERACTIVE_SELECTOR)
  ).filter((el) => {
    if (el.closest(`[${TOGGLE_ATTR}]`)) return false;
    if (composer.contains(el) || el.contains(composer)) return false;
    if (!isVisible(el)) return false;
    return isActionButtonText(el);
  });

  if (candidates.length === 0) return null;

  // Prefere "More options" / "Mais opções" como botão de referência por ficar à direita
  const ordered = [...candidates].sort((a, b) => {
    const at = (a.textContent ?? '').toLowerCase();
    const bt = (b.textContent ?? '').toLowerCase();
    const aMore = at.includes('more options') || at.includes('mais opç') || at.includes('mais opc');
    const bMore = bt.includes('more options') || bt.includes('mais opç') || bt.includes('mais opc');
    if (aMore !== bMore) return aMore ? -1 : 1;
    return 0;
  });

  const paneRect = chatPane.getBoundingClientRect();

  for (const btn of ordered) {
    let cur: HTMLElement | null = btn.parentElement;
    for (let depth = 0; depth < 6 && cur && cur !== chatPane; depth++) {
      if (cur.contains(composer)) break;
      const rowRect = cur.getBoundingClientRect();
      if (rowRect.height > 76 || rowRect.width < Math.min(180, paneRect.width * 0.5)) {
        cur = cur.parentElement;
        continue;
      }

      const cs = window.getComputedStyle(cur);
      const isHorizontalFlex =
        (cs.display === 'flex' || cs.display === 'inline-flex') &&
        cs.flexDirection !== 'column' &&
        cs.flexDirection !== 'column-reverse';
      const isGrid = cs.display === 'grid' || cs.display === 'inline-grid';

      if (isHorizontalFlex || isGrid) {
        const directChildren = Array.from(cur.children).filter(
          (child): child is HTMLElement =>
            child instanceof HTMLElement &&
            !child.hasAttribute(TOGGLE_ATTR) &&
            isVisible(child)
        );
        const interactiveChildren = directChildren.filter(hasInteractiveChild);
        const childrenWithActionBtn = interactiveChildren.filter((child) =>
          child.matches(INTERACTIVE_SELECTOR)
            ? isActionButtonText(child)
            : Boolean(
                Array.from(child.querySelectorAll<HTMLElement>(INTERACTIVE_SELECTOR)).some(
                  isActionButtonText
                )
              )
        );

        const isRowMatch =
          childrenWithActionBtn.length >= 2 ||
          (childrenWithActionBtn.length >= 1 &&
            interactiveChildren.length >= 2 &&
            interactiveChildren.length <= 4 &&
            childrenSitOnSingleHorizontalRow(interactiveChildren));

        if (isRowMatch) {
          const lastSlot = interactiveChildren[interactiveChildren.length - 1] ?? btn;
          const refBtn = getInteractiveTarget(lastSlot) ?? btn;
          const gapRaw = parseFloat(cs.columnGap || cs.gap || '0');
          return {
            row: cur,
            referenceButton: refBtn,
            referenceSlot: lastSlot,
            usesFlexGap: Number.isFinite(gapRaw) && gapRaw > 0,
            isGridRow: isGrid,
            siblingCount: interactiveChildren.length,
          };
        }
      }

      cur = cur.parentElement;
    }
  }

  return null;
}

function findFirstVisibleBg(el: HTMLElement): string | null {
  const candidates: Array<Element | null> = [
    el,
    el.querySelector('div, span'),
    el.parentElement,
  ];
  for (const node of candidates) {
    if (!(node instanceof HTMLElement)) continue;
    const bg = window.getComputedStyle(node).backgroundColor;
    const rgb = parseRgb(bg);
    if (rgb && rgb[3] > 0.08) {
      return bg;
    }
  }
  return null;
}

function readButtonStyle(refBtn: HTMLElement, usesFlexGap: boolean, refSlot: HTMLElement): ButtonStyleSnapshot {
  const cs = window.getComputedStyle(refBtn);
  const textNode =
    refBtn.querySelector<HTMLElement>('span') ?? refBtn;
  const textCs = window.getComputedStyle(textNode);
  const slotCs = window.getComputedStyle(refSlot);
  const rect = refBtn.getBoundingClientRect();

  // Detecta tema real do Facebook pela cor do texto / fundo real do botão irmão
  const textColor = textCs.color || cs.color;
  const detectedBg = findFirstVisibleBg(refBtn);
  const textIsLight = !isDarkColor(textColor, false);
  const isDarkSurface = textIsLight || Boolean(detectedBg && isDarkColor(detectedBg, true));

  const slotMarginLeft = parseFloat(slotCs.marginLeft || '0');
  const slotMarginRight = parseFloat(slotCs.marginRight || '0');
  const slotPadLeft = parseFloat(slotCs.paddingLeft || '0');
  const inferredGap = usesFlexGap
    ? 0
    : Math.max(
        6,
        Math.min(12, Math.round(slotMarginLeft || slotMarginRight || slotPadLeft || 8))
      );

  const heightPx = rect.height >= 26 && rect.height <= 46 ? Math.round(rect.height) : 36;

  return {
    height: `${heightPx}px`,
    borderRadius: cs.borderRadius && cs.borderRadius !== '0px' ? cs.borderRadius : '8px',
    backgroundColor:
      detectedBg ??
      (isDarkSurface ? 'rgba(255, 255, 255, 0.1)' : '#e2e5e9'),
    color: textColor || (isDarkSurface ? '#e2e5e9' : '#080809'),
    fontFamily: textCs.fontFamily || cs.fontFamily || DS_FONT_FAMILY,
    fontSize: textCs.fontSize || cs.fontSize || '14px',
    fontWeight: textCs.fontWeight || cs.fontWeight || '600',
    hoverBg: isDarkSurface ? 'rgba(255, 255, 255, 0.16)' : '#d6d9de',
    isDarkSurface,
    gapBeforePx: inferredGap,
  };
}

function getInlineBaseBg(styleSnap: ButtonStyleSnapshot, mode: 'on' | 'global_off' | 'off' | 'paused'): string {
  const palette = styleSnap.isDarkSurface ? DS_TOKENS.dark : DS_TOKENS.light;
  if (mode === 'off') return palette.redOverlayBg;
  if (mode === 'paused') return palette.amberOverlayBg;
  return styleSnap.backgroundColor;
}

function getInlineHoverBg(styleSnap: ButtonStyleSnapshot, mode: 'on' | 'global_off' | 'off' | 'paused'): string {
  const palette = styleSnap.isDarkSurface ? DS_TOKENS.dark : DS_TOKENS.light;
  if (mode === 'off') return palette.redOverlayHoverBg;
  if (mode === 'paused') return palette.amberOverlayHoverBg;
  return styleSnap.hoverBg;
}

export class ThreadToggleOverlay {
  private fallbackContainer: HTMLDivElement | null = null;
  private entries = new Map<string, ToggleEntry>();
  private gridOriginalCols = new WeakMap<HTMLElement, string>();
  private rafId: number | null = null;
  private observer: MutationObserver | null = null;
  private pollTimer: number | null = null;
  private started = false;
  private lastUrl = '';

  private readonly onReposition = () => {
    this.scheduleSync();
  };

  constructor(private readonly callbacks: ThreadToggleOverlayCallbacks) {}

  start(): void {
    if (this.started || typeof document === 'undefined' || !document.body) return;
    this.started = true;
    this.lastUrl = location.href;

    this.observer = new MutationObserver((mutations) => {
      if (!this.callbacks.isContextValid()) {
        this.stop();
        return;
      }
      // Ignora mutações geradas apenas pelo próprio botão da extensão
      const onlyOwn = mutations.every((m) => {
        const target = m.target as HTMLElement | null;
        if (target?.closest?.(`[${TOGGLE_ATTR}], [${FALLBACK_OVERLAY_ATTR}]`)) {
          return true;
        }
        const nodes = [...Array.from(m.addedNodes), ...Array.from(m.removedNodes)];
        return (
          nodes.length > 0 &&
          nodes.every(
            (n) =>
              n instanceof HTMLElement &&
              (n.hasAttribute(TOGGLE_ATTR) || n.hasAttribute(FALLBACK_OVERLAY_ATTR))
          )
        );
      });
      if (onlyOwn) return;
      this.scheduleSync();
    });
    this.observer.observe(document.body, {
      childList: true,
      subtree: true,
    });

    window.addEventListener('resize', this.onReposition, { passive: true });
    window.addEventListener('scroll', this.onReposition, { passive: true, capture: true });

    this.pollTimer = window.setInterval(() => {
      if (!this.callbacks.isContextValid()) {
        this.stop();
        return;
      }
      if (location.href !== this.lastUrl) {
        this.lastUrl = location.href;
      }
      this.scheduleSync();
    }, 900);

    this.syncNow();
  }

  stop(): void {
    this.started = false;
    if (this.rafId !== null) {
      window.cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
    if (this.pollTimer !== null) {
      window.clearInterval(this.pollTimer);
      this.pollTimer = null;
    }
    this.observer?.disconnect();
    this.observer = null;
    window.removeEventListener('resize', this.onReposition);
    window.removeEventListener('scroll', this.onReposition, { capture: true });

    for (const entry of this.entries.values()) {
      this.restoreGridRow(entry.attachedRow);
      entry.wrapper.remove();
    }
    this.entries.clear();

    if (this.fallbackContainer) {
      this.fallbackContainer.remove();
      this.fallbackContainer = null;
    }
  }

  public refresh(): void {
    if (!this.started) return;
    this.scheduleSync();
  }

  private applyGridRow(row: HTMLElement, siblingCount: number): void {
    if (!this.gridOriginalCols.has(row)) {
      this.gridOriginalCols.set(row, row.style.gridTemplateColumns);
    }
    const desired = `repeat(${siblingCount}, minmax(0px, 1fr)) auto`;
    if (
      row.style.gridTemplateColumns !== desired &&
      row.style.gridTemplateColumns !== `repeat(${siblingCount}, minmax(0, 1fr)) auto`
    ) {
      row.style.gridTemplateColumns = desired;
    }
  }

  private restoreGridRow(row?: HTMLElement): void {
    if (!row || !this.gridOriginalCols.has(row)) return;
    row.style.gridTemplateColumns = this.gridOriginalCols.get(row) ?? '';
    this.gridOriginalCols.delete(row);
  }

  private ensureFallbackContainer(): HTMLDivElement | null {
    if (typeof document === 'undefined' || !document.body) return null;
    if (this.fallbackContainer && this.fallbackContainer.isConnected) return this.fallbackContainer;

    const existing = document.querySelector<HTMLDivElement>(`[${FALLBACK_OVERLAY_ATTR}="1"]`);
    if (existing) existing.remove();

    const root = document.createElement('div');
    root.setAttribute(FALLBACK_OVERLAY_ATTR, '1');
    Object.assign(root.style, {
      position: 'fixed',
      inset: '0',
      pointerEvents: 'none',
      zIndex: '2147483640',
    });
    document.body.appendChild(root);
    this.fallbackContainer = root;
    return root;
  }

  private getVisualMode(opts: {
    aiDisabled: boolean;
    humanPausedUntil?: number;
    globalEnabled: boolean;
  }): 'on' | 'global_off' | 'off' | 'paused' {
    if (opts.aiDisabled) return 'off';
    if (opts.humanPausedUntil && opts.humanPausedUntil > Date.now()) return 'paused';
    return opts.globalEnabled ? 'on' : 'global_off';
  }

  private createEntry(
    meta: PaneHeaderMeta,
    mode: 'inline' | 'floating',
    compact: boolean,
    styleSnap: ButtonStyleSnapshot
  ): ToggleEntry {
    const wrapper = document.createElement('div');
    wrapper.setAttribute(TOGGLE_ATTR, '1');
    wrapper.setAttribute('data-thread-id', meta.threadId);
    Object.assign(wrapper.style, {
      display: 'inline-flex',
      alignItems: 'stretch',
      flex: '0 0 auto',
      flexShrink: '0',
      boxSizing: 'border-box',
      pointerEvents: 'auto',
    });

    const btn = document.createElement('button');
    btn.type = 'button';
    btn.setAttribute('role', 'switch');
    Object.assign(btn.style, {
      display: 'inline-flex',
      alignItems: 'center',
      justifyContent: 'center',
      gap: '6px',
      border: 'none',
      outline: 'none',
      cursor: 'pointer',
      whiteSpace: 'nowrap',
      userSelect: 'none',
      lineHeight: '1',
      transition:
        'background-color 200ms cubic-bezier(0.08, 0.52, 0.52, 1), opacity 200ms cubic-bezier(0.08, 0.52, 0.52, 1)',
      boxSizing: 'border-box',
    });

    const dot = document.createElement('span');
    Object.assign(dot.style, {
      width: '7px',
      height: '7px',
      borderRadius: '999px',
      flexShrink: '0',
      transition: 'background-color 120ms ease',
    });

    const label = document.createElement('span');

    btn.append(dot, label);
    wrapper.appendChild(btn);

    const entry: ToggleEntry = {
      mode,
      wrapper,
      button: btn,
      dot,
      label,
      meta,
      currentOn: true,
      compact,
      styleSnap,
    };

    this.applyButtonGeometry(entry, styleSnap, compact);

    const stopBubble = (ev: Event) => {
      ev.stopPropagation();
    };
    btn.addEventListener('pointerdown', stopBubble);
    btn.addEventListener('mousedown', stopBubble);
    btn.addEventListener('click', (ev) => {
      ev.preventDefault();
      ev.stopPropagation();
      const nextEnabled = !entry.currentOn;
      this.applyVisualState(entry, {
        aiDisabled: !nextEnabled,
        humanPausedUntil: undefined,
        globalEnabled: this.callbacks.isGlobalEnabled(),
      });
      this.callbacks.onToggleThread(entry.meta, nextEnabled);
    });

    btn.addEventListener('mouseenter', () => {
      const ts = this.callbacks.getThreadStates()[entry.meta.threadId];
      const vMode = this.getVisualMode({
        aiDisabled: Boolean(ts?.aiDisabled),
        humanPausedUntil: ts?.humanPausedUntil,
        globalEnabled: this.callbacks.isGlobalEnabled(),
      });
      btn.style.backgroundColor = getInlineHoverBg(entry.styleSnap, vMode);
    });

    btn.addEventListener('mouseleave', () => {
      const ts = this.callbacks.getThreadStates()[entry.meta.threadId];
      const vMode = this.getVisualMode({
        aiDisabled: Boolean(ts?.aiDisabled),
        humanPausedUntil: ts?.humanPausedUntil,
        globalEnabled: this.callbacks.isGlobalEnabled(),
      });
      btn.style.backgroundColor = getInlineBaseBg(entry.styleSnap, vMode);
    });

    btn.addEventListener('focus', () => {
      try {
        if (!btn.matches(':focus-visible')) return;
      } catch {
        // segue exibindo foco se seletor não suportado
      }
      const palette = entry.styleSnap.isDarkSurface ? DS_TOKENS.dark : DS_TOKENS.light;
      btn.style.outline = `2px solid ${palette.focusRing}`;
      btn.style.outlineOffset = '1px';
    });

    btn.addEventListener('blur', () => {
      btn.style.outline = 'none';
    });

    return entry;
  }

  private applyButtonGeometry(
    entry: ToggleEntry,
    styleSnap: ButtonStyleSnapshot,
    compact: boolean
  ): void {
    entry.styleSnap = styleSnap;
    entry.compact = compact;

    if (entry.mode === 'inline') {
      Object.assign(entry.wrapper.style, {
        position: 'static',
        left: '',
        top: '',
        marginLeft: styleSnap.gapBeforePx > 0 ? `${styleSnap.gapBeforePx}px` : '0px',
      });
      Object.assign(entry.button.style, {
        height: styleSnap.height,
        borderRadius: styleSnap.borderRadius,
        padding: compact ? '0 10px' : '0 12px',
        fontFamily: styleSnap.fontFamily,
        fontSize: compact ? '13px' : styleSnap.fontSize,
        fontWeight: styleSnap.fontWeight,
        boxShadow: 'none',
      });
    } else {
      Object.assign(entry.wrapper.style, {
        position: 'fixed',
        marginLeft: '0px',
      });
      Object.assign(entry.button.style, {
        height: '32px',
        borderRadius: '8px',
        padding: '0 10px',
        fontFamily: styleSnap.fontFamily,
        fontSize: '12px',
        fontWeight: '600',
        boxShadow: styleSnap.isDarkSurface
          ? DS_TOKENS.dark.shadowFloating
          : DS_TOKENS.light.shadowFloating,
      });
    }
  }

  private applyVisualState(
    entry: ToggleEntry,
    opts: {
      aiDisabled: boolean;
      humanPausedUntil?: number;
      globalEnabled: boolean;
    }
  ): void {
    const vMode = this.getVisualMode(opts);
    const isOn = vMode === 'on' || vMode === 'global_off';
    entry.currentOn = isOn;

    entry.button.setAttribute('aria-checked', String(isOn));
    entry.button.style.backgroundColor = getInlineBaseBg(entry.styleSnap, vMode);
    entry.button.style.color = entry.styleSnap.color;

    const who =
      entry.meta.buyerName && entry.meta.buyerName !== 'Comprador'
        ? entry.meta.buyerName
        : 'esta conversa';

    const palette = entry.styleSnap.isDarkSurface ? DS_TOKENS.dark : DS_TOKENS.light;

    if (vMode === 'off') {
      entry.dot.style.backgroundColor = palette.red;
      entry.label.textContent = entry.compact ? 'IA off' : 'IA desligada';
      entry.button.style.opacity = '0.95';
      entry.button.title = `Respostas de IA desligadas para ${who}. Clique para ligar.`;
      entry.button.setAttribute('aria-label', `Ligar respostas de IA para ${who}`);
      return;
    }

    if (vMode === 'paused') {
      const untilLabel = new Date(opts.humanPausedUntil!).toLocaleTimeString('pt-BR', {
        hour: '2-digit',
        minute: '2-digit',
      });
      entry.dot.style.backgroundColor = palette.amber;
      entry.label.textContent = entry.compact ? 'Pausa' : 'IA pausada';
      entry.button.style.opacity = '0.95';
      entry.button.title = `IA pausada automaticamente até ${untilLabel} (você respondeu manualmente). Clique para reativar.`;
      entry.button.setAttribute('aria-label', `Reativar respostas de IA para ${who}`);
      return;
    }

    if (vMode === 'on') {
      entry.dot.style.backgroundColor = palette.green;
      entry.label.textContent = entry.compact ? 'IA' : 'IA ativa';
      entry.button.style.opacity = '1';
      entry.button.title = `Respostas de IA ligadas para ${who}. Clique para desligar.`;
    } else {
      entry.dot.style.backgroundColor = palette.textSecondary;
      entry.label.textContent = entry.compact ? 'IA' : 'IA ativa';
      entry.button.style.opacity = '0.82';
      entry.button.title = `IA habilitada para ${who} (automação global pausada). Clique para desligar nesta conversa.`;
    }
    entry.button.setAttribute('aria-label', `Desligar respostas de IA para ${who}`);
  }

  private scheduleSync(): void {
    if (!this.started || this.rafId !== null) return;
    this.rafId = window.requestAnimationFrame(() => {
      this.rafId = null;
      this.syncNow();
    });
  }

  private syncNow(): void {
    if (!this.started) return;
    if (!this.callbacks.isContextValid()) {
      this.stop();
      return;
    }

    const overrides = this.callbacks.getOverrides();
    const threadStates = this.callbacks.getThreadStates();
    const globalEnabled = this.callbacks.isGlobalEnabled();
    const panes = findAllChatPanes(document, overrides);
    const vw = window.innerWidth || document.documentElement.clientWidth || 1280;
    const vh = window.innerHeight || document.documentElement.clientHeight || 800;

    const activeIds = new Set<string>();

    for (const { pane, composer } of panes) {
      const rect = pane.getBoundingClientRect();
      if (rect.width < 180 || rect.height < 120) continue;
      if (rect.bottom < 70 || rect.top > vh - 40 || rect.right < 80 || rect.left > vw - 40) {
        continue;
      }

      const meta = extractPaneHeaderMeta(document, location.href, pane, composer, overrides);
      if (!meta.isMarketplace || meta.marketplaceRole === 'buyer') continue;
      if (activeIds.has(meta.threadId)) continue;
      activeIds.add(meta.threadId);

      const actionRow = findActionButtonsRow(pane, composer);
      const compact = rect.width < 430;

      const styleSnap = actionRow
        ? readButtonStyle(actionRow.referenceButton, actionRow.usesFlexGap, actionRow.referenceSlot)
        : detectPageFallbackStyle(pane);

      const desiredMode: 'inline' | 'floating' = actionRow ? 'inline' : 'floating';

      let entry = this.entries.get(meta.threadId);
      if (entry && entry.mode !== desiredMode) {
        this.restoreGridRow(entry.attachedRow);
        entry.wrapper.remove();
        this.entries.delete(meta.threadId);
        entry = undefined;
      }

      if (!entry) {
        entry = this.createEntry(meta, desiredMode, compact, styleSnap);
        this.entries.set(meta.threadId, entry);
      } else {
        entry.meta = meta;
        entry.wrapper.setAttribute('data-thread-id', meta.threadId);
        this.applyButtonGeometry(entry, styleSnap, compact);
      }
      entry.wrapper.setAttribute('data-fb-autoreply-toggle-mode', desiredMode);

      if (desiredMode === 'inline' && actionRow) {
        if (entry.attachedRow && entry.attachedRow !== actionRow.row) {
          this.restoreGridRow(entry.attachedRow);
        }
        if (actionRow.isGridRow) {
          this.applyGridRow(actionRow.row, actionRow.siblingCount);
        }
        if (entry.attachedRow !== actionRow.row || entry.wrapper.parentElement !== actionRow.row) {
          actionRow.row.appendChild(entry.wrapper);
          entry.attachedRow = actionRow.row;
        }
      } else {
        this.restoreGridRow(entry.attachedRow);
        const container = this.ensureFallbackContainer();
        if (container && entry.wrapper.parentElement !== container) {
          container.appendChild(entry.wrapper);
          entry.attachedRow = undefined;
        }
        const isFloating = isFloatingChatPane(document, pane);
        const btnWidth = entry.wrapper.offsetWidth || 64;
        const rightOffset = isFloating ? 10 : 56;
        const topOffset = isFloating ? 52 : 14;
        const left = Math.max(
          rect.left + 8,
          Math.min(vw - btnWidth - 8, rect.right - btnWidth - rightOffset)
        );
        const top = Math.max(
          Math.max(8, rect.top + 8),
          Math.min(vh - 38, rect.top + topOffset)
        );
        entry.wrapper.style.left = `${Math.round(left)}px`;
        entry.wrapper.style.top = `${Math.round(top)}px`;
      }

      const ts = threadStates[meta.threadId];
      this.applyVisualState(entry, {
        aiDisabled: Boolean(ts?.aiDisabled),
        humanPausedUntil: ts?.humanPausedUntil,
        globalEnabled,
      });
    }

    for (const [threadId, entry] of this.entries.entries()) {
      if (!activeIds.has(threadId)) {
        this.restoreGridRow(entry.attachedRow);
        entry.wrapper.remove();
        this.entries.delete(threadId);
      }
    }
  }
}
