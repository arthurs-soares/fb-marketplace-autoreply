import type {
  AutomationRules,
  CoachChatState,
  DeliveryGpsConfig,
  DeliveryZoneTier,
  DiscordWebhookConfig,
  ExtensionStorageState,
  ListingSyncStatus,
  ProviderConfig,
  SellerProfile,
  SellerStyleProfile,
  StyleLearningState,
  StyleScanStatus,
  WatchdogStatus,
} from './types';

export const SCHEMA_VERSION = 1;

export function getTodayKey(now = Date.now()): string {
  const d = new Date(now);
  const yyyy = d.getFullYear();
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const dd = String(d.getDate()).padStart(2, '0');
  return `${yyyy}-${mm}-${dd}`;
}

export const DEFAULT_PROVIDER_CONFIG: ProviderConfig = {
  activeProvider: 'openrouter',
  openrouter: {
    apiKey: '',
    authMethod: 'none',
    selectedModel: 'google/gemini-2.5-flash',
  },
  gemini: {
    authMethod: 'none',
    apiKey: '',
    oauthClientId: '',
    oauthProjectId: '',
    oauthAccessToken: '',
    oauthExpiresAt: 0,
    selectedModel: 'gemini-2.5-flash',
  },
  cachedModels: {
    openrouter: { fetchedAt: 0, models: [] },
    gemini: { fetchedAt: 0, models: [] },
  },
};

export const DEFAULT_SELLER_PROFILE: SellerProfile = {
  sellerName: '',
  cityAndNeighborhood: '',
  pickupRules:
    'Retirada a combinar no bairro informado. Nunca passe endereço completo nem número de casa/apartamento automaticamente.',
  deliveryRules:
    'Informe se entrega via Uber Flash/motoboy por conta do comprador ou ponto de encontro próximo.',
  paymentMethods: 'Pix ou dinheiro na retirada.',
  availabilityHours: 'Todos os dias em horário comercial (a combinar).',
  whatsappNumber: '',
  allowWhatsappInChat: false,
  toneOfVoice: 'friendly',
  allowEmojis: false,
  generalRules:
    'Seja objetivo, educado e natural como um vendedor brasileiro no Facebook Marketplace. Não invente informações que não estejam no contexto. Se tiver dúvida, prefira encaminhar para revisão humana.',
};

export const DEFAULT_AUTOMATION_RULES: AutomationRules = {
  enabled: false,
  mode: 'draft_only',
  confidenceThreshold: 0.78,
  debounceSeconds: 4,
  minTypingDelayMs: 600,
  maxTypingDelayMs: 1400,
  globalCooldownSeconds: 5,
  maxAutoRepliesPerThread: 6,
  pauseOnHumanTakeover: true,
  humanTakeoverHours: 24,
  escalateOnMediaOnly: true,
  escalateOnExternalLinks: true,
  escalateOnTradeOffers: true,
  activeHoursEnabled: false,
  activeHoursStart: '08:00',
  activeHoursEnd: '22:00',
  autoScanUnreadThreads: true,
  maxHistoryMessages: 12,
};

export const DEFAULT_DISCORD_WEBHOOK_CONFIG: DiscordWebhookConfig = {
  enabled: false,
  webhookUrl: '',
  mentionUserId: '',
  notifyInDraftMode: true,
  notifyOnCriticalErrors: true,
};

export interface DeliveryGpsPreset {
  id: string;
  label: string;
  description: string;
  tiers: DeliveryZoneTier[];
}

export const DEFAULT_DELIVERY_GPS_CONFIG: DeliveryGpsConfig = {
  enabled: false,
  origin: {
    publicLabel: '',
    queryText: '',
    city: '',
    state: '',
    countryCode: 'BR',
    coords: null,
  },
  distanceMode: 'driving_with_fallback',
  urbanDetourFactor: 1.32,
  askLocationWhenMissing: true,
  onUnresolvedLocation: 'ask_cep_or_neighborhood',
  allowMentionDistanceInReply: true,
  rideEstimate: {
    enabled: false,
    baseFareBrl: 8,
    perKmBrl: 2.2,
    minFareBrl: 12,
    serviceLabel: 'Uber Flash / motoboy',
  },
  tiers: [
    {
      id: 'tier-free-5',
      label: 'Entrega grátis local',
      minKm: 0,
      maxKm: 5,
      policyType: 'free',
      deliveryMethod: 'Entrega em mãos / motoboy',
      quoteBehavior: 'explain_rule',
      action: 'reply',
    },
    {
      id: 'tier-split-12',
      label: 'Divide 50% do Uber Flash',
      minKm: 5,
      maxKm: 12,
      policyType: 'split_ride',
      deliveryMethod: 'Uber Flash / motoboy',
      sellerSharePercent: 50,
      quoteBehavior: 'explain_rule',
      action: 'reply',
    },
    {
      id: 'tier-pickup-over-12',
      label: 'Somente retirada acima de 12 km',
      minKm: 12,
      maxKm: null,
      policyType: 'pickup_only',
      quoteBehavior: 'explain_rule',
      action: 'reply',
    },
  ],
  placeRules: [],
  extraNotes: '',
};

export const DELIVERY_GPS_PRESETS: DeliveryGpsPreset[] = [
  {
    id: 'free_split_pickup',
    label: 'Grátis local + 50% Uber + Retirada',
    description: 'Grátis até 5 km, racha 50% até 12 km e acima disso só retirada.',
    tiers: [
      {
        id: 'preset-free-5',
        label: 'Entrega grátis local',
        minKm: 0,
        maxKm: 5,
        policyType: 'free',
        deliveryMethod: 'Entrega em mãos',
        quoteBehavior: 'explain_rule',
        action: 'reply',
      },
      {
        id: 'preset-split-12',
        label: 'Divide 50% do Uber Flash',
        minKm: 5,
        maxKm: 12,
        policyType: 'split_ride',
        deliveryMethod: 'Uber Flash / motoboy',
        sellerSharePercent: 50,
        quoteBehavior: 'explain_rule',
        action: 'reply',
      },
      {
        id: 'preset-pickup-12',
        label: 'Somente retirada acima de 12 km',
        minKm: 12,
        maxKm: null,
        policyType: 'pickup_only',
        quoteBehavior: 'explain_rule',
        action: 'reply',
      },
    ],
  },
  {
    id: 'fixed_fee_tiers',
    label: 'Taxa fixa por faixa',
    description: 'R$ 10 até 6 km, R$ 20 de 6 a 14 km e Uber por conta do comprador acima disso.',
    tiers: [
      {
        id: 'preset-fix-6',
        label: 'Taxa fixa perto',
        minKm: 0,
        maxKm: 6,
        policyType: 'fixed_fee',
        deliveryMethod: 'Motoboy',
        fixedFeeBrl: 10,
        quoteBehavior: 'explain_rule',
        action: 'reply',
      },
      {
        id: 'preset-fix-14',
        label: 'Taxa fixa média',
        minKm: 6,
        maxKm: 14,
        policyType: 'fixed_fee',
        deliveryMethod: 'Motoboy',
        fixedFeeBrl: 20,
        quoteBehavior: 'explain_rule',
        action: 'reply',
      },
      {
        id: 'preset-buyer-14',
        label: 'Frete por conta do comprador',
        minKm: 14,
        maxKm: null,
        policyType: 'buyer_pays_delivery',
        deliveryMethod: 'Uber Flash / motoboy',
        quoteBehavior: 'explain_rule',
        action: 'reply',
      },
    ],
  },
  {
    id: 'pickup_only',
    label: 'Somente retirada',
    description: 'Não realiza entrega em nenhuma distância.',
    tiers: [
      {
        id: 'preset-pickup-all',
        label: 'Somente retirada no local',
        minKm: 0,
        maxKm: null,
        policyType: 'pickup_only',
        quoteBehavior: 'explain_rule',
        action: 'reply',
      },
    ],
  },
];

export const DEFAULT_STYLE_SCAN_STATUS: StyleScanStatus = {
  running: false,
  scannedThreads: 0,
  totalThreads: 0,
  capturedSamples: 0,
  lastError: null,
};

export const DEFAULT_LISTING_SYNC_STATUS: ListingSyncStatus = {
  running: false,
  phase: 'idle',
  discoveredCount: 0,
  processedCount: 0,
  totalToProcess: 0,
  createdCount: 0,
  updatedCount: 0,
  unchangedCount: 0,
  skippedSoldCount: 0,
  skippedDraftCount: 0,
  studiedCount: 0,
  studyTotal: 0,
  failedCount: 0,
  includeSold: false,
  autoStudyWithAI: true,
  lastError: null,
};

export const DEFAULT_STYLE_LEARNING_STATE: StyleLearningState = {
  applyToReplies: true,
  splitMessagesMode: 'auto_by_style',
  autoCaptureEnabled: true,
  autoStudyEnabled: true,
  minSamplesForFirstStudy: 5,
  reStudyEveryNSamples: 8,
  newSamplesSinceLastStudy: 0,
  samples: [],
  profile: null,
  scanStatus: structuredClone(DEFAULT_STYLE_SCAN_STATUS),
};

export const DEFAULT_COACH_CHAT_STATE: CoachChatState = {
  messages: [],
};

export function createEmptyStyleProfile(): SellerStyleProfile {
  return {
    summary: '',
    greetings: [],
    closings: [],
    vocabularyAndSlang: [],
    avoidPhrases: [],
    writingMechanics: {
      avgLength: 'short',
      capitalization: 'standard',
      punctuationStyle: '',
      emojiUsage: 'none',
      favoriteEmojis: [],
      usesShortBursts: false,
    },
    situationalPatterns: {
      availability: '',
      negotiation: '',
      pickupAndLocation: '',
      delivery: '',
      scheduling: '',
    },
    styleGuidelines: [],
    fewShotExamples: [],
    customNotes: '',
    lastUpdatedAt: Date.now(),
    analyzedSampleCount: 0,
  };
}

export const DEFAULT_WATCHDOG_STATUS: WatchdogStatus = {
  marketplaceTabId: null,
  marketplaceTabUrl: null,
  contentScriptAlive: false,
  lastHeartbeatAt: null,
  lastError: null,
  globalLastSentAt: null,
  sentTodayCount: 0,
  sentTodayDate: getTodayKey(),
};

export function createDefaultState(): ExtensionStorageState {
  return {
    schemaVersion: SCHEMA_VERSION,
    uiTheme: 'light',
    provider: structuredClone(DEFAULT_PROVIDER_CONFIG),
    sellerProfile: structuredClone(DEFAULT_SELLER_PROFILE),
    deliveryGps: structuredClone(DEFAULT_DELIVERY_GPS_CONFIG),
    styleLearning: structuredClone(DEFAULT_STYLE_LEARNING_STATE),
    coachChat: structuredClone(DEFAULT_COACH_CHAT_STATE),
    listingSync: structuredClone(DEFAULT_LISTING_SYNC_STATUS),
    products: [],
    rules: structuredClone(DEFAULT_AUTOMATION_RULES),
    discordWebhook: structuredClone(DEFAULT_DISCORD_WEBHOOK_CONFIG),
    selectorOverrides: {},
    reviewQueue: [],
    activityLogs: [],
    threadStates: {},
    processedHashes: {},
    extensionSentHashes: {},
    messageOrigins: [],
    watchdog: {
      ...DEFAULT_WATCHDOG_STATUS,
      sentTodayDate: getTodayKey(),
    },
  };
}
