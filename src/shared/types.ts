export type ProviderId = 'openrouter' | 'gemini';
export type OperationMode = 'draft_only' | 'auto_with_triage';
export type MinPricePolicy = 'never_reveal_auto' | 'counter_offer' | 'only_if_asked';
export type ProductStatus = 'available' | 'reserved' | 'sold';
export type ToneOfVoice = 'friendly' | 'direct' | 'professional';
export type UiTheme = 'system' | 'dark' | 'light';

export type MessageIntent =
  | 'availability'
  | 'location_pickup'
  | 'delivery'
  | 'product_specs'
  | 'price_negotiation'
  | 'trade_offer'
  | 'schedule_meetup'
  | 'payment'
  | 'scam_or_spam'
  | 'other';

export interface ModelInfo {
  id: string;
  name: string;
  provider: ProviderId;
  contextLength?: number;
  promptPricePerMillion?: number;
  completionPricePerMillion?: number;
  isFree: boolean;
  description?: string;
}

export interface CachedModelList {
  fetchedAt: number;
  models: ModelInfo[];
}

export interface OpenRouterConfig {
  apiKey: string;
  authMethod: 'oauth_pkce' | 'api_key' | 'none';
  userId?: string;
  selectedModel: string;
}

export interface GeminiConfig {
  authMethod: 'google_oauth' | 'api_key' | 'none';
  apiKey: string;
  oauthClientId: string;
  oauthProjectId: string;
  oauthAccessToken: string;
  oauthExpiresAt: number;
  oauthEmail?: string;
  selectedModel: string;
}

export interface ProviderConfig {
  activeProvider: ProviderId;
  openrouter: OpenRouterConfig;
  gemini: GeminiConfig;
  cachedModels: Record<ProviderId, CachedModelList>;
}

export interface SellerProfile {
  sellerName: string;
  cityAndNeighborhood: string;
  pickupRules: string;
  deliveryRules: string;
  paymentMethods: string;
  availabilityHours: string;
  whatsappNumber: string;
  allowWhatsappInChat: boolean;
  toneOfVoice: ToneOfVoice;
  allowEmojis: boolean;
  generalRules: string;
}

export interface ProductFAQ {
  id: string;
  question: string;
  answer: string;
}

export interface ProductPdfDoc {
  id: string;
  fileName: string;
  pageCount: number;
  extractedText: string;
  sku?: string;
  brand?: string;
  pendingChecks?: string[];
  importedAt: number;
}

export interface ProductItem {
  id: string;
  title: string;
  listingUrlOrId: string;
  matchKeywords: string[];
  status: ProductStatus;
  listedPrice?: number;
  minPrice?: number;
  minPricePolicy: MinPricePolicy;
  description: string;
  pickupOverride: string;
  deliveryOverride: string;
  faqs: ProductFAQ[];
  pdfDocuments?: ProductPdfDoc[];
  aiPendingItems?: string[];
  listingCondition?: string;
  syncedFromMarketplaceAt?: number;
  syncedListingHash?: string;
  lastStudiedAt?: number;
  lastStudiedModel?: string;
  updatedAt: number;
}

export interface AutomationRules {
  enabled: boolean;
  mode: OperationMode;
  confidenceThreshold: number;
  debounceSeconds: number;
  minTypingDelayMs: number;
  maxTypingDelayMs: number;
  globalCooldownSeconds: number;
  maxAutoRepliesPerThread: number;
  pauseOnHumanTakeover: boolean;
  humanTakeoverHours: number;
  escalateOnMediaOnly: boolean;
  escalateOnExternalLinks: boolean;
  escalateOnTradeOffers: boolean;
  activeHoursEnabled: boolean;
  activeHoursStart: string;
  activeHoursEnd: string;
  autoScanUnreadThreads: boolean;
  maxHistoryMessages: number;
}

export interface SelectorOverrides {
  composerInput?: string;
  sendButton?: string;
  threadListContainer?: string;
  threadItem?: string;
  unreadBadge?: string;
  messageContainer?: string;
  listingHeader?: string;
}

export interface ChatMessage {
  role: 'buyer' | 'seller';
  text: string;
  hasMedia?: boolean;
  timestampHint?: string;
  roleReason?: string;
}

export type MarketplaceUserRole = 'seller' | 'buyer' | 'unknown';

export interface ThreadSnapshot {
  threadId: string;
  threadUrl: string;
  isMarketplace: boolean;
  marketplaceSignal: string;
  marketplaceRole?: MarketplaceUserRole;
  marketplaceRoleSignal?: string;
  listingId?: string;
  listingTitle: string;
  listingPriceText?: string;
  buyerName: string;
  messages: ChatMessage[];
  lastBuyerMessageText: string;
  lastBuyerMessageHash: string;
  lastBuyerHasOnlyMedia: boolean;
  lastMessageRole: 'buyer' | 'seller' | 'unknown';
  lastSellerMessageHash?: string;
  capturedAt: number;
}

export interface AIReplyDecision {
  action: 'reply' | 'escalate' | 'ignore';
  confidence: number;
  intent: MessageIntent;
  replyText: string | null;
  replyMessages?: string[];
  reason: string;
  missingInfo?: string[];
  usage?: {
    promptTokens?: number;
    completionTokens?: number;
    totalTokens?: number;
  };
}

export interface GuardResult {
  finalAction: 'reply' | 'escalate' | 'ignore';
  replyText: string | null;
  replyMessages: string[];
  reason: string;
  overriddenByGuard: boolean;
  guardCode?: string;
}

export interface ReviewQueueItem {
  id: string;
  threadId: string;
  threadUrl: string;
  buyerName: string;
  listingId?: string;
  listingTitle: string;
  listingPriceText?: string;
  matchedProductId?: string;
  matchedProductTitle?: string;
  lastBuyerMessage: string;
  lastBuyerMessageHash: string;
  suggestedReply: string;
  suggestedMessages?: string[];
  reason: string;
  intent: MessageIntent;
  confidence: number;
  missingInfo: string[];
  guardCode?: string;
  deliveryContext?: DeliveryAssessmentSummary;
  createdAt: number;
  status: 'pending' | 'sent' | 'dismissed';
}

export interface ActivityLogEntry {
  id: string;
  timestamp: number;
  level: 'info' | 'success' | 'warning' | 'error';
  type:
    | 'auto_replied'
    | 'manual_replied'
    | 'escalated'
    | 'ignored'
    | 'processing'
    | 'system'
    | 'error';
  threadId?: string;
  buyerName?: string;
  listingTitle?: string;
  summary: string;
  detail?: string;
  provider?: ProviderId;
  model?: string;
  tokensUsed?: number;
  latencyMs?: number;
}

export interface ThreadState {
  threadId: string;
  autoReplyCount: number;
  lastAutoReplyAt?: number;
  lastExtensionSentHash?: string;
  lastExtensionSentText?: string;
  humanPausedUntil?: number;
  aiDisabled?: boolean;
  buyerName?: string;
  listingTitle?: string;
  threadUrl?: string;
  lastUpdatedAt: number;
}

export interface WatchdogStatus {
  marketplaceTabId: number | null;
  marketplaceTabUrl: string | null;
  contentScriptAlive: boolean;
  lastHeartbeatAt: number | null;
  lastError: string | null;
  globalLastSentAt: number | null;
  sentTodayCount: number;
  sentTodayDate: string;
}

export type StyleSampleSource = 'passive_chat' | 'review_edit' | 'inbox_scan' | 'manual';

export type MessageOriginAuthor =
  | 'ai_auto'
  | 'ai_draft_approved'
  | 'seller_edited'
  | 'seller_manual';

export interface MessageOriginRecord {
  id: string;
  threadId: string;
  buyerName: string;
  listingTitle: string;
  author: MessageOriginAuthor;
  textHash: string;
  threadTextKey: string;
  textPreview: string;
  usedForStyle: boolean;
  timestamp: number;
}

export interface SellerStyleSample {
  id: string;
  threadId: string;
  source: StyleSampleSource;
  buyerMessage: string;
  sellerReply: string;
  originalAiDraft?: string;
  wasMultiBubble?: boolean;
  capturedAt: number;
}

export interface StyleFewShotExample {
  id: string;
  situation: string;
  buyerMessage: string;
  sellerReply: string;
}

export interface SellerStyleWritingMechanics {
  avgLength: 'very_short' | 'short' | 'medium';
  capitalization: 'standard' | 'relaxed_lowercase' | 'mixed';
  punctuationStyle: string;
  emojiUsage: 'none' | 'rare' | 'moderate';
  favoriteEmojis: string[];
  usesShortBursts: boolean;
}

export interface SellerStyleSituationalPatterns {
  availability: string;
  negotiation: string;
  pickupAndLocation: string;
  delivery: string;
  scheduling: string;
}

export interface SellerStyleProfile {
  summary: string;
  greetings: string[];
  closings: string[];
  vocabularyAndSlang: string[];
  avoidPhrases: string[];
  writingMechanics: SellerStyleWritingMechanics;
  situationalPatterns: SellerStyleSituationalPatterns;
  styleGuidelines: string[];
  fewShotExamples: StyleFewShotExample[];
  customNotes: string;
  lastStudiedAt?: number;
  lastUpdatedAt?: number;
  lastStudiedModel?: string;
  analyzedSampleCount: number;
}

export interface StyleScanStatus {
  running: boolean;
  scannedThreads: number;
  totalThreads: number;
  capturedSamples: number;
  lastFinishedAt?: number;
  lastError?: string | null;
}

export type ListingSyncPhase =
  | 'idle'
  | 'opening_tab'
  | 'discovering'
  | 'fetching_details'
  | 'studying_ai'
  | 'completed'
  | 'cancelled'
  | 'error';

export interface ListingSyncStatus {
  running: boolean;
  phase: ListingSyncPhase;
  discoveredCount: number;
  processedCount: number;
  totalToProcess: number;
  createdCount: number;
  updatedCount: number;
  unchangedCount: number;
  skippedSoldCount: number;
  skippedDraftCount: number;
  studiedCount: number;
  studyTotal: number;
  failedCount: number;
  currentListingTitle?: string;
  includeSold: boolean;
  autoStudyWithAI: boolean;
  startedAt?: number;
  lastFinishedAt?: number;
  lastError?: string | null;
}

export type SplitMessagesMode = 'auto_by_style' | 'always' | 'never';

export interface StyleLearningState {
  applyToReplies: boolean;
  splitMessagesMode: SplitMessagesMode;
  autoCaptureEnabled: boolean;
  autoStudyEnabled: boolean;
  minSamplesForFirstStudy: number;
  reStudyEveryNSamples: number;
  newSamplesSinceLastStudy: number;
  lastAutoStudyAttemptAt?: number;
  samples: SellerStyleSample[];
  profile: SellerStyleProfile | null;
  scanStatus: StyleScanStatus;
}

export type CoachDomain = 'style' | 'profile' | 'rules' | 'product' | 'delivery';

export interface CoachAppliedChange {
  id: string;
  domain: CoachDomain;
  label: string;
  summary: string;
  beforePreview?: string;
  afterPreview?: string;
}

export interface CoachProductUndoEntry {
  productId: string;
  before: Omit<ProductItem, 'pdfDocuments'>;
}

export interface CoachUndoSnapshot {
  sellerProfile?: SellerProfile;
  styleLearning?: {
    applyToReplies: boolean;
    splitMessagesMode: SplitMessagesMode;
    autoCaptureEnabled: boolean;
    autoStudyEnabled: boolean;
    profile: SellerStyleProfile | null;
  };
  rules?: AutomationRules;
  products?: CoachProductUndoEntry[];
  deliveryGps?: DeliveryGpsConfig;
}

export interface CoachChatMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  createdAt: number;
  appliedChanges?: CoachAppliedChange[];
  skippedNotes?: string[];
  undoSnapshot?: CoachUndoSnapshot | null;
  undone?: boolean;
  undoneAt?: number;
  provider?: ProviderId;
  model?: string;
  latencyMs?: number;
  tokensUsed?: number;
}

export interface CoachChatState {
  messages: CoachChatMessage[];
}

export interface DiscordWebhookConfig {
  enabled: boolean;
  webhookUrl: string;
  mentionUserId: string;
  notifyInDraftMode: boolean;
  notifyOnCriticalErrors: boolean;
}

export interface GeoCoordinates {
  lat: number;
  lng: number;
}

export interface SellerOriginLocation {
  publicLabel: string;
  queryText: string;
  cep?: string;
  neighborhood?: string;
  city: string;
  state: string;
  countryCode: string;
  coords: GeoCoordinates | null;
  geocodedAt?: number;
}

export type DeliveryPolicyType =
  | 'free'
  | 'fixed_fee'
  | 'per_km'
  | 'split_ride'
  | 'seller_subsidy_cap'
  | 'buyer_pays_delivery'
  | 'pickup_only'
  | 'no_delivery'
  | 'custom';

export type RideQuoteBehavior =
  | 'explain_rule'
  | 'show_estimate'
  | 'escalate_to_quote';

export interface RideEstimateFormula {
  enabled: boolean;
  baseFareBrl: number;
  perKmBrl: number;
  minFareBrl: number;
  serviceLabel: string;
}

export interface DeliveryZoneTier {
  id: string;
  label: string;
  minKm: number;
  maxKm: number | null;
  policyType: DeliveryPolicyType;
  deliveryMethod?: string;
  fixedFeeBrl?: number;
  perKmBrl?: number;
  baseFeeBrl?: number;
  sellerSharePercent?: number;
  sellerSubsidyCapBrl?: number;
  quoteBehavior: RideQuoteBehavior;
  action: 'reply' | 'escalate';
  customInstruction?: string;
}

export type PlaceRuleKind = 'blocked' | 'custom_policy';

export interface DeliveryPlaceRule {
  id: string;
  kind: PlaceRuleKind;
  placeName: string;
  aliases: string[];
  city?: string;
  state?: string;
  policyType: DeliveryPolicyType;
  deliveryMethod?: string;
  fixedFeeBrl?: number;
  sellerSharePercent?: number;
  sellerSubsidyCapBrl?: number;
  quoteBehavior: RideQuoteBehavior;
  action: 'reply' | 'escalate';
  notes?: string;
}

export type DistanceCalculationMode = 'driving_with_fallback' | 'straight_line_adjusted';

export interface DeliveryGpsConfig {
  enabled: boolean;
  origin: SellerOriginLocation;
  distanceMode: DistanceCalculationMode;
  urbanDetourFactor: number;
  askLocationWhenMissing: boolean;
  onUnresolvedLocation: 'ask_cep_or_neighborhood' | 'escalate';
  allowMentionDistanceInReply: boolean;
  rideEstimate: RideEstimateFormula;
  tiers: DeliveryZoneTier[];
  placeRules: DeliveryPlaceRule[];
  extraNotes: string;
}

export interface DeliveryAssessmentSummary {
  status:
    | 'matched_place_rule'
    | 'matched_tier'
    | 'outside_all_tiers'
    | 'delivery_asked_no_location'
    | 'location_unresolved'
    | 'location_ambiguous';
  buyerQueryRaw?: string;
  resolvedLabel?: string;
  resolvedCoords?: GeoCoordinates;
  matchConfidence: 'high' | 'medium' | 'low' | 'none';
  straightLineKm?: number;
  drivingKm?: number;
  effectiveKm?: number;
  estimatedMinutes?: number;
  distanceSource?: 'osrm_driving' | 'estimated_detour' | 'place_rule_only';
  matchedRuleLabel?: string;
  effectivePolicy?: DeliveryPolicyType;
  estimatedTotalRideBrl?: number;
  estimatedBuyerCostBrl?: number;
  estimatedSellerCostBrl?: number;
  uiSummary: string;
}

export interface ExtensionStorageState {
  schemaVersion: number;
  uiTheme: UiTheme;
  provider: ProviderConfig;
  sellerProfile: SellerProfile;
  deliveryGps: DeliveryGpsConfig;
  styleLearning: StyleLearningState;
  coachChat: CoachChatState;
  listingSync: ListingSyncStatus;
  products: ProductItem[];
  rules: AutomationRules;
  discordWebhook: DiscordWebhookConfig;
  selectorOverrides: SelectorOverrides;
  reviewQueue: ReviewQueueItem[];
  activityLogs: ActivityLogEntry[];
  threadStates: Record<string, ThreadState>;
  processedHashes: Record<string, number>;
  extensionSentHashes: Record<string, number>;
  messageOrigins: MessageOriginRecord[];
  watchdog: WatchdogStatus;
}

export interface SelectorDiagnosticItem {
  key: string;
  label: string;
  found: boolean;
  count: number;
  sample?: string;
}

export interface SelectorDiagnosticsResult {
  url: string;
  isMarketplace: boolean;
  marketplaceSignal: string;
  marketplaceRole?: MarketplaceUserRole;
  marketplaceRoleSignal?: string;
  items: SelectorDiagnosticItem[];
  snapshotPreview?: {
    buyerName: string;
    listingTitle: string;
    listingId?: string;
    messagesCount: number;
    lastMessageRole: string;
    recentMessages?: Array<{ role: 'buyer' | 'seller'; text: string; roleReason?: string }>;
  };
}
