import { fastStableHash } from '../shared/hash';
import type {
  AutomationRules,
  SelectorOverrides,
  ThreadSnapshot,
  ThreadState,
} from '../shared/types';
import { findAllVisibleComposers, findUnreadThreadLinks } from './selectors';
import { extractAllThreadSnapshots, extractThreadSnapshot } from './threadParser';

export interface QueueTraceEvent {
  level: 'info' | 'warning' | 'error';
  threadId?: string;
  buyerName?: string;
  listingTitle?: string;
  summary: string;
  detail?: string;
}

export interface QueueRunnerCallbacks {
  getConfig: () => {
    rules: AutomationRules;
    overrides: SelectorOverrides;
    autoCaptureStyle?: boolean;
    threadStates?: Record<string, ThreadState>;
  };
  onCandidateReady: (snapshot: ThreadSnapshot, force: boolean) => void;
  onStyleSnapshot?: (snapshot: ThreadSnapshot) => void;
  isStyleScanRunning?: () => boolean;
  onTrace?: (event: QueueTraceEvent) => void;
  isContextValid?: () => boolean;
}

interface PendingDebounce {
  hash: string;
  timer: ReturnType<typeof setTimeout>;
}

const USER_IDLE_BEFORE_NAV_MS = 8_000;
const UNREAD_CLICK_COOLDOWN_MS = 30_000;

export class MarketplaceQueueRunner {
  private observer: MutationObserver | null = null;
  private scanThrottleTimer: ReturnType<typeof setTimeout> | null = null;
  private spaPollInterval: number | null = null;
  private lastUrl = location.href;
  private lastComposerLabel = '';
  private lastUserInteractionAt = 0;
  private pendingByThread = new Map<string, PendingDebounce>();
  private emittedHashes = new Set<string>();
  private clickedUnreadAt = new Map<string, number>();
  private observedSellerSigByThread = new Map<string, string>();
  private started = false;
  private markUserActivityHandler: (() => void) | null = null;

  constructor(private readonly callbacks: QueueRunnerCallbacks) {}

  start(): void {
    if (this.started) return;
    this.started = true;

    this.markUserActivityHandler = () => {
      this.lastUserInteractionAt = Date.now();
    };
    window.addEventListener('keydown', this.markUserActivityHandler, { passive: true });
    window.addEventListener('pointerdown', this.markUserActivityHandler, { passive: true });

    this.observer = new MutationObserver(() => {
      if (this.callbacks.isContextValid && !this.callbacks.isContextValid()) {
        this.stop();
        return;
      }
      this.scheduleScan();
    });

    if (document.body) {
      this.observer.observe(document.body, {
        childList: true,
        subtree: true,
      });
    }

    // Checagem leve de navegação SPA e troca de conversa no Marketplace Inbox (onde a URL não muda)
    this.spaPollInterval = window.setInterval(() => {
      if (this.callbacks.isContextValid && !this.callbacks.isContextValid()) {
        this.stop();
        return;
      }
      try {
        const { overrides } = this.callbacks.getConfig();
        const composerLabel = findAllVisibleComposers(document, overrides)
          .map((el) => el.getAttribute('aria-label') ?? '')
          .join('||');
        if (location.href !== this.lastUrl || composerLabel !== this.lastComposerLabel) {
          this.lastUrl = location.href;
          this.lastComposerLabel = composerLabel;
          this.scheduleScan();
        }
      } catch {
        // Ignora mutação transitória de DOM
      }
    }, 1000);

    this.scheduleScan();
  }

  stop(): void {
    this.observer?.disconnect();
    this.observer = null;
    if (this.scanThrottleTimer) {
      clearTimeout(this.scanThrottleTimer);
      this.scanThrottleTimer = null;
    }
    if (this.spaPollInterval !== null) {
      window.clearInterval(this.spaPollInterval);
      this.spaPollInterval = null;
    }
    if (this.markUserActivityHandler) {
      window.removeEventListener('keydown', this.markUserActivityHandler);
      window.removeEventListener('pointerdown', this.markUserActivityHandler);
      this.markUserActivityHandler = null;
    }
    for (const pending of this.pendingByThread.values()) {
      clearTimeout(pending.timer);
    }
    this.pendingByThread.clear();
    this.started = false;
  }

  public cancelThread(threadId: string): void {
    const existing = this.pendingByThread.get(threadId);
    if (existing) {
      clearTimeout(existing.timer);
      this.pendingByThread.delete(threadId);
    }
  }

  public triggerScanNow(immediate = false): void {
    if (this.callbacks.isContextValid && !this.callbacks.isContextValid()) {
      this.stop();
      return;
    }

    try {
      const { rules, overrides, autoCaptureStyle, threadStates } = this.callbacks.getConfig();
      const canCaptureStyle =
        Boolean(autoCaptureStyle) &&
        Boolean(this.callbacks.onStyleSnapshot) &&
        !this.callbacks.isStyleScanRunning?.();

      if (!rules.enabled && !immediate && !canCaptureStyle) return;

      const snapshots = extractAllThreadSnapshots(
        document,
        location.href,
        overrides,
        rules.maxHistoryMessages
      );

      // Coleta passiva contínua das mensagens reais do vendedor em todas as conversas abertas
      if (canCaptureStyle) {
        for (const snapshot of snapshots) {
          if (!snapshot.isMarketplace || snapshot.messages.length === 0) continue;
          const sellerTexts = snapshot.messages
            .filter((m) => m.role === 'seller')
            .map((m) => m.text.trim())
            .filter(Boolean);
          if (sellerTexts.length === 0) continue;

          const sellerSig = fastStableHash(sellerTexts.join('\n'));
          if (this.observedSellerSigByThread.get(snapshot.threadId) !== sellerSig) {
            this.observedSellerSigByThread.set(snapshot.threadId, sellerSig);
            if (this.observedSellerSigByThread.size > 200) {
              const firstKey = this.observedSellerSigByThread.keys().next().value;
              if (firstKey) this.observedSellerSigByThread.delete(firstKey);
            }
            this.callbacks.onStyleSnapshot?.(snapshot);
          }
        }
      }

      if (!rules.enabled && !immediate) return;

      if (immediate) {
        const primarySnapshot =
          snapshots.find((s) => s.isMarketplace && s.lastMessageRole === 'buyer') ??
          snapshots.find((s) => s.isMarketplace) ??
          snapshots[0] ??
          extractThreadSnapshot(document, location.href, overrides, rules.maxHistoryMessages);

        const buyerReadySnapshots = snapshots.filter(
          (s) =>
            s.isMarketplace &&
            s.lastMessageRole === 'buyer' &&
            !threadStates?.[s.threadId]?.aiDisabled
        );

        if (buyerReadySnapshots.length > 0) {
          for (const snap of buyerReadySnapshots) {
            this.callbacks.onTrace?.({
              level: 'info',
              threadId: snap.threadId,
              buyerName: snap.buyerName,
              listingTitle: snap.listingTitle,
              summary: 'Varredura manual: enviando última mensagem do comprador para a IA.',
              detail: snap.lastBuyerMessageText.slice(0, 140),
            });
            this.emittedHashes.add(snap.lastBuyerMessageHash);
            this.callbacks.onCandidateReady(snap, true);
          }
          return;
        }

        if (!primarySnapshot.isMarketplace) {
          this.callbacks.onTrace?.({
            level: 'warning',
            summary: 'Varredura manual: conversa aberta não confirmada como Marketplace.',
            detail: `URL: ${location.href} | Sinal: ${primarySnapshot.marketplaceSignal}`,
          });
          return;
        }
        if (primarySnapshot.messages.length === 0) {
          this.callbacks.onTrace?.({
            level: 'warning',
            threadId: primarySnapshot.threadId,
            buyerName: primarySnapshot.buyerName,
            listingTitle: primarySnapshot.listingTitle,
            summary: 'Varredura manual: 0 mensagens lidas no DOM da conversa aberta.',
            detail:
              'Verifique se uma conversa está aberta à direita e rode "Testar / Calibrar Seletores".',
          });
          return;
        }

        const tail = primarySnapshot.messages
          .slice(-3)
          .map(
            (m) =>
              `[${m.role === 'buyer' ? 'COMPRADOR' : 'VOCÊ'}${m.roleReason ? ` · ${m.roleReason}` : ''}] ${m.text.slice(0, 70)}`
          )
          .join('\n');
        this.callbacks.onTrace?.({
          level: 'info',
          threadId: primarySnapshot.threadId,
          buyerName: primarySnapshot.buyerName,
          listingTitle: primarySnapshot.listingTitle,
          summary: `Varredura manual: última mensagem é de "${primarySnapshot.lastMessageRole}" (${primarySnapshot.messages.length} msgs lidas).`,
          detail: tail || `Total lido: ${primarySnapshot.messages.length} mensagens.`,
        });
        return;
      }

      let scheduledAny = false;
      for (const snapshot of snapshots) {
        if (
          snapshot.isMarketplace &&
          snapshot.lastMessageRole === 'buyer' &&
          snapshot.lastBuyerMessageHash &&
          !this.emittedHashes.has(snapshot.lastBuyerMessageHash) &&
          !threadStates?.[snapshot.threadId]?.aiDisabled
        ) {
          this.scheduleThreadDebounce(snapshot, rules.debounceSeconds);
          scheduledAny = true;
        }
      }
      if (scheduledAny) return;

      const activeSnap = snapshots[0];
      // Abre próxima conversa não lida da fila quando o usuário estiver ocioso
      if (
        rules.enabled &&
        rules.autoScanUnreadThreads &&
        location.href.toLowerCase().includes('facebook.com/marketplace/inbox') &&
        Date.now() - this.lastUserInteractionAt >= USER_IDLE_BEFORE_NAV_MS
      ) {
        this.tryOpenNextUnreadThread(
          overrides,
          activeSnap?.buyerName ?? '',
          activeSnap?.listingTitle ?? ''
        );
      }
    } catch (err) {
      this.callbacks.onTrace?.({
        level: 'error',
        summary: 'Erro durante leitura da aba do Facebook Marketplace.',
        detail: err instanceof Error ? err.message : String(err),
      });
    }
  }

  private scheduleScan(): void {
    if (this.scanThrottleTimer) return;
    this.scanThrottleTimer = setTimeout(() => {
      this.scanThrottleTimer = null;
      this.triggerScanNow(false);
    }, 450);
  }

  private scheduleThreadDebounce(snapshot: ThreadSnapshot, debounceSeconds: number): void {
    const existing = this.pendingByThread.get(snapshot.threadId);
    if (existing && existing.hash === snapshot.lastBuyerMessageHash) {
      return;
    }
    if (existing) {
      clearTimeout(existing.timer);
    }

    const waitSec = Math.max(1, debounceSeconds);
    const waitMs = waitSec * 1000;
    const targetHash = snapshot.lastBuyerMessageHash;

    this.callbacks.onTrace?.({
      level: 'info',
      threadId: snapshot.threadId,
      buyerName: snapshot.buyerName,
      listingTitle: snapshot.listingTitle,
      summary: `Nova mensagem do comprador detectada — aguardando ${waitSec}s (debounce).`,
      detail: snapshot.lastBuyerMessageText.slice(0, 140),
    });

    const timer = setTimeout(() => {
      this.pendingByThread.delete(snapshot.threadId);
      if (this.callbacks.isContextValid && !this.callbacks.isContextValid()) {
        this.stop();
        return;
      }

      try {
        const { rules, overrides, threadStates: freshThreadStates } = this.callbacks.getConfig();
        if (!rules.enabled) return;
        if (freshThreadStates?.[snapshot.threadId]?.aiDisabled) return;

        const freshList = extractAllThreadSnapshots(
          document,
          location.href,
          overrides,
          rules.maxHistoryMessages
        );
        const fresh =
          freshList.find((s) => s.threadId === snapshot.threadId) ??
          extractThreadSnapshot(document, location.href, overrides, rules.maxHistoryMessages);

        if (
          !fresh.isMarketplace ||
          fresh.threadId !== snapshot.threadId ||
          fresh.lastMessageRole !== 'buyer' ||
          !fresh.lastBuyerMessageHash
        ) {
          return;
        }

        // Comprador mandou outra mensagem durante o debounce -> reinicia contagem
        if (fresh.lastBuyerMessageHash !== targetHash) {
          this.scheduleThreadDebounce(fresh, rules.debounceSeconds);
          return;
        }

        this.emittedHashes.add(fresh.lastBuyerMessageHash);
        if (this.emittedHashes.size > 400) {
          const first = this.emittedHashes.values().next().value;
          if (first) this.emittedHashes.delete(first);
        }

        this.callbacks.onCandidateReady(fresh, false);
      } catch {
        // Ignora erro transitório no DOM
      }
    }, waitMs);

    this.pendingByThread.set(snapshot.threadId, {
      hash: targetHash,
      timer,
    });
  }

  private tryOpenNextUnreadThread(
    overrides: SelectorOverrides,
    activeBuyerName: string,
    activeListingTitle: string
  ): void {
    const unreadLinks = findUnreadThreadLinks(document, overrides);
    const now = Date.now();
    const activeSignature = `${activeBuyerName} ${activeListingTitle}`.toLowerCase();

    for (const link of unreadLinks) {
      const text = link.textContent?.replace(/\s+/g, ' ').trim() ?? '';
      const key = link.getAttribute('href') || text.slice(0, 70);
      if (!key) continue;

      if (
        activeBuyerName &&
        activeBuyerName !== 'Comprador' &&
        text.toLowerCase().includes(activeBuyerName.toLowerCase()) &&
        activeListingTitle &&
        text.toLowerCase().includes(activeListingTitle.slice(0, 12).toLowerCase())
      ) {
        continue;
      }
      if (activeSignature.length > 6 && text.toLowerCase() === activeSignature) continue;

      const lastClicked = this.clickedUnreadAt.get(key) ?? 0;
      if (now - lastClicked < UNREAD_CLICK_COOLDOWN_MS) continue;

      this.clickedUnreadAt.set(key, now);
      this.callbacks.onTrace?.({
        level: 'info',
        summary: 'Abrindo próxima conversa não lida da fila do Marketplace.',
        detail: text.slice(0, 100),
      });
      link.click();
      return;
    }
  }
}
