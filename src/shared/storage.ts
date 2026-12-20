import { isValidDiscordWebhookUrl } from '../core/notifications/discordWebhook';
import {
  createDefaultState,
  DEFAULT_COACH_CHAT_STATE,
  DEFAULT_LISTING_SYNC_STATUS,
  DEFAULT_STYLE_LEARNING_STATE,
  DEFAULT_STYLE_SCAN_STATUS,
  getTodayKey,
  SCHEMA_VERSION,
} from './defaults';
import type {
  ActivityLogEntry,
  CoachChatMessage,
  CoachChatState,
  ExtensionStorageState,
  ListingSyncStatus,
  ProductItem,
  ReviewQueueItem,
  SellerStyleProfile,
  StyleLearningState,
  ThreadState,
  UiTheme,
} from './types';

const STORAGE_KEY = 'fb_marketplace_autoreply_state_v1';
const STORAGE_LOCK_NAME = 'fb_marketplace_autoreply_storage_lock_v1';
const MAX_LOGS = 500;
const MAX_PROCESSED_HASHES = 1000;
const MAX_EXTENSION_SENT_HASHES = 1000;
const MAX_MESSAGE_ORIGINS = 1000;
const MAX_STYLE_SAMPLES = 100;
const MAX_REVIEW_ITEMS = 200;
const MAX_COACH_MESSAGES = 60;
const MAX_COACH_UNDO_SNAPSHOTS = 20;
const MAX_THREAD_STATES = 500;

let writeChain: Promise<void> = Promise.resolve();

function mergeStyleProfile(
  raw: Partial<SellerStyleProfile> | null | undefined
): SellerStyleProfile | null {
  if (!raw || typeof raw !== 'object') return null;
  return {
    summary: typeof raw.summary === 'string' ? raw.summary : '',
    greetings: Array.isArray(raw.greetings) ? raw.greetings : [],
    closings: Array.isArray(raw.closings) ? raw.closings : [],
    vocabularyAndSlang: Array.isArray(raw.vocabularyAndSlang) ? raw.vocabularyAndSlang : [],
    avoidPhrases: Array.isArray(raw.avoidPhrases) ? raw.avoidPhrases : [],
    writingMechanics: {
      avgLength: raw.writingMechanics?.avgLength ?? 'short',
      capitalization: raw.writingMechanics?.capitalization ?? 'standard',
      punctuationStyle: raw.writingMechanics?.punctuationStyle ?? '',
      emojiUsage: raw.writingMechanics?.emojiUsage ?? 'none',
      favoriteEmojis: Array.isArray(raw.writingMechanics?.favoriteEmojis)
        ? raw.writingMechanics.favoriteEmojis
        : [],
      usesShortBursts: Boolean(raw.writingMechanics?.usesShortBursts),
    },
    situationalPatterns: {
      availability: raw.situationalPatterns?.availability ?? '',
      negotiation: raw.situationalPatterns?.negotiation ?? '',
      pickupAndLocation: raw.situationalPatterns?.pickupAndLocation ?? '',
      delivery: raw.situationalPatterns?.delivery ?? '',
      scheduling: raw.situationalPatterns?.scheduling ?? '',
    },
    styleGuidelines: Array.isArray(raw.styleGuidelines) ? raw.styleGuidelines : [],
    fewShotExamples: Array.isArray(raw.fewShotExamples) ? raw.fewShotExamples : [],
    customNotes: typeof raw.customNotes === 'string' ? raw.customNotes : '',
    lastStudiedAt: raw.lastStudiedAt,
    lastUpdatedAt: raw.lastUpdatedAt,
    lastStudiedModel: raw.lastStudiedModel,
    analyzedSampleCount:
      typeof raw.analyzedSampleCount === 'number' && Number.isFinite(raw.analyzedSampleCount)
        ? raw.analyzedSampleCount
        : 0,
  };
}

function mergeStyleLearning(
  raw: Partial<StyleLearningState> | undefined
): StyleLearningState {
  const defaults = structuredClone(DEFAULT_STYLE_LEARNING_STATE);
  if (!raw || typeof raw !== 'object') return defaults;
  return {
    ...defaults,
    ...raw,
    samples: Array.isArray(raw.samples) ? raw.samples : [],
    profile: mergeStyleProfile(raw.profile),
    scanStatus: {
      ...DEFAULT_STYLE_SCAN_STATUS,
      ...(raw.scanStatus ?? {}),
    },
  };
}

function mergeCoachChat(raw: Partial<CoachChatState> | undefined): CoachChatState {
  const defaults = structuredClone(DEFAULT_COACH_CHAT_STATE);
  if (!raw || typeof raw !== 'object' || !Array.isArray(raw.messages)) return defaults;
  const messages = raw.messages.filter(
    (m): m is CoachChatMessage =>
      Boolean(
        m &&
          typeof m === 'object' &&
          typeof m.id === 'string' &&
          (m.role === 'user' || m.role === 'assistant') &&
          typeof m.content === 'string'
      )
  );
  return { messages };
}

function mergeListingSync(raw: Partial<ListingSyncStatus> | undefined): ListingSyncStatus {
  const defaults = structuredClone(DEFAULT_LISTING_SYNC_STATUS);
  if (!raw || typeof raw !== 'object') return defaults;
  return {
    ...defaults,
    ...raw,
  };
}

function normalizeUiTheme(raw: unknown): UiTheme {
  if (raw === 'system' || raw === 'dark' || raw === 'light') return raw;
  return 'light';
}

function sanitizeListingUrlOrId(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  const trimmed = raw.trim();
  if (!trimmed) return '';
  if (/^\d{6,30}$/.test(trimmed)) return trimmed;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === 'https:' && parsed.hostname === 'www.facebook.com') {
      return parsed.toString();
    }
  } catch {
    // URL inválida descartada
  }
  return '';
}

function sanitizeImportedProducts(rawProducts: unknown[]): ProductItem[] {
  return rawProducts
    .filter((p): p is ProductItem => Boolean(p && typeof p === 'object' && typeof (p as ProductItem).title === 'string'))
    .map((p) => ({
      ...p,
      id: typeof p.id === 'string' && p.id.trim() ? p.id : crypto.randomUUID(),
      title: p.title.trim().slice(0, 220),
      listingUrlOrId: sanitizeListingUrlOrId(p.listingUrlOrId),
      matchKeywords: Array.isArray(p.matchKeywords)
        ? p.matchKeywords.filter((k): k is string => typeof k === 'string').slice(0, 30)
        : [],
      faqs: Array.isArray(p.faqs)
        ? p.faqs.filter(
            (f) => f && typeof f === 'object' && typeof f.question === 'string' && typeof f.answer === 'string'
          )
        : [],
    }));
}

function mergeWithDefaults(raw: Partial<ExtensionStorageState> | undefined): ExtensionStorageState {
  const defaults = createDefaultState();
  if (!raw || typeof raw !== 'object') return defaults;

  const today = getTodayKey();
  const watchdog = {
    ...defaults.watchdog,
    ...(raw.watchdog ?? {}),
  };
  if (watchdog.sentTodayDate !== today) {
    watchdog.sentTodayDate = today;
    watchdog.sentTodayCount = 0;
  }

  return {
    schemaVersion: SCHEMA_VERSION,
    uiTheme: normalizeUiTheme(raw.uiTheme),
    provider: {
      ...defaults.provider,
      ...(raw.provider ?? {}),
      openrouter: {
        ...defaults.provider.openrouter,
        ...(raw.provider?.openrouter ?? {}),
      },
      gemini: {
        ...defaults.provider.gemini,
        ...(raw.provider?.gemini ?? {}),
      },
      cachedModels: {
        openrouter: raw.provider?.cachedModels?.openrouter ?? defaults.provider.cachedModels.openrouter,
        gemini: raw.provider?.cachedModels?.gemini ?? defaults.provider.cachedModels.gemini,
      },
    },
    sellerProfile: {
      ...defaults.sellerProfile,
      ...(raw.sellerProfile ?? {}),
    },
    styleLearning: mergeStyleLearning(raw.styleLearning),
    coachChat: mergeCoachChat(raw.coachChat),
    listingSync: mergeListingSync(raw.listingSync),
    products: Array.isArray(raw.products) ? raw.products : [],
    rules: {
      ...defaults.rules,
      ...(raw.rules ?? {}),
    },
    discordWebhook: {
      ...defaults.discordWebhook,
      ...(raw.discordWebhook ?? {}),
    },
    selectorOverrides: {
      ...(raw.selectorOverrides ?? {}),
    },
    reviewQueue: Array.isArray(raw.reviewQueue) ? raw.reviewQueue : [],
    activityLogs: Array.isArray(raw.activityLogs) ? raw.activityLogs : [],
    threadStates: raw.threadStates && typeof raw.threadStates === 'object' ? raw.threadStates : {},
    processedHashes:
      raw.processedHashes && typeof raw.processedHashes === 'object' ? raw.processedHashes : {},
    extensionSentHashes:
      raw.extensionSentHashes && typeof raw.extensionSentHashes === 'object'
        ? raw.extensionSentHashes
        : {},
    messageOrigins: Array.isArray(raw.messageOrigins) ? raw.messageOrigins : [],
    watchdog,
  };
}

export async function loadState(): Promise<ExtensionStorageState> {
  const result = await chrome.storage.local.get(STORAGE_KEY);
  return mergeWithDefaults(result[STORAGE_KEY] as Partial<ExtensionStorageState> | undefined);
}

async function runWithStorageLock<T>(task: () => Promise<T>): Promise<T> {
  const locksApi = typeof navigator !== 'undefined' ? navigator.locks : undefined;
  if (locksApi && typeof locksApi.request === 'function') {
    return locksApi.request(STORAGE_LOCK_NAME, { mode: 'exclusive' }, () => task());
  }
  let result!: T;
  const op = writeChain.then(async () => {
    result = await task();
  });
  writeChain = op.catch(() => undefined);
  await op;
  return result;
}

export function updateState(
  updater: (draft: ExtensionStorageState) => ExtensionStorageState | void
): Promise<ExtensionStorageState> {
  return runWithStorageLock(async () => {
    const current = await loadState();
    const res = updater(current);
    const updatedState = trimState(res ?? current);
    await chrome.storage.local.set({ [STORAGE_KEY]: updatedState });
    return updatedState;
  });
}

export function subscribeState(callback: (state: ExtensionStorageState) => void): () => void {
  const listener = (changes: Record<string, chrome.storage.StorageChange>, areaName: string) => {
    if (areaName !== 'local' || !changes[STORAGE_KEY]) return;
    callback(
      mergeWithDefaults(changes[STORAGE_KEY].newValue as Partial<ExtensionStorageState> | undefined)
    );
  };
  chrome.storage.onChanged.addListener(listener);
  return () => chrome.storage.onChanged.removeListener(listener);
}

export function appendLog(
  state: ExtensionStorageState,
  entry: Omit<ActivityLogEntry, 'id' | 'timestamp'>
): ActivityLogEntry {
  const now = Date.now();
  const latest = state.activityLogs[0];

  // Evita poluir com o mesmo evento de rotina repetido consecutivamente em < 15s
  if (
    entry.type === 'processing' &&
    latest &&
    latest.type === 'processing' &&
    latest.summary === entry.summary &&
    latest.detail === entry.detail &&
    latest.threadId === entry.threadId &&
    now - latest.timestamp < 15_000
  ) {
    latest.timestamp = now;
    return latest;
  }

  const full: ActivityLogEntry = {
    ...entry,
    id: crypto.randomUUID(),
    timestamp: now,
  };
  state.activityLogs = [full, ...state.activityLogs].slice(0, MAX_LOGS);
  return full;
}

export function upsertReviewItem(
  state: ExtensionStorageState,
  item: Omit<ReviewQueueItem, 'id' | 'createdAt' | 'status'>
): ReviewQueueItem {
  // Atualiza o card pendente existente da mesma conversa em vez de empilhar duplicados
  const existingIdx = state.reviewQueue.findIndex(
    (r) => r.status === 'pending' && r.threadId === item.threadId
  );
  if (existingIdx >= 0) {
    const updated: ReviewQueueItem = {
      ...state.reviewQueue[existingIdx],
      ...item,
      createdAt: Date.now(),
    };
    state.reviewQueue[existingIdx] = updated;
    return updated;
  }
  const created: ReviewQueueItem = {
    ...item,
    id: crypto.randomUUID(),
    createdAt: Date.now(),
    status: 'pending',
  };
  state.reviewQueue = [created, ...state.reviewQueue].slice(0, MAX_REVIEW_ITEMS);
  return created;
}

export function getOrCreateThreadState(
  state: ExtensionStorageState,
  threadId: string
): ThreadState {
  if (!state.threadStates[threadId]) {
    state.threadStates[threadId] = {
      threadId,
      autoReplyCount: 0,
      lastUpdatedAt: Date.now(),
    };
  }
  return state.threadStates[threadId];
}

export function trimState(state: ExtensionStorageState): ExtensionStorageState {
  if (state.activityLogs.length > MAX_LOGS) {
    state.activityLogs = state.activityLogs.slice(0, MAX_LOGS);
  }
  if (state.reviewQueue.length > MAX_REVIEW_ITEMS) {
    const pending = state.reviewQueue.filter((i) => i.status === 'pending');
    const resolved = state.reviewQueue
      .filter((i) => i.status !== 'pending')
      .slice(0, Math.max(0, MAX_REVIEW_ITEMS - pending.length));
    state.reviewQueue = [...pending, ...resolved];
  }
  const hashEntries = Object.entries(state.processedHashes);
  if (hashEntries.length > MAX_PROCESSED_HASHES) {
    hashEntries.sort((a, b) => b[1] - a[1]);
    state.processedHashes = Object.fromEntries(hashEntries.slice(0, MAX_PROCESSED_HASHES));
  }
  const sentHashEntries = Object.entries(state.extensionSentHashes);
  if (sentHashEntries.length > MAX_EXTENSION_SENT_HASHES) {
    sentHashEntries.sort((a, b) => b[1] - a[1]);
    state.extensionSentHashes = Object.fromEntries(
      sentHashEntries.slice(0, MAX_EXTENSION_SENT_HASHES)
    );
  }
  if (state.messageOrigins.length > MAX_MESSAGE_ORIGINS) {
    state.messageOrigins = state.messageOrigins.slice(0, MAX_MESSAGE_ORIGINS);
  }
  if (state.styleLearning.samples.length > MAX_STYLE_SAMPLES) {
    state.styleLearning.samples = state.styleLearning.samples.slice(0, MAX_STYLE_SAMPLES);
  }
  if (state.coachChat.messages.length > MAX_COACH_MESSAGES) {
    state.coachChat.messages = state.coachChat.messages.slice(-MAX_COACH_MESSAGES);
  }
  // Preserva undoSnapshot apenas nas 20 mensagens mais recentes com alterações para manter storage enxuto
  let undoCount = 0;
  for (let i = state.coachChat.messages.length - 1; i >= 0; i--) {
    const msg = state.coachChat.messages[i];
    if (msg.undoSnapshot) {
      undoCount += 1;
      if (undoCount > MAX_COACH_UNDO_SNAPSHOTS) {
        msg.undoSnapshot = null;
      }
    }
  }
  const threadEntries = Object.entries(state.threadStates);
  if (threadEntries.length > MAX_THREAD_STATES) {
    const now = Date.now();
    const protectedEntries = threadEntries.filter(
      ([, ts]) => Boolean(ts.aiDisabled) || (ts.humanPausedUntil !== undefined && ts.humanPausedUntil > now)
    );
    const activeEntries = threadEntries
      .filter(
        ([, ts]) => !ts.aiDisabled && !(ts.humanPausedUntil !== undefined && ts.humanPausedUntil > now)
      )
      .sort((a, b) => (b[1].lastUpdatedAt ?? 0) - (a[1].lastUpdatedAt ?? 0));
    const keepActive = Math.max(0, MAX_THREAD_STATES - protectedEntries.length);
    state.threadStates = Object.fromEntries([
      ...protectedEntries,
      ...activeEntries.slice(0, keepActive),
    ]);
  }
  return state;
}

export function exportBackupJson(state: ExtensionStorageState, includeSecrets: boolean): string {
  const payload = {
    exportedAt: new Date().toISOString(),
    schemaVersion: SCHEMA_VERSION,
    uiTheme: state.uiTheme,
    sellerProfile: state.sellerProfile,
    styleLearning: {
      ...state.styleLearning,
      scanStatus: structuredClone(DEFAULT_STYLE_SCAN_STATUS),
    },
    messageOrigins: state.messageOrigins,
    products: state.products,
    rules: state.rules,
    discordWebhook: includeSecrets
      ? state.discordWebhook
      : {
          ...state.discordWebhook,
          webhookUrl: '',
        },
    selectorOverrides: state.selectorOverrides,
    provider: includeSecrets
      ? state.provider
      : {
          activeProvider: state.provider.activeProvider,
          openrouter: {
            selectedModel: state.provider.openrouter.selectedModel,
          },
          gemini: {
            oauthClientId: state.provider.gemini.oauthClientId,
            oauthProjectId: state.provider.gemini.oauthProjectId,
            selectedModel: state.provider.gemini.selectedModel,
          },
        },
  };
  return JSON.stringify(payload, null, 2);
}

export function parseBackupJson(
  jsonText: string,
  currentState: ExtensionStorageState
): ExtensionStorageState {
  const parsed = JSON.parse(jsonText) as Record<string, unknown>;
  if (!parsed || typeof parsed !== 'object') {
    throw new Error('Arquivo JSON inválido.');
  }
  const next = structuredClone(currentState);
  if (parsed.uiTheme !== undefined) {
    next.uiTheme = normalizeUiTheme(parsed.uiTheme);
  }
  if (parsed.sellerProfile && typeof parsed.sellerProfile === 'object') {
    next.sellerProfile = {
      ...next.sellerProfile,
      ...(parsed.sellerProfile as Partial<ExtensionStorageState['sellerProfile']>),
    };
  }
  if (parsed.styleLearning && typeof parsed.styleLearning === 'object') {
    next.styleLearning = mergeStyleLearning({
      ...(parsed.styleLearning as Partial<StyleLearningState>),
      scanStatus: structuredClone(DEFAULT_STYLE_SCAN_STATUS),
    });
  }
  if (Array.isArray(parsed.messageOrigins)) {
    next.messageOrigins = parsed.messageOrigins as ExtensionStorageState['messageOrigins'];
  }
  if (Array.isArray(parsed.products)) {
    next.products = sanitizeImportedProducts(parsed.products);
  }
  next.listingSync = structuredClone(DEFAULT_LISTING_SYNC_STATUS);
  if (parsed.rules && typeof parsed.rules === 'object') {
    const importedRules = parsed.rules as Partial<ExtensionStorageState['rules']>;
    next.rules = {
      ...next.rules,
      ...importedRules,
      confidenceThreshold:
        typeof importedRules.confidenceThreshold === 'number' &&
        Number.isFinite(importedRules.confidenceThreshold)
          ? Math.max(0.5, Math.min(0.99, importedRules.confidenceThreshold))
          : next.rules.confidenceThreshold,
      debounceSeconds:
        typeof importedRules.debounceSeconds === 'number' && Number.isFinite(importedRules.debounceSeconds)
          ? Math.max(1, Math.min(90, importedRules.debounceSeconds))
          : next.rules.debounceSeconds,
      globalCooldownSeconds:
        typeof importedRules.globalCooldownSeconds === 'number' &&
        Number.isFinite(importedRules.globalCooldownSeconds)
          ? Math.max(2, Math.min(300, importedRules.globalCooldownSeconds))
          : next.rules.globalCooldownSeconds,
    };
  }
  if (parsed.discordWebhook && typeof parsed.discordWebhook === 'object') {
    const dw = parsed.discordWebhook as Partial<ExtensionStorageState['discordWebhook']>;
    const candidateUrl = typeof dw.webhookUrl === 'string' ? dw.webhookUrl.trim() : '';
    const safeWebhookUrl =
      candidateUrl && isValidDiscordWebhookUrl(candidateUrl)
        ? candidateUrl
        : next.discordWebhook.webhookUrl;
    next.discordWebhook = {
      ...next.discordWebhook,
      ...dw,
      webhookUrl: safeWebhookUrl,
    };
  }
  if (parsed.selectorOverrides && typeof parsed.selectorOverrides === 'object') {
    next.selectorOverrides = {
      ...(parsed.selectorOverrides as ExtensionStorageState['selectorOverrides']),
    };
  }
  if (parsed.provider && typeof parsed.provider === 'object') {
    const prov = parsed.provider as Partial<ExtensionStorageState['provider']>;
    if (prov.activeProvider === 'openrouter' || prov.activeProvider === 'gemini') {
      next.provider.activeProvider = prov.activeProvider;
    }
    if (prov.openrouter) {
      next.provider.openrouter = {
        ...next.provider.openrouter,
        ...prov.openrouter,
      };
    }
    if (prov.gemini) {
      next.provider.gemini = {
        ...next.provider.gemini,
        ...prov.gemini,
      };
    }
  }
  return mergeWithDefaults(next);
}
