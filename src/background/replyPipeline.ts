import { buildMarketplacePrompt } from '../core/ai/promptBuilder';
import {
  generateAIReplyDecision,
  getActiveModelName,
  isProviderConfigured,
} from '../core/ai/provider';
import { evaluateDecisionGuard, evaluatePreAiGuard } from '../core/decisionGuard';
import { matchProduct } from '../core/productMatcher';
import { checkThreadEligibility } from '../core/rateLimiter';
import {
  buildExtensionSentKey,
  createMessageOriginRecord,
  filterOutAiSamples,
  normalizeForStyleHash,
  upsertMessageOrigins,
} from '../core/styleCollector';
import { getTodayKey } from '../shared/defaults';
import type { ExtensionMessage, MessageResponse } from '../shared/messages';
import {
  appendLog,
  getOrCreateThreadState,
  loadState,
  updateState,
  upsertReviewItem,
} from '../shared/storage';
import type { SelectorOverrides, ThreadSnapshot } from '../shared/types';
import { sendReplyInMainWorld } from './mainWorldSender';
import {
  notifyCriticalError,
  notifyDiscordCriticalError,
  notifyDiscordReviewNeeded,
  notifyReviewNeeded,
} from './notifications';
import { recordReviewEditSample } from './stylePipeline';
import { findMarketplaceTab, openOrFocusMarketplaceTab, updateExtensionBadge } from './watchdog';

const inFlightThreads = new Set<string>();
const tabSendChains = new Map<number, Promise<void>>();
const retryTimersByThread = new Map<string, ReturnType<typeof setTimeout>>();
const pendingInFlightRetry = new Map<
  string,
  { snapshot: ThreadSnapshot; senderTabId?: number; force: boolean }
>();
const MAX_SEND_BUBBLES = 3;
export const THREAD_RETRY_ALARM_PREFIX = 'thread-retry:';
const SESSION_RETRIES_KEY = 'fb_marketplace_pending_retries_v1';
const ALARM_THRESHOLD_MS = 20_000;

interface StoredRetryEntry {
  snapshot: ThreadSnapshot;
  senderTabId?: number;
  scheduledAt: number;
}

async function saveSessionRetry(entry: StoredRetryEntry): Promise<void> {
  if (!chrome.storage?.session) return;
  try {
    const res = await chrome.storage.session.get(SESSION_RETRIES_KEY);
    const map = (res[SESSION_RETRIES_KEY] as Record<string, StoredRetryEntry> | undefined) ?? {};
    map[entry.snapshot.threadId] = entry;
    await chrome.storage.session.set({ [SESSION_RETRIES_KEY]: map });
  } catch {
    // Fallback silencioso se storage.session indisponível
  }
}

async function popSessionRetry(threadId: string): Promise<StoredRetryEntry | null> {
  if (!chrome.storage?.session) return null;
  try {
    const res = await chrome.storage.session.get(SESSION_RETRIES_KEY);
    const map = (res[SESSION_RETRIES_KEY] as Record<string, StoredRetryEntry> | undefined) ?? {};
    const entry = map[threadId] ?? null;
    if (entry) {
      delete map[threadId];
      await chrome.storage.session.set({ [SESSION_RETRIES_KEY]: map });
    }
    return entry;
  } catch {
    return null;
  }
}

export async function handleThreadRetryAlarm(alarmName: string): Promise<void> {
  if (!alarmName.startsWith(THREAD_RETRY_ALARM_PREFIX)) return;
  const threadId = alarmName.slice(THREAD_RETRY_ALARM_PREFIX.length);
  const entry = await popSessionRetry(threadId);
  if (!entry) return;
  await processThreadCandidate(entry.snapshot, entry.senderTabId, false);
}

function withTabSendLock<T>(tabId: number, fn: () => Promise<T>): Promise<T> {
  const prev = tabSendChains.get(tabId) ?? Promise.resolve();
  const next = prev.catch(() => undefined).then(fn);
  const tail = next.then(
    () => undefined,
    () => undefined
  );
  tabSendChains.set(tabId, tail);
  tail.finally(() => {
    if (tabSendChains.get(tabId) === tail) {
      tabSendChains.delete(tabId);
    }
  });
  return next;
}

function scheduleThreadRetry(
  snapshot: ThreadSnapshot,
  senderTabId: number | undefined,
  delayMs: number
): void {
  clearThreadRetry(snapshot.threadId);
  const safeDelay = Math.max(800, Math.min(45_000, delayMs));
  // Acima de 20s usamos chrome.alarms + storage.session para sobreviver à hibernação de 30s do SW MV3
  if (safeDelay > ALARM_THRESHOLD_MS && chrome.alarms?.create && chrome.storage?.session) {
    void saveSessionRetry({ snapshot, senderTabId, scheduledAt: Date.now() }).then(() => {
      chrome.alarms.create(`${THREAD_RETRY_ALARM_PREFIX}${snapshot.threadId}`, {
        when: Date.now() + safeDelay,
      });
    });
    return;
  }

  const timer = setTimeout(() => {
    retryTimersByThread.delete(snapshot.threadId);
    void processThreadCandidate(snapshot, senderTabId, false);
  }, safeDelay);
  retryTimersByThread.set(snapshot.threadId, timer);
}

function clearThreadRetry(threadId: string): void {
  const existing = retryTimersByThread.get(threadId);
  if (existing) {
    clearTimeout(existing);
    retryTimersByThread.delete(threadId);
  }
  if (chrome.alarms?.clear) {
    chrome.alarms.clear(`${THREAD_RETRY_ALARM_PREFIX}${threadId}`).catch(() => undefined);
  }
  void popSessionRetry(threadId);
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function splitDraftIntoBubbles(text: string, allowSplit: boolean): string[] {
  const trimmed = text.trim();
  if (!trimmed) return [];
  if (!allowSplit) return [trimmed];

  const parts = trimmed
    .split(/\n\s*\n+/)
    .map((p) => p.trim())
    .filter(Boolean);

  if (parts.length <= 1) return [trimmed];
  if (parts.length <= MAX_SEND_BUBBLES) return parts;
  return [parts[0], parts[1], parts.slice(2).join('\n').trim()];
}

function computeInterBubblePauseMs(nextBubbleText: string, minDelayMs: number, maxDelayMs: number): number {
  const baseTypingMs = 550 + nextBubbleText.length * 18;
  const clamped = Math.min(Math.max(maxDelayMs + 800, 1400), Math.max(minDelayMs, baseTypingMs));
  const jitter = Math.floor(Math.random() * 380);
  return Math.min(2800, Math.max(650, clamped + jitter));
}

interface BubbleSequenceResult {
  ok: boolean;
  sentBubbles: string[];
  sentHashes: string[];
  lastSentHash?: string;
  insertMethod?: string;
  sendMethod?: string;
  error?: string;
}

async function sendBubbleSequence(params: {
  tabId: number;
  threadId: string;
  bubbles: string[];
  expectedLastBuyerHash?: string;
  minDelayMs: number;
  maxDelayMs: number;
  skipUserTypingCheck: boolean;
  overrides?: SelectorOverrides;
  buyerName?: string;
  listingTitle?: string;
  listingId?: string;
}): Promise<BubbleSequenceResult> {
  const sentBubbles: string[] = [];
  const sentHashes: string[] = [];
  let insertMethod: string | undefined;
  let sendMethod: string | undefined;

  for (let i = 0; i < params.bubbles.length; i++) {
    const bubble = params.bubbles[i].trim();
    if (!bubble) continue;

    // Antes de bolhas seguintes, aguarda pausa natural de digitação e revalida que a conversa não mudou
    if (i > 0) {
      await sleep(computeInterBubblePauseMs(bubble, params.minDelayMs, params.maxDelayMs));

      if (!params.skipUserTypingCheck) {
        try {
          const verifyResp = (await chrome.tabs.sendMessage(params.tabId, {
            type: 'VERIFY_BEFORE_SEND',
            payload: {
              threadId: params.threadId,
              expectedLastBuyerHash: params.expectedLastBuyerHash,
            },
          } satisfies ExtensionMessage)) as MessageResponse<{ verified: boolean }> | undefined;

          if (!verifyResp?.ok) {
            // 1ª bolha já foi enviada; interrompe as restantes sem gerar erro nem spam
            return {
              ok: sentBubbles.length > 0,
              sentBubbles,
              sentHashes,
              lastSentHash: sentHashes[sentHashes.length - 1],
              insertMethod,
              sendMethod,
            };
          }
        } catch {
          return {
            ok: sentBubbles.length > 0,
            sentBubbles,
            sentHashes,
            lastSentHash: sentHashes[sentHashes.length - 1],
            insertMethod,
            sendMethod,
          };
        }
      }
    }

    let mwOutcome;
    try {
      mwOutcome = await sendReplyInMainWorld(params.tabId, params.threadId, bubble, {
        minDelayMs: i === 0 ? params.minDelayMs : 220,
        maxDelayMs: i === 0 ? params.maxDelayMs : 520,
        skipUserTypingCheck: params.skipUserTypingCheck,
        overrides: params.overrides,
        buyerName: params.buyerName,
        listingTitle: params.listingTitle,
        listingId: params.listingId,
      });
    } catch (err) {
      return {
        ok: sentBubbles.length > 0,
        sentBubbles,
        sentHashes,
        lastSentHash: sentHashes[sentHashes.length - 1],
        insertMethod,
        sendMethod,
        error: err instanceof Error ? err.message : 'Erro ao executar envio no MAIN WORLD.',
      };
    }

    if (!mwOutcome.ok) {
      return {
        ok: sentBubbles.length > 0,
        sentBubbles,
        sentHashes,
        lastSentHash: sentHashes[sentHashes.length - 1],
        insertMethod,
        sendMethod,
        error: mwOutcome.error || 'Falha ao enviar no editor Lexical.',
      };
    }

    sentBubbles.push(bubble);
    if (mwOutcome.sentHash) sentHashes.push(mwOutcome.sentHash);
    insertMethod = mwOutcome.insertMethod ?? insertMethod;
    sendMethod = mwOutcome.sendMethod ?? sendMethod;
  }

  return {
    ok: sentBubbles.length > 0,
    sentBubbles,
    sentHashes,
    lastSentHash: sentHashes[sentHashes.length - 1],
    insertMethod,
    sendMethod,
  };
}

export async function processThreadCandidate(
  snapshot: ThreadSnapshot,
  senderTabId?: number,
  force = false
): Promise<void> {
  if (inFlightThreads.has(snapshot.threadId)) {
    pendingInFlightRetry.set(snapshot.threadId, { snapshot, senderTabId, force });
    await updateState((draft) => {
      appendLog(draft, {
        level: 'info',
        type: 'processing',
        threadId: snapshot.threadId,
        buyerName: snapshot.buyerName,
        listingTitle: snapshot.listingTitle,
        summary: 'Conversa já está em processamento pela IA (aguardando término).',
      });
    });
    return;
  }
  clearThreadRetry(snapshot.threadId);
  inFlightThreads.add(snapshot.threadId);

  try {
    const state = await loadState();
    const stateForCheck = force
      ? {
          ...state,
          rules: { ...state.rules, enabled: true, globalCooldownSeconds: 0 },
          processedHashes: {},
        }
      : state;
    const eligibility = checkThreadEligibility(stateForCheck, snapshot);

    if (!eligibility.eligible) {
      if (eligibility.markHumanTakeover) {
        const lastSellerMsg = [...snapshot.messages].reverse().find((m) => m.role === 'seller');
        await updateState((draft) => {
          const ts = getOrCreateThreadState(draft, snapshot.threadId);
          ts.humanPausedUntil = Date.now() + draft.rules.humanTakeoverHours * 3600_000;
          ts.buyerName = snapshot.buyerName || ts.buyerName;
          ts.listingTitle = snapshot.listingTitle || ts.listingTitle;
          ts.threadUrl = snapshot.threadUrl || ts.threadUrl;
          ts.lastUpdatedAt = Date.now();
          if (lastSellerMsg?.text?.trim()) {
            draft.messageOrigins = upsertMessageOrigins(draft.messageOrigins, [
              createMessageOriginRecord({
                threadId: snapshot.threadId,
                buyerName: snapshot.buyerName,
                listingTitle: snapshot.listingTitle,
                author: 'seller_manual',
                text: lastSellerMsg.text,
              }),
            ]);
          }
          appendLog(draft, {
            level: 'info',
            type: 'processing',
            threadId: snapshot.threadId,
            buyerName: snapshot.buyerName,
            listingTitle: snapshot.listingTitle,
            summary: `Handoff humano ativado por ${draft.rules.humanTakeoverHours}h (você respondeu manualmente).`,
            detail: lastSellerMsg?.text ? `Última msg do vendedor: "${lastSellerMsg.text.slice(0, 140)}"` : undefined,
          });
        });
      } else {
        const reason = eligibility.skipReason ?? '';
        const cooldownMatch = reason.match(/cooldown global \((\d+)s\)/i);
        if (cooldownMatch) {
          scheduleThreadRetry(snapshot, senderTabId, Number(cooldownMatch[1]) * 1000 + 400);
        } else if (/estabilização/i.test(reason)) {
          scheduleThreadRetry(snapshot, senderTabId, 10_500);
        }

        await updateState((draft) => {
          appendLog(draft, {
            level: 'info',
            type: 'processing',
            threadId: snapshot.threadId,
            buyerName: snapshot.buyerName,
            listingTitle: snapshot.listingTitle,
            summary: `Ignorado pelo filtro: ${eligibility.skipReason ?? 'não elegível'}`,
            detail: snapshot.lastBuyerMessageText.slice(0, 120),
          });
        });
      }
      return;
    }

    if (eligibility.clearFalsePause) {
      await updateState((draft) => {
        const ts = draft.threadStates[snapshot.threadId];
        if (ts) {
          ts.humanPausedUntil = undefined;
          ts.lastUpdatedAt = Date.now();
        }
      });
    }

    if (!isProviderConfigured(state.provider)) {
      await updateState((draft) => {
        draft.watchdog.lastError =
          'Provedor de IA não configurado. Conecte o OpenRouter ou Google Gemini nas Configurações.';
        appendLog(draft, {
          level: 'warning',
          type: 'error',
          threadId: snapshot.threadId,
          buyerName: snapshot.buyerName,
          listingTitle: snapshot.listingTitle,
          summary: 'Mensagem recebida, mas nenhum provedor de IA está conectado.',
        });
      });
      return;
    }

    const threadStateBefore = state.threadStates[snapshot.threadId];
    const match = matchProduct(state.products, snapshot.listingTitle, snapshot.listingId);

    // Pré-triagem determinística: evita gastar tokens em eventos que sempre vão para revisão humana
    if (!force) {
      const preGuard = evaluatePreAiGuard({
        rules: state.rules,
        lastBuyerMessage: snapshot.lastBuyerMessageText,
        lastBuyerHasOnlyMedia: snapshot.lastBuyerHasOnlyMedia,
        threadAutoReplyCount: threadStateBefore?.autoReplyCount ?? 0,
        allowWhatsappInChat: state.sellerProfile.allowWhatsappInChat,
      });

      if (preGuard) {
        let createdReviewId = '';
        let shouldNotifyDiscord = false;
        const updated = await updateState((draft) => {
          draft.processedHashes[snapshot.lastBuyerMessageHash] = Date.now();
          const prevPending = draft.reviewQueue.find(
            (r) => r.status === 'pending' && r.threadId === snapshot.threadId
          );
          shouldNotifyDiscord =
            prevPending?.lastBuyerMessageHash !== snapshot.lastBuyerMessageHash;

          const item = upsertReviewItem(draft, {
            threadId: snapshot.threadId,
            threadUrl: snapshot.threadUrl,
            buyerName: snapshot.buyerName,
            listingId: snapshot.listingId,
            listingTitle: snapshot.listingTitle,
            listingPriceText: snapshot.listingPriceText,
            matchedProductId: match.product?.id,
            matchedProductTitle: match.product?.title,
            lastBuyerMessage: snapshot.lastBuyerMessageText,
            lastBuyerMessageHash: snapshot.lastBuyerMessageHash,
            suggestedReply: '',
            suggestedMessages: [],
            reason: preGuard.reason,
            intent: preGuard.intent,
            confidence: 1,
            missingInfo: [],
            guardCode: preGuard.guardCode,
          });
          createdReviewId = item.id;

          appendLog(draft, {
            level: 'warning',
            type: 'escalated',
            threadId: snapshot.threadId,
            buyerName: snapshot.buyerName,
            listingTitle: snapshot.listingTitle,
            tokensUsed: 0,
            latencyMs: 0,
            summary: `Encaminhado para revisão sem chamar IA (pré-triagem local · ${preGuard.guardCode})`,
            detail: `${preGuard.reason} | Msg: "${snapshot.lastBuyerMessageText.slice(0, 120)}"`,
          });
        });

        const created = updated.reviewQueue.find((r) => r.id === createdReviewId);
        if (created) {
          notifyReviewNeeded(created);
          if (shouldNotifyDiscord) {
            void notifyDiscordReviewNeeded(updated.discordWebhook, created);
          }
        }
        await updateExtensionBadge(updated);
        return;
      }
    }

    const hasSellerReplied =
      (threadStateBefore?.autoReplyCount ?? 0) > 0 ||
      snapshot.messages.some((m) => m.role === 'seller');
    const prompt = buildMarketplacePrompt({
      sellerProfile: state.sellerProfile,
      styleProfile: state.styleLearning.applyToReplies ? state.styleLearning.profile : null,
      splitMessagesMode: state.styleLearning.splitMessagesMode,
      matchedProduct: match.product,
      listingTitle: snapshot.listingTitle,
      listingPriceText: snapshot.listingPriceText,
      buyerName: snapshot.buyerName,
      messages: snapshot.messages,
      hasSellerReplied,
    });

    const activeProvider = state.provider.activeProvider;
    const activeModel = getActiveModelName(state.provider);

    await updateState((draft) => {
      appendLog(draft, {
        level: 'info',
        type: 'processing',
        threadId: snapshot.threadId,
        buyerName: snapshot.buyerName,
        listingTitle: snapshot.listingTitle,
        provider: activeProvider,
        model: activeModel,
        summary: `Consultando IA (${activeModel}) · ${
          match.product
            ? `Produto: ${match.product.title} (${match.matchSource})`
            : 'Anúncio não cadastrado (Perfil Global)'
        }`,
        detail: `Comprador: "${snapshot.lastBuyerMessageText.slice(0, 140)}"`,
      });
    });

    const aiStartedAt = performance.now();
    let decision;
    try {
      decision = await generateAIReplyDecision(state.provider, prompt);
    } catch (err) {
      const errMsg = err instanceof Error ? err.message : 'Erro desconhecido ao consultar IA.';
      const latencyMs = Math.round(performance.now() - aiStartedAt);
      await updateState((draft) => {
        draft.watchdog.lastError = errMsg;
        appendLog(draft, {
          level: 'error',
          type: 'error',
          threadId: snapshot.threadId,
          buyerName: snapshot.buyerName,
          listingTitle: snapshot.listingTitle,
          provider: activeProvider,
          model: activeModel,
          latencyMs,
          summary: 'Falha ao consultar IA',
          detail: errMsg,
        });
      });
      if (/401|403|expir|API Key|não conectado/i.test(errMsg)) {
        notifyCriticalError('Falha de autenticação na IA', errMsg, 'ai-auth');
        void notifyDiscordCriticalError(
          state.discordWebhook,
          'Falha de autenticação na IA',
          errMsg
        );
      }
      return;
    }
    const aiLatencyMs = Math.round(performance.now() - aiStartedAt);

    const guard = evaluateDecisionGuard({
      decision,
      rules: state.rules,
      matchedProduct: match.product,
      lastBuyerMessage: snapshot.lastBuyerMessageText,
      lastBuyerHasOnlyMedia: snapshot.lastBuyerHasOnlyMedia,
      threadAutoReplyCount: threadStateBefore?.autoReplyCount ?? 0,
      splitMessagesMode: state.styleLearning.splitMessagesMode,
      allowWhatsappInChat: state.sellerProfile.allowWhatsappInChat,
      messages: snapshot.messages,
      buyerName: snapshot.buyerName,
    });

    if (guard.finalAction === 'ignore') {
      const updated = await updateState((draft) => {
        draft.processedHashes[snapshot.lastBuyerMessageHash] = Date.now();
        appendLog(draft, {
          level: 'info',
          type: 'ignored',
          threadId: snapshot.threadId,
          buyerName: snapshot.buyerName,
          listingTitle: snapshot.listingTitle,
          provider: activeProvider,
          model: activeModel,
          tokensUsed: decision.usage?.totalTokens,
          latencyMs: aiLatencyMs,
          summary: `Mensagem ignorada pela IA: ${guard.reason}`,
          detail: snapshot.lastBuyerMessageText,
        });
      });
      await updateExtensionBadge(updated);
      return;
    }

    if (guard.finalAction === 'escalate') {
      let createdReviewId = '';
      let shouldNotifyDiscord = false;
      const updated = await updateState((draft) => {
        draft.processedHashes[snapshot.lastBuyerMessageHash] = Date.now();
        const prevPending = draft.reviewQueue.find(
          (r) => r.status === 'pending' && r.threadId === snapshot.threadId
        );
        shouldNotifyDiscord =
          force || prevPending?.lastBuyerMessageHash !== snapshot.lastBuyerMessageHash;

        const reviewDraftText =
          guard.replyMessages.length > 1
            ? guard.replyMessages.join('\n\n')
            : guard.replyText ?? '';
        const item = upsertReviewItem(draft, {
          threadId: snapshot.threadId,
          threadUrl: snapshot.threadUrl,
          buyerName: snapshot.buyerName,
          listingId: snapshot.listingId,
          listingTitle: snapshot.listingTitle,
          listingPriceText: snapshot.listingPriceText,
          matchedProductId: match.product?.id,
          matchedProductTitle: match.product?.title,
          lastBuyerMessage: snapshot.lastBuyerMessageText,
          lastBuyerMessageHash: snapshot.lastBuyerMessageHash,
          suggestedReply: reviewDraftText,
          suggestedMessages: guard.replyMessages,
          reason: guard.reason,
          intent: decision.intent,
          confidence: decision.confidence,
          missingInfo: decision.missingInfo ?? [],
          guardCode: guard.guardCode,
        });
        createdReviewId = item.id;

        appendLog(draft, {
          level: 'warning',
          type: 'escalated',
          threadId: snapshot.threadId,
          buyerName: snapshot.buyerName,
          listingTitle: snapshot.listingTitle,
          provider: activeProvider,
          model: activeModel,
          tokensUsed: decision.usage?.totalTokens,
          latencyMs: aiLatencyMs,
          summary: `Encaminhado para revisão humana (${Math.round(decision.confidence * 100)}% · ${decision.intent})`,
          detail: `${guard.reason}${guard.guardCode ? ` [${guard.guardCode}]` : ''} | Msg: "${snapshot.lastBuyerMessageText.slice(0, 120)}"`,
        });
      });

      const created = updated.reviewQueue.find((r) => r.id === createdReviewId);
      if (created) {
        notifyReviewNeeded(created);
        if (shouldNotifyDiscord) {
          void notifyDiscordReviewNeeded(updated.discordWebhook, created);
        }
      }
      await updateExtensionBadge(updated);
      return;
    }

    // guard.finalAction === 'reply' -> enviar no Content Script
    const targetTabId = senderTabId ?? state.watchdog.marketplaceTabId ?? (await findMarketplaceTab())?.id;
    if (!targetTabId || !guard.replyText) {
      await updateState((draft) => {
        appendLog(draft, {
          level: 'error',
          type: 'error',
          threadId: snapshot.threadId,
          buyerName: snapshot.buyerName,
          listingTitle: snapshot.listingTitle,
          summary: 'Aba do Facebook Marketplace não encontrada para enviar resposta.',
        });
      });
      return;
    }

    // Bloqueio extra anti-duplicação: nunca enviar o mesmo texto idêntico na mesma conversa em < 5 min
    if (
      !force &&
      threadStateBefore?.lastExtensionSentText &&
      threadStateBefore.lastAutoReplyAt &&
      Date.now() - threadStateBefore.lastAutoReplyAt < 5 * 60_000 &&
      threadStateBefore.lastExtensionSentText.trim().toLowerCase() ===
        guard.replyText.trim().toLowerCase()
    ) {
      await updateState((draft) => {
        draft.processedHashes[snapshot.lastBuyerMessageHash] = Date.now();
        appendLog(draft, {
          level: 'info',
          type: 'processing',
          threadId: snapshot.threadId,
          buyerName: snapshot.buyerName,
          listingTitle: snapshot.listingTitle,
          summary: 'Envio duplicado bloqueado (mesma resposta já enviada recentemente nesta conversa).',
          detail: guard.replyText?.slice(0, 140),
        });
      });
      return;
    }

    // 1. Verifica anti-race-condition no Content Script antes de injetar no MAIN WORLD
    let verifyResp: MessageResponse<{ verified: boolean }> | undefined;
    try {
      verifyResp = (await chrome.tabs.sendMessage(targetTabId, {
        type: 'VERIFY_BEFORE_SEND',
        payload: {
          threadId: snapshot.threadId,
          expectedLastBuyerHash: snapshot.lastBuyerMessageHash,
        },
      } satisfies ExtensionMessage)) as MessageResponse<{ verified: boolean }>;
    } catch (err) {
      verifyResp = {
        ok: false,
        error: err instanceof Error ? err.message : 'Sem resposta da aba do Facebook.',
      };
    }

    const bubblesToSend =
      guard.replyMessages.length > 0
        ? guard.replyMessages
        : guard.replyText
          ? [guard.replyText]
          : [];

    let seqOutcome: BubbleSequenceResult;

    if (!verifyResp?.ok) {
      seqOutcome = {
        ok: false,
        sentBubbles: [],
        sentHashes: [],
        error: verifyResp?.ok === false ? verifyResp.error : 'Falha ao validar conversa antes do envio.',
      };
    } else {
      // PRÉ-GRAVAÇÃO (write-ahead) ANTES de digitar no Lexical:
      // elimina qualquer corrida caso o MutationObserver leia a bolha no DOM antes de sendBubbleSequence retornar.
      await updateState((draft) => {
        const preTs = Date.now();
        const combined = bubblesToSend.join('\n');
        const records = bubblesToSend.map((b) =>
          createMessageOriginRecord({
            threadId: snapshot.threadId,
            buyerName: snapshot.buyerName,
            listingTitle: snapshot.listingTitle,
            author: 'ai_auto',
            text: b,
            timestamp: preTs,
          })
        );
        for (const b of bubblesToSend) {
          draft.extensionSentHashes[buildExtensionSentKey(snapshot.threadId, b)] = preTs;
        }
        if (combined) {
          draft.extensionSentHashes[buildExtensionSentKey(snapshot.threadId, combined)] = preTs;
          if (bubblesToSend.length > 1) {
            records.push(
              createMessageOriginRecord({
                threadId: snapshot.threadId,
                buyerName: snapshot.buyerName,
                listingTitle: snapshot.listingTitle,
                author: 'ai_auto',
                text: combined,
                timestamp: preTs,
              })
            );
          }
        }
        draft.messageOrigins = upsertMessageOrigins(draft.messageOrigins, records);
        draft.styleLearning.samples = filterOutAiSamples(
          draft.styleLearning.samples,
          draft.extensionSentHashes,
          draft.messageOrigins
        );
      });

      seqOutcome = await withTabSendLock(targetTabId, () =>
        sendBubbleSequence({
          tabId: targetTabId,
          threadId: snapshot.threadId,
          bubbles: bubblesToSend,
          expectedLastBuyerHash: snapshot.lastBuyerMessageHash,
          minDelayMs: state.rules.minTypingDelayMs,
          maxDelayMs: state.rules.maxTypingDelayMs,
          skipUserTypingCheck: false,
          overrides: state.selectorOverrides,
          buyerName: snapshot.buyerName,
          listingTitle: snapshot.listingTitle,
          listingId: snapshot.listingId,
        })
      );
    }

    if (seqOutcome.ok) {
      const sentJoined = seqOutcome.sentBubbles.join('\n');
      const sentCount = seqOutcome.sentBubbles.length;
      const viaInfo =
        seqOutcome.insertMethod && seqOutcome.sendMethod
          ? ` [${seqOutcome.insertMethod} + ${seqOutcome.sendMethod}]`
          : '';
      const updated = await updateState((draft) => {
        const nowTs = Date.now();
        draft.processedHashes[snapshot.lastBuyerMessageHash] = nowTs;
        // Registra hash de cada bolha individual E do texto combinado (anti-loop + anti-falso-handoff)
        for (const b of seqOutcome.sentBubbles) {
          draft.extensionSentHashes[buildExtensionSentKey(snapshot.threadId, b)] = nowTs;
        }
        draft.extensionSentHashes[buildExtensionSentKey(snapshot.threadId, sentJoined)] = nowTs;

        const ts = getOrCreateThreadState(draft, snapshot.threadId);
        ts.autoReplyCount += 1;
        ts.lastAutoReplyAt = nowTs;
        ts.lastExtensionSentHash = seqOutcome.lastSentHash;
        ts.lastExtensionSentText = sentJoined;
        ts.lastUpdatedAt = nowTs;

        const today = getTodayKey();
        if (draft.watchdog.sentTodayDate !== today) {
          draft.watchdog.sentTodayDate = today;
          draft.watchdog.sentTodayCount = 0;
        }
        draft.watchdog.sentTodayCount += 1;
        draft.watchdog.globalLastSentAt = nowTs;
        draft.watchdog.lastError = null;

        appendLog(draft, {
          level: 'success',
          type: 'auto_replied',
          threadId: snapshot.threadId,
          buyerName: snapshot.buyerName,
          listingTitle: snapshot.listingTitle,
          provider: activeProvider,
          model: activeModel,
          tokensUsed: decision.usage?.totalTokens,
          latencyMs: aiLatencyMs,
          summary: `Respondido automaticamente${sentCount > 1 ? ` em ${sentCount} msgs` : ''} (${Math.round(decision.confidence * 100)}% · ${decision.intent})${viaInfo}`,
          detail: `Comprador: "${snapshot.lastBuyerMessageText.slice(0, 100)}" → Resposta: "${sentJoined.slice(0, 180)}"`,
        });
      });
      await updateExtensionBadge(updated);
    } else {
      const failReason = seqOutcome.error || 'Falha ao enviar na aba.';
      let fallbackReviewId = '';
      const updated = await updateState((draft) => {
        draft.processedHashes[snapshot.lastBuyerMessageHash] = Date.now();
        const fallbackItem = upsertReviewItem(draft, {
          threadId: snapshot.threadId,
          threadUrl: snapshot.threadUrl,
          buyerName: snapshot.buyerName,
          listingId: snapshot.listingId,
          listingTitle: snapshot.listingTitle,
          listingPriceText: snapshot.listingPriceText,
          matchedProductId: match.product?.id,
          matchedProductTitle: match.product?.title,
          lastBuyerMessage: snapshot.lastBuyerMessageText,
          lastBuyerMessageHash: snapshot.lastBuyerMessageHash,
          suggestedReply:
            bubblesToSend.length > 1 ? bubblesToSend.join('\n\n') : guard.replyText ?? '',
          suggestedMessages: bubblesToSend,
          reason: `Não foi possível enviar automaticamente (${failReason}). Revise e envie com 1 clique.`,
          intent: decision.intent,
          confidence: decision.confidence,
          missingInfo: [],
          guardCode: 'DOM_SEND_FALLBACK',
        });
        fallbackReviewId = fallbackItem.id;
        appendLog(draft, {
          level: 'warning',
          type: 'escalated',
          threadId: snapshot.threadId,
          buyerName: snapshot.buyerName,
          listingTitle: snapshot.listingTitle,
          latencyMs: aiLatencyMs,
          summary: 'Envio automático bloqueado/falhou no DOM; movido para Revisão Humana.',
          detail: failReason,
        });
      });
      const fallbackCreated = updated.reviewQueue.find((r) => r.id === fallbackReviewId);
      if (fallbackCreated) {
        notifyReviewNeeded(fallbackCreated);
        void notifyDiscordReviewNeeded(updated.discordWebhook, fallbackCreated);
      }
      await updateExtensionBadge(updated);
    }
  } finally {
    inFlightThreads.delete(snapshot.threadId);
    const queuedRetry = pendingInFlightRetry.get(snapshot.threadId);
    if (queuedRetry) {
      pendingInFlightRetry.delete(snapshot.threadId);
      if (queuedRetry.snapshot.lastBuyerMessageHash !== snapshot.lastBuyerMessageHash) {
        scheduleThreadRetry(queuedRetry.snapshot, queuedRetry.senderTabId, 450);
      }
    }
  }
}

export async function sendApprovedReviewItem(
  reviewId: string,
  editedText: string
): Promise<{ ok: boolean; error?: string }> {
  const cleanText = editedText.trim();
  if (!cleanText) {
    return { ok: false, error: 'Digite uma resposta antes de enviar.' };
  }

  const state = await loadState();
  const item = state.reviewQueue.find((r) => r.id === reviewId);
  if (!item) {
    return { ok: false, error: 'Item de revisão não encontrado.' };
  }
  if (item.status !== 'pending') {
    return { ok: false, error: 'Este rascunho já foi enviado ou descartado.' };
  }
  if (inFlightThreads.has(item.threadId)) {
    return { ok: false, error: 'Já existe um envio em andamento para esta conversa.' };
  }

  inFlightThreads.add(item.threadId);
  try {
    const tab = await openOrFocusMarketplaceTab(item.threadUrl);
    if (!tab.id) {
      return { ok: false, error: 'Não foi possível abrir a aba do Facebook Marketplace.' };
    }

    // Se precisou navegar para outra URL, aguarda SPA renderizar a conversa
    if (tab.url !== item.threadUrl) {
      await sleep(2200);
    }

    const allowSplit = state.styleLearning.splitMessagesMode !== 'never';
    const bubbles = splitDraftIntoBubbles(cleanText, allowSplit);
    const originalSuggestedReply = item.suggestedReply;
    const isSellerEdited =
      normalizeForStyleHash(originalSuggestedReply ?? '') !==
      normalizeForStyleHash(bubbles.join('\n'));
    const reviewAuthor = isSellerEdited ? 'seller_edited' : 'ai_draft_approved';

    // PRÉ-GRAVAÇÃO (write-ahead) antes do envio no DOM para registrar autoria exata (IA aprovada vs edição do vendedor)
    await updateState((draft) => {
      const preTs = Date.now();
      const combined = bubbles.join('\n');
      const records = bubbles.map((b) =>
        createMessageOriginRecord({
          threadId: item.threadId,
          buyerName: item.buyerName,
          listingTitle: item.listingTitle,
          author: reviewAuthor,
          text: b,
          timestamp: preTs,
        })
      );
      if (bubbles.length > 1 && combined) {
        records.push(
          createMessageOriginRecord({
            threadId: item.threadId,
            buyerName: item.buyerName,
            listingTitle: item.listingTitle,
            author: reviewAuthor,
            text: combined,
            timestamp: preTs,
          })
        );
      }
      // Só adiciona em extensionSentHashes (bloqueio de estudo) quando NÃO houve edição humana
      if (!isSellerEdited) {
        for (const b of bubbles) {
          draft.extensionSentHashes[buildExtensionSentKey(item.threadId, b)] = preTs;
        }
        if (combined) {
          draft.extensionSentHashes[buildExtensionSentKey(item.threadId, combined)] = preTs;
        }
      }
      draft.messageOrigins = upsertMessageOrigins(draft.messageOrigins, records);
      if (!isSellerEdited) {
        draft.styleLearning.samples = filterOutAiSamples(
          draft.styleLearning.samples,
          draft.extensionSentHashes,
          draft.messageOrigins
        );
      }
    });

    const seqOutcome = await withTabSendLock(tab.id, () =>
      sendBubbleSequence({
        tabId: tab.id!,
        threadId: item.threadId,
        bubbles,
        minDelayMs: 250,
        maxDelayMs: 550,
        skipUserTypingCheck: true,
        overrides: state.selectorOverrides,
        buyerName: item.buyerName,
        listingTitle: item.listingTitle,
        listingId: item.listingId,
      })
    );

    if (!seqOutcome.ok) {
      return { ok: false, error: seqOutcome.error || 'Falha ao enviar mensagem na aba.' };
    }

    const sentJoined = seqOutcome.sentBubbles.join('\n');
    const sentCount = seqOutcome.sentBubbles.length;

    const updated = await updateState((draft) => {
      const nowTs = Date.now();
      const target = draft.reviewQueue.find((r) => r.id === reviewId);
      if (target) {
        target.status = 'sent';
        target.suggestedReply = cleanText;
        target.suggestedMessages = seqOutcome.sentBubbles;
      }
      if (item.lastBuyerMessageHash) {
        draft.processedHashes[item.lastBuyerMessageHash] = nowTs;
      }
      if (!isSellerEdited) {
        for (const b of seqOutcome.sentBubbles) {
          draft.extensionSentHashes[buildExtensionSentKey(item.threadId, b)] = nowTs;
        }
        draft.extensionSentHashes[buildExtensionSentKey(item.threadId, sentJoined)] = nowTs;
      }

      const ts = getOrCreateThreadState(draft, item.threadId);
      ts.lastAutoReplyAt = nowTs;
      ts.lastExtensionSentHash = seqOutcome.lastSentHash;
      ts.lastExtensionSentText = sentJoined;
      ts.lastUpdatedAt = nowTs;

      const today = getTodayKey();
      if (draft.watchdog.sentTodayDate !== today) {
        draft.watchdog.sentTodayDate = today;
        draft.watchdog.sentTodayCount = 0;
      }
      draft.watchdog.sentTodayCount += 1;
      draft.watchdog.globalLastSentAt = nowTs;

      appendLog(draft, {
        level: 'success',
        type: 'manual_replied',
        threadId: item.threadId,
        buyerName: item.buyerName,
        listingTitle: item.listingTitle,
        summary: `Rascunho aprovado e enviado${sentCount > 1 ? ` em ${sentCount} msgs` : ''} [${seqOutcome.insertMethod ?? 'lexical'} + ${seqOutcome.sendMethod ?? 'send'}]`,
        detail: sentJoined.slice(0, 180),
      });
    });

    await updateExtensionBadge(updated);
    if (updated.styleLearning.autoCaptureEnabled) {
      void recordReviewEditSample(
        { ...item, suggestedReply: originalSuggestedReply },
        sentJoined
      );
    }
    return { ok: true };
  } finally {
    inFlightThreads.delete(item.threadId);
  }
}
