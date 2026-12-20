import { DEFAULT_AUTOMATION_RULES, DEFAULT_STYLE_LEARNING_STATE } from '../shared/defaults';
import type { ExtensionMessage, MessageResponse } from '../shared/messages';
import { loadState, subscribeState } from '../shared/storage';
import type { AutomationRules, SelectorOverrides, ThreadState } from '../shared/types';
import { InboxStyleScanner } from './inboxStyleScanner';
import { sendMessageInActiveThread } from './lexicalSender';
import { detectMarketplaceThread } from './marketplaceGuard';
import { MarketplaceQueueRunner } from './queueRunner';
import { buildSelectorDiagnostics } from './selectors';
import { extractAllThreadSnapshots, extractThreadSnapshot } from './threadParser';
import { ThreadToggleOverlay } from './threadToggleOverlay';

let currentRules: AutomationRules = structuredClone(DEFAULT_AUTOMATION_RULES);
let currentOverrides: SelectorOverrides = {};
let currentAutoCaptureStyle: boolean = DEFAULT_STYLE_LEARNING_STATE.autoCaptureEnabled;
let currentThreadStates: Record<string, ThreadState> = {};

const CLEANUP_KEY = '__fbMarketplaceAutoReplyCleanup__';

function isExtensionContextValid(): boolean {
  try {
    return typeof chrome !== 'undefined' && Boolean(chrome.runtime?.id);
  } catch {
    return false;
  }
}

function safeSendMessage(message: ExtensionMessage, onInvalidated?: () => void): void {
  if (!isExtensionContextValid()) {
    onInvalidated?.();
    return;
  }
  try {
    const maybePromise = chrome.runtime.sendMessage(message);
    if (maybePromise && typeof maybePromise.catch === 'function') {
      maybePromise.catch((err) => {
        if (err instanceof Error && /context invalidated/i.test(err.message)) {
          onInvalidated?.();
        }
      });
    }
  } catch {
    onInvalidated?.();
  }
}

function initContentScript(): void {
  if (!isExtensionContextValid()) return;

  const win = window as unknown as Record<string, (() => void) | undefined>;
  // Se a extensão foi recarregada e reinjetada nesta aba, encerra a instância anterior com segurança
  if (typeof win[CLEANUP_KEY] === 'function') {
    try {
      win[CLEANUP_KEY]!();
    } catch {
      // Ignora erro da instância anterior
    }
  }

  let disposed = false;
  let heartbeatTimer: number | null = null;
  let unsubscribeStorage: (() => void) | null = null;
  const styleScanner = new InboxStyleScanner();

  const dispose = () => {
    if (disposed) return;
    disposed = true;
    threadToggleOverlay.stop();
    styleScanner.stop();
    runner.stop();
    if (heartbeatTimer !== null) {
      window.clearInterval(heartbeatTimer);
      heartbeatTimer = null;
    }
    try {
      unsubscribeStorage?.();
    } catch {
      // Contexto pode já estar invalidado
    }
    unsubscribeStorage = null;
    try {
      if (isExtensionContextValid()) {
        chrome.runtime.onMessage.removeListener(onRuntimeMessage);
      }
    } catch {
      // Ignora se contexto já foi encerrado
    }
  };

  const runner = new MarketplaceQueueRunner({
    getConfig: () => ({
      rules: currentRules,
      overrides: currentOverrides,
      autoCaptureStyle: currentAutoCaptureStyle,
      threadStates: currentThreadStates,
    }),
    isContextValid: () => !disposed && isExtensionContextValid(),
    isStyleScanRunning: () => styleScanner.isRunning(),
    onCandidateReady: (snapshot, force) => {
      safeSendMessage(
        {
          type: 'THREAD_CANDIDATE',
          payload: { snapshot, force },
        },
        dispose
      );
    },
    onStyleSnapshot: (snapshot) => {
      safeSendMessage(
        {
          type: 'STYLE_OBSERVE_SNAPSHOT',
          payload: { snapshot, source: 'passive_chat' },
        },
        dispose
      );
    },
    onTrace: (event) => {
      safeSendMessage(
        {
          type: 'CONTENT_LOG',
          payload: {
            level: event.level,
            type: event.level === 'error' ? 'error' : 'processing',
            threadId: event.threadId,
            buyerName: event.buyerName,
            listingTitle: event.listingTitle,
            summary: event.summary,
            detail: event.detail,
          },
        },
        dispose
      );
    },
  });

  const threadToggleOverlay = new ThreadToggleOverlay({
    getOverrides: () => currentOverrides,
    getThreadStates: () => currentThreadStates,
    isGlobalEnabled: () => currentRules.enabled,
    isContextValid: () => !disposed && isExtensionContextValid(),
    onToggleThread: (meta, nextEnabled) => {
      // Atualização otimista local antes da resposta do Service Worker
      const existing = currentThreadStates[meta.threadId];
      currentThreadStates = {
        ...currentThreadStates,
        [meta.threadId]: {
          threadId: meta.threadId,
          autoReplyCount: nextEnabled ? 0 : existing?.autoReplyCount ?? 0,
          lastAutoReplyAt: existing?.lastAutoReplyAt,
          lastExtensionSentHash: existing?.lastExtensionSentHash,
          lastExtensionSentText: existing?.lastExtensionSentText,
          humanPausedUntil: nextEnabled ? undefined : existing?.humanPausedUntil,
          aiDisabled: !nextEnabled,
          buyerName: meta.buyerName,
          listingTitle: meta.listingTitle,
          threadUrl: meta.threadUrl,
          lastUpdatedAt: Date.now(),
        },
      };
      if (!nextEnabled) {
        runner.cancelThread(meta.threadId);
      }
      safeSendMessage(
        {
          type: 'SET_THREAD_AI_ENABLED',
          payload: {
            threadId: meta.threadId,
            enabled: nextEnabled,
            buyerName: meta.buyerName,
            listingTitle: meta.listingTitle,
            threadUrl: meta.threadUrl,
          },
        },
        dispose
      );
      threadToggleOverlay.refresh();
      if (nextEnabled && currentRules.enabled) {
        runner.triggerScanNow(false);
      }
    },
  });

  const sendHeartbeat = () => {
    if (disposed || !isExtensionContextValid()) {
      dispose();
      return;
    }
    try {
      const check = detectMarketplaceThread(document, location.href, currentOverrides);
      const anyMarketplacePane =
        check.isMarketplace ||
        extractAllThreadSnapshots(document, location.href, currentOverrides, 1).some(
          (s) => s.isMarketplace
        );
      safeSendMessage(
        {
          type: 'CONTENT_HEARTBEAT',
          payload: {
            url: location.href,
            isMarketplace: anyMarketplacePane,
          },
        },
        dispose
      );
    } catch {
      // Ignora erro transitório do DOM durante navegação SPA
    }
  };

  const onRuntimeMessage = (
    message: ExtensionMessage,
    sender: chrome.runtime.MessageSender,
    sendResponse: (resp: MessageResponse) => void
  ): boolean => {
    if (disposed || !message || typeof message !== 'object') return false;
    if (sender.id && chrome.runtime?.id && sender.id !== chrome.runtime.id) return false;

    try {
      if (message.type === 'PING_CONTENT') {
        const check = detectMarketplaceThread(document, location.href, currentOverrides);
        sendResponse({
          ok: true,
          data: { alive: true, url: location.href, isMarketplace: check.isMarketplace },
        });
        return false;
      }

      if (message.type === 'TRIGGER_SCAN') {
        runner.triggerScanNow(Boolean(message.payload?.immediate));
        sendResponse({ ok: true, data: { scanned: true } });
        return false;
      }

      if (message.type === 'RUN_INBOX_STYLE_SCAN') {
        void styleScanner.start(message.payload.maxThreads, currentOverrides, {
          isContextValid: () => !disposed && isExtensionContextValid(),
          onSnapshot: async (snapshot) => {
            if (!isExtensionContextValid()) {
              dispose();
              return 0;
            }
            try {
              const resp = (await chrome.runtime.sendMessage({
                type: 'STYLE_OBSERVE_SNAPSHOT',
                payload: { snapshot, source: 'inbox_scan' },
              } satisfies ExtensionMessage)) as MessageResponse<{ addedCount?: number }> | undefined;
              return resp?.ok ? resp.data.addedCount ?? 0 : 0;
            } catch {
              return 0;
            }
          },
          onProgress: (progress) => {
            safeSendMessage(
              {
                type: 'STYLE_SCAN_PROGRESS',
                payload: progress,
              },
              dispose
            );
          },
        });
        sendResponse({ ok: true, data: { started: true } });
        return false;
      }

      if (message.type === 'CANCEL_INBOX_STYLE_SCAN') {
        styleScanner.stop('Coleta cancelada pelo usuário.');
        sendResponse({ ok: true, data: { cancelled: true } });
        return false;
      }

      if (message.type === 'RUN_SELECTOR_DIAGNOSTICS') {
        const snapshot = extractThreadSnapshot(
          document,
          location.href,
          currentOverrides,
          currentRules.maxHistoryMessages
        );
        const result = buildSelectorDiagnostics(
          document,
          location.href,
          snapshot.isMarketplace,
          snapshot.marketplaceSignal,
          currentOverrides,
          {
            buyerName: snapshot.buyerName,
            listingTitle: snapshot.listingTitle,
            listingId: snapshot.listingId,
            messagesCount: snapshot.messages.length,
            lastMessageRole: snapshot.lastMessageRole,
            recentMessages: snapshot.messages.slice(-4).map((m) => ({
              role: m.role,
              text: m.text.slice(0, 90),
              roleReason: m.roleReason,
            })),
          }
        );
        sendResponse({ ok: true, data: { result } });
        return false;
      }

      if (message.type === 'VERIFY_BEFORE_SEND') {
        const snapshots = extractAllThreadSnapshots(
          document,
          location.href,
          currentOverrides,
          currentRules.maxHistoryMessages
        );
        const snap =
          snapshots.find((s) => s.threadId === message.payload.threadId) ??
          extractThreadSnapshot(
            document,
            location.href,
            currentOverrides,
            currentRules.maxHistoryMessages
          );
        if (!snap.isMarketplace) {
          sendResponse({
            ok: false,
            error: 'Abortado: a conversa ativa não é do Facebook Marketplace.',
          });
          return false;
        }
        if (snap.threadId !== message.payload.threadId) {
          sendResponse({
            ok: false,
            error: 'A conversa aberta na aba mudou antes do envio.',
          });
          return false;
        }
        if (
          message.payload.expectedLastBuyerHash &&
          snap.lastBuyerMessageHash &&
          snap.lastBuyerMessageHash !== message.payload.expectedLastBuyerHash
        ) {
          sendResponse({
            ok: false,
            error: 'O comprador enviou uma nova mensagem enquanto a resposta era preparada.',
          });
          return false;
        }
        sendResponse({ ok: true, data: { verified: true } });
        return false;
      }

      if (message.type === 'SEND_REPLY_IN_TAB') {
        sendMessageInActiveThread(document, location.href, {
          threadId: message.payload.threadId,
          text: message.payload.text,
          expectedLastBuyerHash: message.payload.expectedLastBuyerHash,
          minDelayMs: message.payload.minDelayMs,
          maxDelayMs: message.payload.maxDelayMs,
          overrides: currentOverrides,
          skipUserTypingCheck: !message.payload.expectedLastBuyerHash,
        })
          .then((outcome) => {
            if (outcome.ok) {
              sendResponse({ ok: true, data: outcome });
            } else {
              sendResponse({ ok: false, error: outcome.error || 'Falha ao enviar mensagem.' });
            }
          })
          .catch((err) => {
            sendResponse({
              ok: false,
              error: err instanceof Error ? err.message : 'Erro inesperado ao enviar no Lexical.',
            });
          });
        return true;
      }
    } catch (err) {
      sendResponse({
        ok: false,
        error: err instanceof Error ? err.message : 'Erro interno no Content Script.',
      });
      return false;
    }

    return false;
  };

  win[CLEANUP_KEY] = dispose;

  try {
    chrome.runtime.onMessage.addListener(onRuntimeMessage);
    unsubscribeStorage = subscribeState((nextState) => {
      if (disposed) return;
      currentRules = nextState.rules;
      currentOverrides = nextState.selectorOverrides;
      currentAutoCaptureStyle = nextState.styleLearning.autoCaptureEnabled;
      currentThreadStates = nextState.threadStates;
      threadToggleOverlay.refresh();
      if (currentRules.enabled || currentAutoCaptureStyle) {
        runner.triggerScanNow(false);
      }
    });
  } catch {
    dispose();
    return;
  }

  runner.start();
  threadToggleOverlay.start();

  try {
    loadState()
      .then((state) => {
        if (disposed) return;
        currentRules = state.rules;
        currentOverrides = state.selectorOverrides;
        currentAutoCaptureStyle = state.styleLearning.autoCaptureEnabled;
        currentThreadStates = state.threadStates;
        threadToggleOverlay.refresh();
        sendHeartbeat();
        safeSendMessage(
          {
            type: 'CONTENT_LOG',
            payload: {
              level: 'info',
              type: 'system',
              summary: 'Monitor conectado à aba do Facebook Marketplace.',
              detail: location.href,
            },
          },
          dispose
        );
        runner.triggerScanNow(false);
      })
      .catch(() => undefined);
  } catch {
    dispose();
    return;
  }

  heartbeatTimer = window.setInterval(sendHeartbeat, 25_000);
}

initContentScript();
