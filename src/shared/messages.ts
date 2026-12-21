import type {
  AIReplyDecision,
  CoachChatMessage,
  DeliveryAssessmentSummary,
  DeliveryGpsConfig,
  GuardResult,
  ModelInfo,
  ProductItem,
  ProviderId,
  SelectorDiagnosticsResult,
  SellerOriginLocation,
  SellerStyleProfile,
  StyleScanStatus,
  ThreadSnapshot,
} from './types';

export type ExtensionMessage =
  // Content Script -> Background
  | { type: 'CONTENT_HEARTBEAT'; payload: { url: string; isMarketplace: boolean } }
  | { type: 'THREAD_CANDIDATE'; payload: { snapshot: ThreadSnapshot; force?: boolean } }
  | {
      type: 'STYLE_OBSERVE_SNAPSHOT';
      payload: { snapshot: ThreadSnapshot; source: 'passive_chat' | 'inbox_scan' };
    }
  | { type: 'STYLE_SCAN_PROGRESS'; payload: Partial<StyleScanStatus> }
  | {
      type: 'CONTENT_LOG';
      payload: {
        level: 'info' | 'success' | 'warning' | 'error';
        type: 'processing' | 'system' | 'error';
        threadId?: string;
        buyerName?: string;
        listingTitle?: string;
        summary: string;
        detail?: string;
      };
    }
  // Background -> Content Script
  | { type: 'PING_CONTENT' }
  | { type: 'TRIGGER_SCAN'; payload?: { immediate?: boolean } }
  | {
      type: 'VERIFY_BEFORE_SEND';
      payload: {
        threadId: string;
        expectedLastBuyerHash?: string;
      };
    }
  | { type: 'RUN_SELECTOR_DIAGNOSTICS' }
  | { type: 'RUN_INBOX_STYLE_SCAN'; payload: { maxThreads: number } }
  | { type: 'CANCEL_INBOX_STYLE_SCAN' }
  // UI -> Background
  | { type: 'OPENROUTER_START_OAUTH' }
  | { type: 'GEMINI_START_OAUTH'; payload: { clientId: string; projectId?: string } }
  | { type: 'REFRESH_MODELS'; payload: { provider: ProviderId; force?: boolean } }
  | { type: 'TEST_AI_CONNECTION'; payload: { provider: ProviderId } }
  | { type: 'STUDY_PRODUCT_WITH_AI'; payload: { productId: string } }
  | { type: 'STUDY_SELLER_STYLE'; payload?: { force?: boolean } }
  | { type: 'START_INBOX_STYLE_SCAN'; payload?: { maxThreads?: number } }
  | { type: 'STOP_INBOX_STYLE_SCAN' }
  | { type: 'OPEN_LISTING_PICKER' }
  | {
      type: 'IMPORT_SELECTED_LISTINGS';
      payload: {
        items: Array<{
          listingId: string;
          listingUrl: string;
          title: string;
          priceText?: string;
          statusText?: string;
          isSold?: boolean;
          isPending?: boolean;
          description?: string;
          condition?: string;
        }>;
        autoStudyWithAI: boolean;
      };
    }
  | { type: 'STOP_LISTINGS_SYNC' }
  | {
      type: 'RUN_PLAYGROUND';
      payload: {
        productId: string | null;
        listingTitle: string;
        listingPriceText?: string;
        buyerMessage: string;
        previousHistory?: Array<{ role: 'buyer' | 'seller'; text: string }>;
        useStyleProfile?: boolean;
      };
    }
  | {
      type: 'SEND_REVIEW_ITEM';
      payload: {
        reviewId: string;
        editedText: string;
      };
    }
  | { type: 'DISMISS_REVIEW_ITEM'; payload: { reviewId: string } }
  | { type: 'OPEN_OR_FOCUS_MARKETPLACE'; payload?: { url?: string } }
  | { type: 'OPEN_SIDE_PANEL'; payload?: { windowId?: number } }
  | { type: 'RUN_DIAGNOSTICS_ACTIVE_TAB' }
  | { type: 'FORCE_SCAN_ACTIVE_TAB' }
  | { type: 'CLEAR_LOGS' }
  | {
      type: 'SET_THREAD_AI_ENABLED';
      payload: {
        threadId: string;
        enabled: boolean;
        buyerName?: string;
        listingTitle?: string;
        threadUrl?: string;
      };
    }
  | { type: 'SEND_COACH_CHAT_MESSAGE'; payload: { text: string } }
  | { type: 'UNDO_COACH_CHANGES'; payload: { messageId: string } }
  | { type: 'CLEAR_COACH_CHAT' }
  | {
      type: 'TEST_DISCORD_WEBHOOK';
      payload?: { webhookUrl?: string; mentionUserId?: string };
    }
  | { type: 'GEOCODE_SELLER_ORIGIN'; payload: { query: string } }
  | {
      type: 'TEST_DELIVERY_GPS';
      payload: { query: string; configOverride?: DeliveryGpsConfig };
    }
  | { type: 'CLEAR_GEO_CACHE' };

export type MessageResponse<T = unknown> =
  | { ok: true; data: T }
  | { ok: false; error: string };

export interface PlaygroundResponseData {
  matchedProductTitle: string | null;
  decision: AIReplyDecision;
  guard: GuardResult;
  deliveryAssessment?: DeliveryAssessmentSummary | null;
  provider: ProviderId;
  model: string;
  latencyMs: number;
}

export interface GeocodeOriginResponseData {
  origin: SellerOriginLocation;
}

export interface TestDeliveryGpsResponseData {
  assessment: DeliveryAssessmentSummary;
  promptBlock: string;
  recommendedAction: 'reply' | 'escalate';
  guardCode?: string;
}

export interface ModelsResponseData {
  models: ModelInfo[];
  fromCache: boolean;
}

export interface DiagnosticsResponseData {
  result: SelectorDiagnosticsResult;
}

export interface StudyProductResponseData {
  product: ProductItem;
  summary: string;
  latencyMs: number;
  model: string;
  tokensUsed?: number;
}

export interface StudyStyleResponseData {
  profile: SellerStyleProfile;
  analyzedSamples: number;
  latencyMs: number;
  model: string;
  tokensUsed?: number;
}

export interface CoachChatResponseData {
  assistantMessage: CoachChatMessage;
  appliedCount: number;
}
