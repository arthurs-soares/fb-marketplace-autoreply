import { fastStableHash } from '../shared/hash';
import type { SelectorOverrides, StyleScanStatus, ThreadSnapshot } from '../shared/types';
import {
  findActiveChatPane,
  findCloseChatButton,
  findMessageContainer,
  findThreadItems,
  findThreadListContainer,
  queryFirstByKey,
} from './selectors';
import { extractThreadSnapshot } from './threadParser';

export interface InboxStyleScanCallbacks {
  isContextValid: () => boolean;
  onSnapshot: (snapshot: ThreadSnapshot) => Promise<number>;
  onProgress: (progress: Partial<StyleScanStatus>) => void;
}

function wait(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function getComposerSignature(overrides?: SelectorOverrides): string {
  return (
    queryFirstByKey(document, 'composerInput', overrides)?.getAttribute('aria-label')?.trim() ?? ''
  );
}

function getMessagesSignature(overrides?: SelectorOverrides): string {
  const chatPane = findActiveChatPane(document, overrides);
  if (!chatPane) return '';
  const container = findMessageContainer(document, overrides) ?? chatPane;
  const text = (container.textContent ?? '').replace(/\s+/g, ' ').trim();
  if (!text) return '';
  return fastStableHash(text.slice(-900));
}

function getItemStableKey(item: HTMLElement): string {
  const href = item.getAttribute('href')?.trim();
  if (href) return `href:${href}`;
  const text = (item.textContent ?? '').replace(/\s+/g, ' ').trim();
  return `txt:${text.slice(0, 110).toLowerCase()}`;
}

function resolveClickTarget(item: HTMLElement): HTMLElement {
  const tag = item.tagName.toLowerCase();
  const role = (item.getAttribute('role') ?? '').toLowerCase();
  if (tag === 'a' || role === 'button' || role === 'link' || item.getAttribute('tabindex') === '0') {
    return item;
  }

  const innerClickable = Array.from(
    item.querySelectorAll<HTMLElement>('a[href], [role="link"], [role="button"], div[tabindex="0"]')
  ).find((child) => {
    const rect = typeof child.getBoundingClientRect === 'function' ? child.getBoundingClientRect() : null;
    if (!rect || (rect.width === 0 && rect.height === 0)) return true;
    return rect.width >= 120 && rect.height >= 36;
  });

  return innerClickable ?? item;
}

function dispatchPointerAndClick(target: HTMLElement): void {
  const mouseInit: MouseEventInit = {
    bubbles: true,
    cancelable: true,
    view: window,
    button: 0,
    buttons: 1,
  };

  try {
    if (typeof PointerEvent !== 'undefined') {
      target.dispatchEvent(new PointerEvent('pointerdown', { ...mouseInit, pointerType: 'mouse' }));
    }
  } catch {
    // ignora se PointerEvent não estiver disponível
  }
  target.dispatchEvent(new MouseEvent('mousedown', mouseInit));
  try {
    if (typeof PointerEvent !== 'undefined') {
      target.dispatchEvent(
        new PointerEvent('pointerup', { ...mouseInit, buttons: 0, pointerType: 'mouse' })
      );
    }
  } catch {
    // ignora
  }
  target.dispatchEvent(new MouseEvent('mouseup', { ...mouseInit, buttons: 0 }));
  target.click();
}

function simulateThreadClick(item: HTMLElement): void {
  const target = resolveClickTarget(item);
  try {
    target.scrollIntoView({ block: 'center', behavior: 'instant' as ScrollBehavior });
  } catch {
    try {
      target.scrollIntoView({ block: 'nearest' });
    } catch {
      // ignora
    }
  }
  dispatchPointerAndClick(target);
}

/**
 * Fecha o popup/janela de bate-papo ativa (se houver botão "Fechar bate-papo" / "Close chat")
 * para manter a tela limpa e garantir que a próxima conversa abra isolada.
 */
async function closeActiveChatWindow(
  overrides: SelectorOverrides,
  isCancelled: () => boolean
): Promise<boolean> {
  const chatPane = findActiveChatPane(document, overrides);
  const closeBtn = findCloseChatButton(document, chatPane);
  if (!closeBtn) return false;

  const prevComposer = queryFirstByKey(document, 'composerInput', overrides);
  dispatchPointerAndClick(closeBtn);

  const started = Date.now();
  while (Date.now() - started < 1500 && !isCancelled()) {
    await wait(140);
    if (!document.contains(closeBtn)) {
      return true;
    }
    const nextComposer = queryFirstByKey(document, 'composerInput', overrides);
    if (!nextComposer || (prevComposer && nextComposer !== prevComposer)) {
      return true;
    }
  }
  return true;
}

function scrollThreadListMore(overrides?: SelectorOverrides): boolean {
  if (typeof window === 'undefined' || !window.getComputedStyle) return false;

  const listContainer = findThreadListContainer(document, overrides);
  if (listContainer) {
    const candidates = [
      listContainer,
      ...Array.from(listContainer.querySelectorAll<HTMLElement>('div')),
    ];
    for (const el of candidates) {
      const style = window.getComputedStyle(el);
      const isScrollable =
        (style.overflowY === 'auto' || style.overflowY === 'scroll') &&
        el.scrollHeight > el.clientHeight + 30;
      if (!isScrollable) continue;
      const prevTop = el.scrollTop;
      el.scrollTop = prevTop + Math.max(380, Math.round(el.clientHeight * 0.75));
      if (el.scrollTop > prevTop + 10) return true;
    }
  }

  // Fallback: no layout do Marketplace Inbox com popups flutuantes, a lista pode rolar na janela principal
  const prevY = window.scrollY;
  window.scrollBy(0, Math.max(420, Math.round(window.innerHeight * 0.75)));
  return window.scrollY > prevY + 10;
}

/**
 * Percorre todas as conversas disponíveis no Facebook Marketplace Inbox:
 * abre uma por vez, aguarda carregar as mensagens, salva as amostras reais do vendedor
 * e fecha a conversa salva antes de abrir a próxima.
 */
export class InboxStyleScanner {
  private running = false;
  private cancelled = false;
  private cancelReason: string | null = null;
  private escKeyHandler: ((ev: KeyboardEvent) => void) | null = null;
  private overlayEl: HTMLElement | null = null;
  private overlayTextEl: HTMLElement | null = null;

  public isRunning(): boolean {
    return this.running;
  }

  public stop(reason?: string): void {
    if (!this.running) return;
    this.cancelled = true;
    this.cancelReason = reason ?? null;
  }

  private mountOverlay(): void {
    if (typeof document === 'undefined' || !document.body) return;
    this.unmountOverlay();

    let isDark = false;
    if (typeof window !== 'undefined' && window.getComputedStyle) {
      const bg = window.getComputedStyle(document.body).backgroundColor;
      const m = bg.match(/rgba?\((\d+),\s*(\d+),\s*(\d+)(?:,\s*([\d.]+))?\)/);
      if (m && (m[4] === undefined || Number(m[4]) >= 0.2)) {
        const lum = (0.299 * Number(m[1]) + 0.587 * Number(m[2]) + 0.114 * Number(m[3])) / 255;
        isDark = lum < 0.5;
      }
    }

    const root = document.createElement('div');
    root.setAttribute('data-fb-autoreply-style-overlay', '1');
    Object.assign(root.style, {
      position: 'fixed',
      bottom: '18px',
      left: '18px',
      zIndex: '2147483647',
      display: 'flex',
      alignItems: 'center',
      gap: '10px',
      padding: '10px 14px',
      borderRadius: '10px',
      background: isDark ? '#242526' : '#ffffff',
      color: isDark ? '#e4e6eb' : '#050505',
      border: isDark ? '1px solid #3e4042' : '1px solid #ced0d4',
      boxShadow: isDark
        ? '0 12px 28px rgba(0, 0, 0, 0.5), 0 2px 4px rgba(0, 0, 0, 0.3)'
        : '0 12px 28px rgba(0, 0, 0, 0.18), 0 2px 4px rgba(0, 0, 0, 0.1)',
      fontFamily: '"Segoe UI", Helvetica, Arial, -apple-system, BlinkMacSystemFont, sans-serif',
      fontSize: '13px',
      fontWeight: '500',
      lineHeight: '1.3',
    });

    const dot = document.createElement('span');
    Object.assign(dot.style, {
      width: '8px',
      height: '8px',
      borderRadius: '999px',
      background: '#0866ff',
      flexShrink: '0',
    });

    const text = document.createElement('span');
    text.textContent = 'AutoReply · Preparando coleta de estilo...';

    const stopBtn = document.createElement('button');
    stopBtn.type = 'button';
    stopBtn.textContent = 'Parar';
    Object.assign(stopBtn.style, {
      marginLeft: '4px',
      padding: '5px 10px',
      borderRadius: '6px',
      border: 'none',
      background: isDark ? 'rgba(240, 40, 73, 0.2)' : '#fce8ec',
      color: isDark ? '#ff7a8f' : '#c81e3b',
      fontSize: '12px',
      fontWeight: '600',
      cursor: 'pointer',
    });
    stopBtn.addEventListener('click', (ev) => {
      ev.stopPropagation();
      this.stop('Coleta interrompida pelo usuário.');
    });

    root.append(dot, text, stopBtn);
    document.body.appendChild(root);
    this.overlayEl = root;
    this.overlayTextEl = text;
  }

  private updateOverlay(message: string): void {
    if (this.overlayTextEl) {
      this.overlayTextEl.textContent = message;
    }
  }

  private unmountOverlay(): void {
    if (this.overlayEl) {
      this.overlayEl.remove();
      this.overlayEl = null;
      this.overlayTextEl = null;
    }
  }

  public async start(
    maxThreads: number,
    overrides: SelectorOverrides,
    callbacks: InboxStyleScanCallbacks
  ): Promise<void> {
    if (this.running) return;
    this.running = true;
    this.cancelled = false;
    this.cancelReason = null;

    this.mountOverlay();
    this.escKeyHandler = (ev: KeyboardEvent) => {
      if (ev.key === 'Escape') {
        this.stop('Coleta interrompida via tecla ESC.');
      }
    };
    window.addEventListener('keydown', this.escKeyHandler, { passive: true, capture: true });

    let scannedThreads = 0;
    let totalThreads = 0;
    let capturedSamples = 0;

    try {
      const seenThreadSignatures = new Set<string>();
      const visitedItemKeys = new Set<string>();

      const captureCurrentThread = async (): Promise<boolean> => {
        const snap = extractThreadSnapshot(document, location.href, overrides, 24);
        if (!snap.isMarketplace || snap.messages.length === 0) return false;

        const sig = `${snap.threadId}|${snap.buyerName.toLowerCase()}|${snap.listingTitle.toLowerCase()}`;
        if (seenThreadSignatures.has(sig)) return false;
        seenThreadSignatures.add(sig);

        if (snap.messages.some((m) => m.role === 'seller')) {
          const added = await callbacks.onSnapshot(snap);
          capturedSamples += added;
          return true;
        }
        return false;
      };

      // Se já houver uma conversa/popup aberta ao iniciar, salva e fecha antes de percorrer a lista
      if (findActiveChatPane(document, overrides)) {
        await captureCurrentThread();
        const closedInitial = await closeActiveChatWindow(
          overrides,
          () => this.cancelled || !callbacks.isContextValid()
        );
        if (closedInitial) {
          await wait(250);
        }
      }

      // Aguarda lista lateral aparecer caso a aba tenha acabado de ganhar foco/carregar
      let initialItems = findThreadItems(document, overrides);
      if (initialItems.length === 0) {
        await wait(900);
        initialItems = findThreadItems(document, overrides);
      }

      totalThreads = Math.min(maxThreads, Math.max(initialItems.length, 1));
      callbacks.onProgress({
        running: true,
        scannedThreads: 0,
        totalThreads,
        capturedSamples,
        lastError: null,
      });

      if (initialItems.length === 0) {
        scannedThreads = seenThreadSignatures.size > 0 ? 1 : 0;
        callbacks.onProgress({
          running: false,
          scannedThreads,
          totalThreads: 1,
          capturedSamples,
          lastFinishedAt: Date.now(),
          lastError:
            seenThreadSignatures.size === 0
              ? 'Nenhuma conversa encontrada na lista do Inbox. Verifique se você está em facebook.com/marketplace/inbox na aba "Venda".'
              : null,
        });
        return;
      }

      let consecutiveEmptyScrolls = 0;

      while (scannedThreads < maxThreads && !this.cancelled && callbacks.isContextValid()) {
        // Reconsulta o DOM a cada conversa (evita nós descartados pelo React do Facebook)
        const currentItems = findThreadItems(document, overrides);
        const remainingCount = currentItems.filter(
          (el) => !visitedItemKeys.has(getItemStableKey(el))
        ).length;
        totalThreads = Math.min(maxThreads, Math.max(totalThreads, scannedThreads + remainingCount));

        const nextItem = currentItems.find((el) => !visitedItemKeys.has(getItemStableKey(el)));

        if (!nextItem) {
          if (consecutiveEmptyScrolls < 3 && scrollThreadListMore(overrides)) {
            consecutiveEmptyScrolls++;
            this.updateOverlay(
              `AutoReply · Carregando mais conversas (${scannedThreads} lidas · ${capturedSamples} amostras)...`
            );
            await wait(850);
            continue;
          }
          break;
        }

        consecutiveEmptyScrolls = 0;
        const itemKey = getItemStableKey(nextItem);
        visitedItemKeys.add(itemKey);

        this.updateOverlay(
          `AutoReply · Abrindo conversa ${scannedThreads + 1}/${totalThreads} · ${capturedSamples} amostras`
        );

        const hadOpenPaneBefore = Boolean(findActiveChatPane(document, overrides));
        const prevComposerSig = getComposerSignature(overrides);
        const prevMessagesSig = getMessagesSignature(overrides);
        const prevUrl = location.href;

        try {
          simulateThreadClick(nextItem);
        } catch {
          scannedThreads++;
          continue;
        }

        // Aguarda a conversa abrir (popup ou painel) E as mensagens carregarem via rede
        const waitStarted = Date.now();
        let paneOpenedOrSwitched = false;
        let messagesLoaded = false;

        while (Date.now() - waitStarted < 4000) {
          if (this.cancelled || !callbacks.isContextValid()) break;
          await wait(240);

          const activePaneNow = findActiveChatPane(document, overrides);
          const nextComposerSig = getComposerSignature(overrides);
          const nextMessagesSig = getMessagesSignature(overrides);

          if (
            (!hadOpenPaneBefore && Boolean(activePaneNow)) ||
            (nextComposerSig && nextComposerSig !== prevComposerSig) ||
            location.href !== prevUrl
          ) {
            paneOpenedOrSwitched = true;
          }

          if (
            nextMessagesSig &&
            (!hadOpenPaneBefore || nextMessagesSig !== prevMessagesSig)
          ) {
            paneOpenedOrSwitched = true;
            messagesLoaded = true;
            break;
          }

          // No layout 2 colunas, se clicamos na conversa que já estava aberta, não espera 4s à toa
          if (
            hadOpenPaneBefore &&
            !paneOpenedOrSwitched &&
            Date.now() - waitStarted >= 1100 &&
            prevComposerSig &&
            prevMessagesSig
          ) {
            const itemText = (nextItem.textContent ?? '').toLowerCase();
            const composerClean = prevComposerSig
              .toLowerCase()
              .replace(/^escrever para\s+/i, '')
              .slice(0, 14);
            if (itemText && composerClean && itemText.includes(composerClean)) {
              break;
            }
          }
        }

        if (this.cancelled || !callbacks.isContextValid()) break;

        // Estabilização após renderizar as bolhas da conversa
        await wait(messagesLoaded ? 500 : 700);
        await captureCurrentThread();

        // Fecha o bate-papo que acabou de ser salvo antes de abrir o próximo
        const closed = await closeActiveChatWindow(
          overrides,
          () => this.cancelled || !callbacks.isContextValid()
        );
        if (closed) {
          await wait(260);
        }

        scannedThreads++;
        callbacks.onProgress({
          running: true,
          scannedThreads,
          totalThreads: Math.max(totalThreads, scannedThreads),
          capturedSamples,
        });
      }

      callbacks.onProgress({
        running: false,
        scannedThreads,
        totalThreads: Math.max(scannedThreads, 1),
        capturedSamples,
        lastFinishedAt: Date.now(),
        lastError: this.cancelReason,
      });
    } catch (err) {
      callbacks.onProgress({
        running: false,
        scannedThreads,
        totalThreads: Math.max(scannedThreads, 1),
        capturedSamples,
        lastFinishedAt: Date.now(),
        lastError: err instanceof Error ? err.message : 'Erro durante coleta de conversas no Inbox.',
      });
    } finally {
      if (this.escKeyHandler) {
        window.removeEventListener('keydown', this.escKeyHandler, true);
        this.escKeyHandler = null;
      }
      this.unmountOverlay();
      this.running = false;
    }
  }
}
