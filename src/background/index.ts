import {
  applyCoachOperations,
  revertCoachUndoSnapshot,
  runCoachChatTurn,
} from '../core/ai/coachAgent';
import { buildMarketplacePrompt } from '../core/ai/promptBuilder';
import {
  applyStudyResultToProduct,
  studyProductWithAI,
} from '../core/ai/productEnricher';
import {
  generateAIReplyDecision,
  getActiveModelName,
  isProviderConfigured,
  listProviderModels,
  testProviderConnection,
} from '../core/ai/provider';
import { connectGoogleGeminiOAuth } from '../core/auth/googleOAuth';
import { connectOpenRouterWithPKCE } from '../core/auth/openrouterPkce';
import {
  buildDiscordTestPayload,
  sendDiscordWebhook,
} from '../core/notifications/discordWebhook';
import { evaluateDecisionGuard } from '../core/decisionGuard';
import {
  analyzeConversationDelivery,
  buildOriginFromGeocode,
  clearGeoCache,
  geocodeLocation,
  hasGeoHostPermission,
  testDeliveryLocationQuery,
  type FullDeliveryAssessment,
} from '../core/geo';
import { matchProduct } from '../core/productMatcher';
import type {
  CoachChatResponseData,
  ExtensionMessage,
  GeocodeOriginResponseData,
  MessageResponse,
  ModelsResponseData,
  PlaygroundResponseData,
  StudyProductResponseData,
  TestDeliveryGpsResponseData,
} from '../shared/messages';
import {
  appendLog,
  getOrCreateThreadState,
  loadState,
  subscribeState,
  updateState,
} from '../shared/storage';
import type { ChatMessage, CoachChatMessage, SelectorDiagnosticsResult } from '../shared/types';
import {
  getDiscordWebhookOriginPattern,
  sanitizeFacebookMarketplaceUrl,
  validateMessageSender,
} from './messageSecurity';
import {
  handleThreadRetryAlarm,
  processThreadCandidate,
  sendApprovedReviewItem,
  THREAD_RETRY_ALARM_PREFIX,
} from './replyPipeline';
import {
  importSelectedSellerListings,
  isListingSyncRunning,
  openFacebookListingPicker,
  stopSellerListingsSync,
} from './listingSyncPipeline';
import {
  maybeTriggerAutoStyleStudy,
  observeSnapshotForStyle,
  runSellerStyleStudy,
} from './stylePipeline';
import {
  ensureWatchdogAlarm,
  findAllMarketplaceTabs,
  findMarketplaceTab,
  openOrFocusMarketplaceTab,
  runWatchdogTick,
  sendTabMessageWithReinject,
  updateExtensionBadge,
  waitForTabComplete,
  WATCHDOG_ALARM_NAME,
} from './watchdog';

const MODEL_CACHE_TTL_MS = 12 * 60 * 60 * 1000; // 12h
const SW_BOOT_SESSION_KEY = 'fb_marketplace_sw_boot_id_v1';
const CURRENT_SW_BOOT_ID = `${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;

function clearStaleBackgroundScanFlags(): void {
  updateState((draft) => {
    if (draft.styleLearning.scanStatus.running) {
      draft.styleLearning.scanStatus.running = false;
    }
    if (draft.listingSync.running && !isListingSyncRunning()) {
      draft.listingSync.running = false;
      draft.listingSync.phase = 'cancelled';
    }
  }).catch(() => undefined);
}

async function recoverStaleFlagsOnServiceWorkerWake(): Promise<void> {
  try {
    if (chrome.storage?.session) {
      const prev = await chrome.storage.session.get(SW_BOOT_SESSION_KEY);
      if (prev[SW_BOOT_SESSION_KEY] !== CURRENT_SW_BOOT_ID) {
        await chrome.storage.session.set({ [SW_BOOT_SESSION_KEY]: CURRENT_SW_BOOT_ID });
        clearStaleBackgroundScanFlags();
      }
    }
  } catch {
    // ignora se storage.session indisponível
  }
}

chrome.runtime.onInstalled.addListener(() => {
  clearStaleBackgroundScanFlags();
  ensureWatchdogAlarm()
    .then(() => runWatchdogTick())
    .catch(() => undefined);
});

chrome.runtime.onStartup.addListener(() => {
  clearStaleBackgroundScanFlags();
  ensureWatchdogAlarm()
    .then(() => runWatchdogTick())
    .catch(() => undefined);
});

chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name === WATCHDOG_ALARM_NAME) {
    runWatchdogTick().catch(() => undefined);
    return;
  }
  if (alarm.name.startsWith(THREAD_RETRY_ALARM_PREFIX)) {
    handleThreadRetryAlarm(alarm.name).catch(() => undefined);
  }
});

chrome.notifications.onClicked.addListener((notificationId) => {
  chrome.notifications.clear(notificationId).catch(() => undefined);
  openOrFocusMarketplaceTab().catch(() => undefined);
});

subscribeState((nextState) => {
  updateExtensionBadge(nextState).catch(() => undefined);
});

async function openSidePanelOrFallback(preferredWindowId?: number): Promise<void> {
  if (chrome.sidePanel?.open) {
    if (preferredWindowId !== undefined) {
      try {
        await chrome.sidePanel.open({ windowId: preferredWindowId });
        return;
      } catch {
        // segue para consulta de aba ativa / janela fallback
      }
    }
    const [activeTab] = await chrome.tabs.query({ active: true, currentWindow: true });
    if (activeTab?.windowId !== undefined && activeTab.windowId !== preferredWindowId) {
      try {
        await chrome.sidePanel.open({ windowId: activeTab.windowId });
        return;
      } catch {
        // Fallback abaixo caso browser bloqueie gesture context
      }
    }
    if (activeTab?.id !== undefined) {
      try {
        await chrome.sidePanel.open({ tabId: activeTab.id });
        return;
      } catch {
        // Fallback abaixo
      }
    }
  }
  await chrome.windows.create({
    url: chrome.runtime.getURL('sidepanel.html'),
    type: 'popup',
    width: 440,
    height: 760,
  });
}

async function handleMessage(
  message: ExtensionMessage,
  sender: chrome.runtime.MessageSender
): Promise<MessageResponse> {
  switch (message.type) {
    case 'CONTENT_HEARTBEAT': {
      const updated = await updateState((draft) => {
        const senderTabId = sender.tab?.id;
        const shouldUpdatePrimary =
          message.payload.isMarketplace ||
          draft.watchdog.marketplaceTabId === null ||
          draft.watchdog.marketplaceTabId === senderTabId;
        if (shouldUpdatePrimary) {
          draft.watchdog.marketplaceTabId = senderTabId ?? draft.watchdog.marketplaceTabId;
          draft.watchdog.marketplaceTabUrl = message.payload.url;
        }
        draft.watchdog.contentScriptAlive = true;
        draft.watchdog.lastHeartbeatAt = Date.now();
      });
      if (updated.rules.enabled && sender.tab?.id && sender.tab.autoDiscardable !== false) {
        chrome.tabs.update(sender.tab.id, { autoDiscardable: false }).catch(() => undefined);
      }
      await updateExtensionBadge(updated);
      return { ok: true, data: { ack: true } };
    }

    case 'THREAD_CANDIDATE': {
      // Processamento assíncrono sem travar o canal de mensagem do Content Script
      void processThreadCandidate(
        message.payload.snapshot,
        sender.tab?.id,
        Boolean(message.payload.force)
      );
      return { ok: true, data: { queued: true } };
    }

    case 'STYLE_OBSERVE_SNAPSHOT': {
      const addedCount = await observeSnapshotForStyle(
        message.payload.snapshot,
        message.payload.source
      );
      return { ok: true, data: { observed: true, addedCount } };
    }

    case 'STYLE_SCAN_PROGRESS': {
      let finishedWithSummary: { scanned: number; captured: number } | null = null;
      await updateState((draft) => {
        const wasRunning = draft.styleLearning.scanStatus.running;
        draft.styleLearning.scanStatus = {
          ...draft.styleLearning.scanStatus,
          ...message.payload,
        };
        if (wasRunning && message.payload.running === false) {
          finishedWithSummary = {
            scanned: draft.styleLearning.scanStatus.scannedThreads,
            captured: draft.styleLearning.scanStatus.capturedSamples,
          };
          appendLog(draft, {
            level: message.payload.lastError ? 'warning' : 'success',
            type: 'system',
            summary: `Coleta de estilo no Inbox concluída (${finishedWithSummary.scanned} conversas · ${finishedWithSummary.captured} novas amostras)`,
            detail: message.payload.lastError ?? undefined,
          });
        }
      });

      if (finishedWithSummary) {
        void maybeTriggerAutoStyleStudy();
      }
      return { ok: true, data: { updated: true } };
    }

    case 'CONTENT_LOG': {
      await updateState((draft) => {
        appendLog(draft, message.payload);
      });
      return { ok: true, data: { logged: true } };
    }

    case 'OPENROUTER_START_OAUTH': {
      const auth = await connectOpenRouterWithPKCE();
      const updated = await updateState((draft) => {
        draft.provider.activeProvider = 'openrouter';
        draft.provider.openrouter.apiKey = auth.apiKey;
        draft.provider.openrouter.authMethod = 'oauth_pkce';
        draft.provider.openrouter.userId = auth.userId;
        draft.watchdog.lastError = null;
        appendLog(draft, {
          level: 'success',
          type: 'system',
          provider: 'openrouter',
          summary: 'OpenRouter conectado com sucesso via OAuth PKCE.',
        });
      });

      // Já busca a lista de modelos logo após conectar
      try {
        const models = await listProviderModels(updated.provider, 'openrouter');
        await updateState((draft) => {
          draft.provider.cachedModels.openrouter = {
            fetchedAt: Date.now(),
            models,
          };
        });
      } catch {
        // Não bloqueia o sucesso da autenticação se listagem falhar momentaneamente
      }

      return { ok: true, data: { connected: true, userId: auth.userId } };
    }

    case 'GEMINI_START_OAUTH': {
      const result = await connectGoogleGeminiOAuth(message.payload.clientId);
      const updated = await updateState((draft) => {
        draft.provider.activeProvider = 'gemini';
        draft.provider.gemini.authMethod = 'google_oauth';
        draft.provider.gemini.oauthClientId = message.payload.clientId.trim();
        if (message.payload.projectId !== undefined) {
          draft.provider.gemini.oauthProjectId = message.payload.projectId.trim();
        }
        draft.provider.gemini.oauthAccessToken = result.accessToken;
        draft.provider.gemini.oauthExpiresAt = result.expiresAt;
        draft.provider.gemini.oauthEmail = result.email;
        draft.watchdog.lastError = null;
        appendLog(draft, {
          level: 'success',
          type: 'system',
          provider: 'gemini',
          summary: 'Google Gemini conectado diretamente via conta Google (OAuth 2.0).',
        });
      });

      try {
        const models = await listProviderModels(updated.provider, 'gemini');
        await updateState((draft) => {
          draft.provider.cachedModels.gemini = {
            fetchedAt: Date.now(),
            models,
          };
        });
      } catch {
        // Segue conectado; usuário pode atualizar modelos na UI
      }

      return { ok: true, data: { connected: true, expiresAt: result.expiresAt } };
    }

    case 'REFRESH_MODELS': {
      const state = await loadState();
      const { provider, force } = message.payload;
      const cache = state.provider.cachedModels[provider];
      if (!force && cache.models.length > 0 && Date.now() - cache.fetchedAt < MODEL_CACHE_TTL_MS) {
        const data: ModelsResponseData = { models: cache.models, fromCache: true };
        return { ok: true, data };
      }

      const models = await listProviderModels(state.provider, provider);
      await updateState((draft) => {
        draft.provider.cachedModels[provider] = {
          fetchedAt: Date.now(),
          models,
        };
      });
      const data: ModelsResponseData = { models, fromCache: false };
      return { ok: true, data };
    }

    case 'TEST_AI_CONNECTION': {
      const state = await loadState();
      const result = await testProviderConnection(state.provider, message.payload.provider);
      await updateState((draft) => {
        appendLog(draft, {
          level: 'success',
          type: 'system',
          provider: message.payload.provider,
          model: result.model,
          latencyMs: result.latencyMs,
          summary: `Teste de conexão com IA bem-sucedido (${result.latencyMs}ms)`,
          detail: result.decision.replyText ?? 'OK',
        });
      });
      return { ok: true, data: result };
    }

    case 'STUDY_PRODUCT_WITH_AI': {
      const state = await loadState();
      const target = state.products.find((p) => p.id === message.payload.productId);
      if (!target) {
        return { ok: false, error: 'Produto não encontrado no catálogo.' };
      }

      const activeProvider = state.provider.activeProvider;
      const activeModel = getActiveModelName(state.provider);
      const started = performance.now();
      let study;
      try {
        study = await studyProductWithAI(state.provider, target, state.sellerProfile);
      } catch (err) {
        const latencyMs = Math.round(performance.now() - started);
        const errMsg = err instanceof Error ? err.message : 'Erro ao estudar produto com IA.';
        await updateState((draft) => {
          appendLog(draft, {
            level: 'error',
            type: 'error',
            listingTitle: target.title,
            provider: activeProvider,
            model: activeModel,
            latencyMs,
            summary: 'Falha ao estudar produto com IA',
            detail: errMsg,
          });
        });
        return { ok: false, error: errMsg };
      }
      const latencyMs = Math.round(performance.now() - started);

      let updatedProduct = target;
      await updateState((draft) => {
        const idx = draft.products.findIndex((p) => p.id === message.payload.productId);
        if (idx >= 0) {
          updatedProduct = applyStudyResultToProduct(draft.products[idx], study, activeModel);
          draft.products[idx] = updatedProduct;
        }
        appendLog(draft, {
          level: 'success',
          type: 'system',
          listingTitle: updatedProduct.title,
          provider: activeProvider,
          model: activeModel,
          tokensUsed: study.usage?.totalTokens,
          latencyMs,
          summary: `Produto estudado e organizado pela IA (${updatedProduct.faqs.length} FAQs)`,
          detail: study.summary,
        });
      });

      const data: StudyProductResponseData = {
        product: updatedProduct,
        summary: study.summary,
        latencyMs,
        model: activeModel,
        tokensUsed: study.usage?.totalTokens,
      };
      return { ok: true, data };
    }

    case 'STUDY_SELLER_STYLE': {
      const data = await runSellerStyleStudy('manual', Boolean(message.payload?.force));
      return { ok: true, data };
    }

    case 'START_INBOX_STYLE_SCAN': {
      const maxThreads = Math.max(1, Math.min(100, message.payload?.maxThreads ?? 100));
      const existingTab = await findMarketplaceTab();
      const tab = await openOrFocusMarketplaceTab();
      if (!tab.id) {
        return { ok: false, error: 'Não foi possível abrir a aba do Facebook Marketplace Inbox.' };
      }

      await updateState((draft) => {
        draft.styleLearning.scanStatus = {
          running: true,
          scannedThreads: 0,
          totalThreads: maxThreads,
          capturedSamples: 0,
          lastError: null,
        };
      });

      // Se a aba acabou de ser criada, aguarda o carregamento real via evento tabs.onUpdated
      if (!existingTab) {
        await waitForTabComplete(tab.id, 10_000);
        await new Promise((resolve) => setTimeout(resolve, 600));
      }

      const scanMsg: ExtensionMessage = {
        type: 'RUN_INBOX_STYLE_SCAN',
        payload: { maxThreads },
      };

      try {
        await sendTabMessageWithReinject(tab.id, scanMsg);
      } catch (err) {
        const errMsg =
          err instanceof Error
            ? err.message
            : 'Não foi possível conectar à aba do Facebook Marketplace.';
        await updateState((draft) => {
          draft.styleLearning.scanStatus.running = false;
          draft.styleLearning.scanStatus.lastError = errMsg;
        });
        return { ok: false, error: errMsg };
      }
      return { ok: true, data: { started: true } };
    }

    case 'STOP_INBOX_STYLE_SCAN': {
      const tab = await findMarketplaceTab();
      if (tab?.id) {
        chrome.tabs
          .sendMessage(tab.id, { type: 'CANCEL_INBOX_STYLE_SCAN' } satisfies ExtensionMessage)
          .catch(() => undefined);
      }
      await updateState((draft) => {
        draft.styleLearning.scanStatus.running = false;
      });
      return { ok: true, data: { stopped: true } };
    }

    case 'OPEN_LISTING_PICKER': {
      const res = await openFacebookListingPicker();
      return { ok: true, data: res };
    }

    case 'IMPORT_SELECTED_LISTINGS': {
      if (isListingSyncRunning()) {
        return { ok: false, error: 'Já existe uma importação de anúncios em andamento.' };
      }
      void importSelectedSellerListings(message.payload).catch(() => undefined);
      return { ok: true, data: { started: true } };
    }

    case 'STOP_LISTINGS_SYNC': {
      await stopSellerListingsSync();
      return { ok: true, data: { stopped: true } };
    }

    case 'RUN_PLAYGROUND': {
      const state = await loadState();
      const started = performance.now();
      const {
        productId,
        listingTitle,
        listingPriceText,
        buyerMessage,
        previousHistory,
        useStyleProfile,
      } = message.payload;

      let matchedProduct =
        productId !== null ? state.products.find((p) => p.id === productId) ?? null : null;
      if (productId === null && listingTitle.trim()) {
        matchedProduct = matchProduct(state.products, listingTitle).product;
      }

      const messages: ChatMessage[] = [
        ...(previousHistory ?? []),
        { role: 'buyer', text: buyerMessage },
      ];

      const shouldUseStyle = useStyleProfile ?? state.styleLearning.applyToReplies;
      let deliveryAssessment: FullDeliveryAssessment | null = null;
      if (state.deliveryGps?.enabled) {
        try {
          deliveryAssessment = await analyzeConversationDelivery(state.deliveryGps, messages);
        } catch {
          deliveryAssessment = null;
        }
      }

      const prompt = buildMarketplacePrompt({
        sellerProfile: state.sellerProfile,
        styleProfile: shouldUseStyle ? state.styleLearning.profile : null,
        splitMessagesMode: state.styleLearning.splitMessagesMode,
        deliveryGps: state.deliveryGps,
        deliveryAssessment,
        matchedProduct,
        listingTitle: listingTitle || matchedProduct?.title || 'Anúncio de teste',
        listingPriceText,
        buyerName: 'Comprador (Teste)',
        messages,
      });

      const decision = await generateAIReplyDecision(state.provider, prompt);
      const guard = evaluateDecisionGuard({
        decision,
        rules: {
          ...state.rules,
          // No Playground mostramos qual seria a decisão real em modo automático com triagem
          mode: 'auto_with_triage',
        },
        matchedProduct,
        lastBuyerMessage: buyerMessage,
        lastBuyerHasOnlyMedia: false,
        threadAutoReplyCount: 0,
        splitMessagesMode: state.styleLearning.splitMessagesMode,
        allowWhatsappInChat: state.sellerProfile.allowWhatsappInChat,
        deliveryAssessment,
        sellerOriginCep: state.deliveryGps?.origin.cep,
        messages,
        buyerName: 'Comprador (Teste)',
      });

      const data: PlaygroundResponseData = {
        matchedProductTitle: matchedProduct?.title ?? null,
        decision,
        guard,
        deliveryAssessment: deliveryAssessment?.summary ?? null,
        provider: state.provider.activeProvider,
        model: getActiveModelName(state.provider),
        latencyMs: Math.round(performance.now() - started),
      };
      return { ok: true, data };
    }

    case 'SEND_REVIEW_ITEM': {
      const res = await sendApprovedReviewItem(
        message.payload.reviewId,
        message.payload.editedText
      );
      if (!res.ok) return { ok: false, error: res.error || 'Falha ao enviar rascunho.' };
      return { ok: true, data: { sent: true } };
    }

    case 'DISMISS_REVIEW_ITEM': {
      const updated = await updateState((draft) => {
        const target = draft.reviewQueue.find((r) => r.id === message.payload.reviewId);
        if (target) {
          target.status = 'dismissed';
          appendLog(draft, {
            level: 'info',
            type: 'system',
            threadId: target.threadId,
            buyerName: target.buyerName,
            listingTitle: target.listingTitle,
            summary: 'Item descartado da Fila de Revisão.',
          });
        }
      });
      await updateExtensionBadge(updated);
      return { ok: true, data: { dismissed: true } };
    }

    case 'OPEN_OR_FOCUS_MARKETPLACE': {
      const tab = await openOrFocusMarketplaceTab(message.payload?.url);
      return { ok: true, data: { tabId: tab.id } };
    }

    case 'OPEN_SIDE_PANEL': {
      await openSidePanelOrFallback(message.payload?.windowId);
      return { ok: true, data: { opened: true } };
    }

    case 'RUN_DIAGNOSTICS_ACTIVE_TAB': {
      const tab = await findMarketplaceTab();
      if (!tab?.id) {
        return {
          ok: false,
          error: 'Nenhuma aba do Facebook Marketplace/Messenger encontrada. Abra o Inbox primeiro.',
        };
      }
      const resp = await sendTabMessageWithReinject<MessageResponse<{ result: SelectorDiagnosticsResult }>>(
        tab.id,
        { type: 'RUN_SELECTOR_DIAGNOSTICS' } satisfies ExtensionMessage
      );
      if (resp.ok) {
        const p = resp.data.result.snapshotPreview;
        const previewLines = (p?.recentMessages ?? [])
          .slice(-3)
          .map(
            (m) =>
              `[${m.role === 'buyer' ? 'COMPRADOR' : 'VOCÊ'}${m.roleReason ? ` · ${m.roleReason}` : ''}] ${m.text}`
          )
          .join('\n');
        const roleLabel =
          resp.data.result.marketplaceRole === 'seller'
            ? 'Vendedor'
            : resp.data.result.marketplaceRole === 'buyer'
              ? 'Comprador (bloqueado)'
              : 'Indefinido';
        await updateState((draft) => {
          appendLog(draft, {
            level: 'info',
            type: 'processing',
            buyerName: p?.buyerName,
            listingTitle: p?.listingTitle,
            summary: `Diagnóstico DOM executado: ${p?.messagesCount ?? 0} mensagens lidas (papel: ${roleLabel} · última: ${p?.lastMessageRole ?? 'unknown'})`,
            detail:
              previewLines ||
              `Marketplace: ${resp.data.result.isMarketplace ? 'Sim' : 'Não'} (${resp.data.result.marketplaceSignal}) · Papel: ${roleLabel} (${resp.data.result.marketplaceRoleSignal ?? 'n/a'})`,
          });
        });
      }
      return resp;
    }

    case 'FORCE_SCAN_ACTIVE_TAB': {
      const tabs = await findAllMarketplaceTabs();
      const targetTabs = tabs.filter((t) => t.id !== undefined);
      if (targetTabs.length === 0) {
        await updateState((draft) => {
          appendLog(draft, {
            level: 'warning',
            type: 'processing',
            summary: 'Varredura manual falhou: nenhuma aba do Facebook Marketplace aberta.',
          });
        });
        return {
          ok: false,
          error: 'Nenhuma aba do Facebook Marketplace aberta.',
        };
      }
      await updateState((draft) => {
        appendLog(draft, {
          level: 'info',
          type: 'processing',
          summary: `Disparando leitura imediata em ${targetTabs.length} ${targetTabs.length === 1 ? 'aba' : 'abas'} do Marketplace...`,
          detail: targetTabs[0].url ?? undefined,
        });
      });
      for (const tab of targetTabs) {
        if (!tab.id) continue;
        await sendTabMessageWithReinject(tab.id, {
          type: 'TRIGGER_SCAN',
          payload: { immediate: true },
        } satisfies ExtensionMessage).catch(() => undefined);
      }
      return { ok: true, data: { triggered: true } };
    }

    case 'CLEAR_LOGS': {
      await updateState((draft) => {
        draft.activityLogs = [];
      });
      return { ok: true, data: { cleared: true } };
    }

    case 'SET_THREAD_AI_ENABLED': {
      const trimmedId = message.payload.threadId?.trim();
      if (!trimmedId) {
        return { ok: false, error: 'Identificador de conversa inválido.' };
      }
      const nextEnabled = Boolean(message.payload.enabled);
      await updateState((draft) => {
        const ts = getOrCreateThreadState(draft, trimmedId);
        ts.aiDisabled = !nextEnabled;
        if (nextEnabled) {
          ts.humanPausedUntil = undefined;
          ts.autoReplyCount = 0;
        }
        if (message.payload.buyerName?.trim()) {
          ts.buyerName = message.payload.buyerName.trim().slice(0, 120);
        }
        if (message.payload.listingTitle?.trim()) {
          ts.listingTitle = message.payload.listingTitle.trim().slice(0, 180);
        }
        if (message.payload.threadUrl?.trim()) {
          ts.threadUrl = sanitizeFacebookMarketplaceUrl(
            message.payload.threadUrl,
            ts.threadUrl ?? 'https://www.facebook.com/marketplace/inbox'
          );
        }
        ts.lastUpdatedAt = Date.now();
        appendLog(draft, {
          level: 'info',
          type: 'system',
          threadId: trimmedId,
          buyerName: ts.buyerName,
          listingTitle: ts.listingTitle,
          summary: nextEnabled
            ? 'Respostas de IA LIGADAS para esta conversa.'
            : 'Respostas de IA DESLIGADAS para esta conversa.',
        });
      });
      return { ok: true, data: { threadId: trimmedId, aiDisabled: !nextEnabled } };
    }

    case 'SEND_COACH_CHAT_MESSAGE': {
      const text = message.payload.text.trim();
      if (!text) {
        return { ok: false, error: 'Digite uma mensagem para conversar com a IA.' };
      }

      const state = await loadState();
      if (!isProviderConfigured(state.provider)) {
        return {
          ok: false,
          error: 'Nenhum provedor de IA conectado. Configure OpenRouter ou Google Gemini primeiro.',
        };
      }

      const activeProvider = state.provider.activeProvider;
      const activeModel = getActiveModelName(state.provider);
      const started = performance.now();

      let turnResult;
      try {
        turnResult = await runCoachChatTurn(state, text);
      } catch (err) {
        const errMsg = err instanceof Error ? err.message : 'Falha ao conversar com a IA.';
        await updateState((draft) => {
          appendLog(draft, {
            level: 'error',
            type: 'error',
            provider: activeProvider,
            model: activeModel,
            latencyMs: Math.round(performance.now() - started),
            summary: 'Falha no Chat de Autoajuste com IA',
            detail: errMsg,
          });
        });
        return { ok: false, error: errMsg };
      }

      const latencyMs = Math.round(performance.now() - started);
      let createdAssistant!: CoachChatMessage;
      let appliedCount = 0;
      const originChangedOp = turnResult.operations.some((op) => op.op === 'delivery_set_origin');

      // Se o Chat IA atualizou o ponto base de entrega, tenta geocodificar automaticamente
      let geocodedOriginNote: string | null = null;
      let geocodedOrigin: ReturnType<typeof buildOriginFromGeocode> | null = null;
      if (originChangedOp) {
        const originOp = [...turnResult.operations]
          .reverse()
          .find((op) => op.op === 'delivery_set_origin');
        const originQuery =
          originOp?.originSpec?.cep ||
          originOp?.originSpec?.queryText ||
          [originOp?.originSpec?.publicLabel, originOp?.originSpec?.city, originOp?.originSpec?.state]
            .filter(Boolean)
            .join(', ');
        if (originQuery?.trim()) {
          const hasPerm = await hasGeoHostPermission();
          if (hasPerm) {
            try {
              const place = await geocodeLocation(originQuery.trim());
              if (place) {
                geocodedOrigin = buildOriginFromGeocode(originQuery.trim(), place);
              }
            } catch {
              geocodedOrigin = null;
            }
          } else {
            geocodedOriginNote =
              'Para posicionar seu ponto no mapa e calcular distâncias, abra a aba Entrega & GPS e clique em "Liberar acesso ao mapa/GPS".';
          }
        }
      }

      const updated = await updateState((draft) => {
        const now = Date.now();
        const userMsg: CoachChatMessage = {
          id: crypto.randomUUID(),
          role: 'user',
          content: text,
          createdAt: now,
        };

        const outcome = applyCoachOperations(draft, turnResult.operations);
        if (geocodedOrigin) {
          draft.deliveryGps.origin = {
            ...geocodedOrigin,
            publicLabel: draft.deliveryGps.origin.publicLabel || geocodedOrigin.publicLabel,
          };
        }
        appliedCount = outcome.appliedChanges.length;
        const skippedNotes = [
          ...outcome.skippedNotes,
          ...(geocodedOriginNote ? [geocodedOriginNote] : []),
        ];

        createdAssistant = {
          id: crypto.randomUUID(),
          role: 'assistant',
          content: turnResult.reply,
          createdAt: now + 1,
          appliedChanges: outcome.appliedChanges.length > 0 ? outcome.appliedChanges : undefined,
          skippedNotes: skippedNotes.length > 0 ? skippedNotes : undefined,
          undoSnapshot: outcome.undoSnapshot,
          provider: activeProvider,
          model: activeModel,
          latencyMs,
          tokensUsed: turnResult.usage?.totalTokens,
        };

        draft.coachChat.messages.push(userMsg, createdAssistant);

        if (appliedCount > 0) {
          appendLog(draft, {
            level: 'success',
            type: 'system',
            provider: activeProvider,
            model: activeModel,
            tokensUsed: turnResult.usage?.totalTokens,
            latencyMs,
            summary: `IA se autoajustou via Chat (${appliedCount} ${appliedCount === 1 ? 'alteração' : 'alterações'})`,
            detail: outcome.appliedChanges.map((c) => `${c.label}: ${c.summary}`).join(' | '),
          });
        }
      });

      await updateExtensionBadge(updated);
      const data: CoachChatResponseData = {
        assistantMessage: createdAssistant,
        appliedCount,
      };
      return { ok: true, data };
    }

    case 'UNDO_COACH_CHANGES': {
      let undone = false;
      const updated = await updateState((draft) => {
        const target = draft.coachChat.messages.find((m) => m.id === message.payload.messageId);
        if (!target || target.undone || !target.undoSnapshot) return;

        const reverted = revertCoachUndoSnapshot(draft, target.undoSnapshot);
        if (reverted) {
          target.undone = true;
          target.undoneAt = Date.now();
          undone = true;
          appendLog(draft, {
            level: 'info',
            type: 'system',
            summary: 'Alterações feitas pela IA via Chat foram desfeitas.',
            detail: target.appliedChanges?.map((c) => c.label).join(', '),
          });
        }
      });

      if (!undone) {
        return { ok: false, error: 'Não há alterações reversíveis disponíveis para esta mensagem.' };
      }

      await updateExtensionBadge(updated);
      return { ok: true, data: { undone: true } };
    }

    case 'CLEAR_COACH_CHAT': {
      await updateState((draft) => {
        draft.coachChat.messages = [];
      });
      return { ok: true, data: { cleared: true } };
    }

    case 'TEST_DISCORD_WEBHOOK': {
      const state = await loadState();
      const webhookUrl = (message.payload?.webhookUrl ?? state.discordWebhook.webhookUrl).trim();
      const mentionUserId = (
        message.payload?.mentionUserId ?? state.discordWebhook.mentionUserId
      ).trim();

      const originPattern = getDiscordWebhookOriginPattern(webhookUrl);
      if (originPattern && chrome.permissions?.contains) {
        const hasPerm = await chrome.permissions
          .contains({ origins: [originPattern] })
          .catch(() => true);
        if (!hasPerm) {
          return {
            ok: false,
            error:
              'Permissão de acesso ao domínio do Discord não concedida. Clique novamente em "Testar Webhook" para autorizar no navegador.',
          };
        }
      }

      try {
        const payload = buildDiscordTestPayload(mentionUserId);
        await sendDiscordWebhook(webhookUrl, payload);
        await updateState((draft) => {
          appendLog(draft, {
            level: 'success',
            type: 'system',
            summary: 'Teste de notificação no Discord enviado com sucesso.',
          });
        });
        return { ok: true, data: { sent: true } };
      } catch (err) {
        const errMsg = err instanceof Error ? err.message : 'Falha ao testar Webhook do Discord.';
        await updateState((draft) => {
          appendLog(draft, {
            level: 'error',
            type: 'error',
            summary: 'Falha no teste de Webhook do Discord',
            detail: errMsg,
          });
        });
        return { ok: false, error: errMsg };
      }
    }

    case 'GEOCODE_SELLER_ORIGIN': {
      const query = message.payload.query.trim();
      if (!query) {
        return { ok: false, error: 'Informe um CEP, bairro ou cidade para localizar.' };
      }
      const hasPerm = await hasGeoHostPermission();
      if (!hasPerm) {
        return {
          ok: false,
          error:
            'Permissão opcional de mapa/GPS não concedida. Autorize o acesso aos serviços de mapa para localizar o ponto base.',
        };
      }
      const place = await geocodeLocation(query);
      if (!place) {
        return {
          ok: false,
          error:
            'Não encontramos esse local no mapa. Tente incluir cidade e UF (ex.: "Pinheiros, São Paulo - SP") ou informar um CEP.',
        };
      }
      const data: GeocodeOriginResponseData = {
        origin: buildOriginFromGeocode(query, place),
      };
      return { ok: true, data };
    }

    case 'TEST_DELIVERY_GPS': {
      const query = message.payload.query.trim();
      if (!query) {
        return { ok: false, error: 'Digite um bairro, cidade ou CEP para simular.' };
      }
      const hasPerm = await hasGeoHostPermission();
      if (!hasPerm) {
        return {
          ok: false,
          error:
            'Permissão opcional de mapa/GPS não concedida. Clique em "Liberar acesso ao mapa/GPS" primeiro.',
        };
      }
      const state = await loadState();
      const effectiveConfig = message.payload.configOverride ?? state.deliveryGps;
      const result = await testDeliveryLocationQuery(effectiveConfig, query);
      const data: TestDeliveryGpsResponseData = {
        assessment: result.summary,
        promptBlock: result.promptBlock,
        recommendedAction: result.recommendedAction,
        guardCode: result.guardCode,
      };
      return { ok: true, data };
    }

    case 'CLEAR_GEO_CACHE': {
      await clearGeoCache();
      return { ok: true, data: { cleared: true } };
    }

    default:
      return { ok: false, error: 'Tipo de mensagem desconhecido.' };
  }
}

chrome.runtime.onMessage.addListener(
  (message: ExtensionMessage, sender, sendResponse: (response: MessageResponse) => void) => {
    const validation = validateMessageSender(message, sender, chrome.runtime?.id);
    if (!validation.allowed) {
      sendResponse({
        ok: false,
        error: validation.reason ?? 'Remetente não autorizado.',
      });
      return false;
    }

    handleMessage(message, sender)
      .then((res) => sendResponse(res))
      .catch((err) => {
        sendResponse({
          ok: false,
          error: err instanceof Error ? err.message : 'Erro interno no Service Worker.',
        });
      });
    return true;
  }
);

// Garante que o alarme, o badge e flags de estado estejam consistentes ao acordar o Service Worker
void recoverStaleFlagsOnServiceWorkerWake();
ensureWatchdogAlarm().catch(() => undefined);
updateExtensionBadge().catch(() => undefined);
