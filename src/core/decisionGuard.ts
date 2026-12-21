import type {
  AIReplyDecision,
  AutomationRules,
  ChatMessage,
  GuardResult,
  MessageIntent,
  ProductItem,
  SplitMessagesMode,
} from '../shared/types';
import { capReplyBubbles } from './ai/jsonParser';
import { getBrasiliaTimeContext, hasSellerRepliedBefore } from './ai/promptBuilder';
import type { FullDeliveryAssessment } from './geo/deliveryZoneEngine';

export interface GuardInput {
  decision: AIReplyDecision;
  rules: AutomationRules;
  matchedProduct: ProductItem | null;
  lastBuyerMessage: string;
  lastBuyerHasOnlyMedia: boolean;
  threadAutoReplyCount: number;
  splitMessagesMode?: SplitMessagesMode;
  allowWhatsappInChat?: boolean;
  deliveryAssessment?: FullDeliveryAssessment | null;
  sellerOriginCep?: string;
  messages?: ChatMessage[];
  buyerName?: string;
  now?: number;
}

const MAX_BUBBLES = 3;

const EMOJI_RUN_PATTERN = String.raw`(?:[\p{Extended_Pictographic}\uFE0F\u200D]+\s*)*`;
const GREETING_SEP_PATTERN = String.raw`(?:\s*[,!.…;:\-–—]+\s*|\s+)`;
const OPTIONAL_PUNCT_PATTERN = String.raw`\s*[,!.…;:\-–—]*\s*`;

const TIME_GREETING_LEAD_REGEX = new RegExp(
  String.raw`^((?:(?:ol[aá]|oi+|opa+)\s*[,!.…;:\-–—]*\s+${EMOJI_RUN_PATTERN})?)(bom\s+dia|boa\s+tarde|boa\s+noite)(?!\s+(?:para|pra|de|dos?|das?|em)\b)(?=$|[\s,!.…;:\-–—])`,
  'iu'
);

const CASUAL_GREETING_LEAD_REGEX = new RegExp(
  String.raw`^(?:ol[aá]|oi+|opa+|e\s*a[ií]|eai+|eae+|salve|bom\s+dia|boa\s+tarde|boa\s+noite)(?!\s+(?:para|pra|de|dos?|das?|em)\b)(?:${GREETING_SEP_PATTERN}|$)${EMOJI_RUN_PATTERN}`,
  'iu'
);

const FALA_GREETING_LEAD_REGEX = new RegExp(
  String.raw`^fala\s*[,!.…;:\-–—]+\s*${EMOJI_RUN_PATTERN}`,
  'iu'
);

const HOW_ARE_YOU_LEAD_REGEX = new RegExp(
  String.raw`^(?:tudo\s+(?:bem|bom|certo|tranquilo)|td\s+(?:bem|bom))\s*\?\s*${EMOJI_RUN_PATTERN}`,
  'iu'
);

const HOW_ARE_YOU_AFTER_GREETING_REGEX = new RegExp(
  String.raw`^(?:tudo\s+(?:bem|bom|certo|tranquilo)|td\s+(?:bem|bom))\s*[,!.…;:\-–—?]*\s*${EMOJI_RUN_PATTERN}`,
  'iu'
);

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function getBuyerFirstName(buyerName?: string): string | null {
  if (!buyerName) return null;
  const first = buyerName.trim().split(/\s+/)[0] ?? '';
  const cleaned = first.replace(/[^A-Za-zÀ-ÿ]/g, '');
  if (cleaned.length < 2) return null;
  const lower = cleaned.toLowerCase();
  if (
    lower === 'comprador' ||
    lower === 'cliente' ||
    lower === 'usuario' ||
    lower === 'usuário'
  ) {
    return null;
  }
  return cleaned;
}

function consumeLeadingBuyerName(text: string, firstName: string | null): string | null {
  if (!firstName) return null;
  const rx = new RegExp(
    String.raw`^${escapeRegExp(firstName)}(?:${OPTIONAL_PUNCT_PATTERN}|$)${EMOJI_RUN_PATTERN}`,
    'iu'
  );
  const match = text.match(rx);
  if (!match) return null;
  const matched = match[0];
  const remainder = text.slice(matched.length);
  if (
    /[,!.…;:\-–—?]/.test(matched) ||
    remainder.length === 0 ||
    /^(?:tudo|td)\b/i.test(remainder)
  ) {
    return remainder;
  }
  return null;
}

function applyGreetingCase(matched: string, target: string): string {
  const letters = matched.replace(/[^A-Za-zÀ-ÿ]/g, '');
  if (letters && letters === letters.toUpperCase()) {
    return target.toUpperCase();
  }
  if (matched[0] && matched[0] === matched[0].toLowerCase()) {
    return target.toLowerCase();
  }
  return target;
}

function matchInitialCase(original: string, stripped: string): string {
  if (!stripped) return stripped;
  const origFirstLetter = original.match(/[A-Za-zÀ-ÿ]/);
  if (!origFirstLetter) return stripped;
  const shouldCapitalize = origFirstLetter[0] === origFirstLetter[0].toUpperCase();
  if (!shouldCapitalize) return stripped;
  const firstChar = stripped[0];
  if (firstChar >= 'a' && firstChar <= 'z') {
    return firstChar.toUpperCase() + stripped.slice(1);
  }
  if (/^[à-öø-ÿ]$/.test(firstChar)) {
    return firstChar.toUpperCase() + stripped.slice(1);
  }
  return stripped;
}

export function stripLeadingGreetingFromText(text: string, buyerName?: string): string {
  const trimmed = text.trim();
  if (!trimmed) return '';

  const firstName = getBuyerFirstName(buyerName);
  let rest = trimmed;
  let strippedGreeting = false;

  for (let i = 0; i < 4 && rest.length > 0; i++) {
    const casualMatch = rest.match(CASUAL_GREETING_LEAD_REGEX);
    if (casualMatch) {
      rest = rest.slice(casualMatch[0].length);
      strippedGreeting = true;
      continue;
    }

    const falaMatch = rest.match(FALA_GREETING_LEAD_REGEX);
    if (falaMatch) {
      rest = rest.slice(falaMatch[0].length);
      strippedGreeting = true;
      continue;
    }

    if (strippedGreeting) {
      const afterName = consumeLeadingBuyerName(rest, firstName);
      if (afterName !== null) {
        rest = afterName;
        continue;
      }

      const howAreYouAfter = rest.match(HOW_ARE_YOU_AFTER_GREETING_REGEX);
      if (howAreYouAfter) {
        rest = rest.slice(howAreYouAfter[0].length);
        continue;
      }
    } else {
      const howAreYouLead = rest.match(HOW_ARE_YOU_LEAD_REGEX);
      if (howAreYouLead) {
        rest = rest.slice(howAreYouLead[0].length);
        strippedGreeting = true;
        continue;
      }
    }

    break;
  }

  if (!strippedGreeting) return trimmed;

  const cleaned = rest.replace(/^[\s,!.…;:\-–—]+/, '').trim();
  if (!cleaned) return '';
  return matchInitialCase(trimmed, cleaned);
}

function fixWrongTimeGreetingOnFirstReply(
  text: string,
  expectedGreeting: 'Bom dia' | 'Boa tarde' | 'Boa noite'
): string {
  const trimmed = text.trim();
  const match = trimmed.match(TIME_GREETING_LEAD_REGEX);
  if (!match) return trimmed;
  const prefix = match[1] ?? '';
  const timeGreeting = match[2];
  const matchedNorm = timeGreeting.toLowerCase().replace(/\s+/g, ' ').trim();
  const expectedNorm = expectedGreeting.toLowerCase();
  if (matchedNorm === expectedNorm) return trimmed;
  const replacement = applyGreetingCase(timeGreeting, expectedGreeting);
  return prefix + replacement + trimmed.slice(prefix.length + timeGreeting.length);
}

export function sanitizeGreetingMessages(params: {
  replyMessages: string[];
  sellerAlreadyReplied: boolean;
  buyerName?: string;
  now?: number;
}): string[] {
  const original = params.replyMessages.map((m) => m.trim()).filter(Boolean);
  if (original.length === 0) return [];

  if (!params.sellerAlreadyReplied) {
    const brt = getBrasiliaTimeContext(params.now);
    const updatedFirst = fixWrongTimeGreetingOnFirstReply(original[0], brt.periodGreeting);
    if (updatedFirst === original[0]) return original;
    return [updatedFirst, ...original.slice(1)];
  }

  const remaining = [...original];
  while (remaining.length > 0) {
    const stripped = stripLeadingGreetingFromText(remaining[0], params.buyerName);
    if (stripped.length === 0) {
      remaining.shift();
      continue;
    }
    remaining[0] = stripped;
    break;
  }

  // Fallback de segurança: se a resposta era apenas uma saudação, preserva o texto original
  return remaining.length > 0 ? remaining : original;
}

export function resolveReplyMessages(
  decision: Pick<AIReplyDecision, 'replyText' | 'replyMessages'>,
  splitMessagesMode: SplitMessagesMode = 'auto_by_style'
): string[] {
  const fromArray = Array.isArray(decision.replyMessages)
    ? decision.replyMessages.map((s) => s.trim()).filter(Boolean)
    : [];
  const fallback = decision.replyText?.trim() ?? '';

  if (splitMessagesMode === 'never') {
    const single = fallback || fromArray.join(' ').trim();
    return single ? [single] : [];
  }

  if (fromArray.length === 0) {
    return fallback ? [fallback] : [];
  }
  return capReplyBubbles(fromArray, MAX_BUBBLES, ' ');
}

export function splitDraftIntoBubbles(text: string, allowSplit: boolean): string[] {
  const trimmed = text.trim();
  if (!trimmed) return [];
  if (!allowSplit) return [trimmed];

  const parts = trimmed
    .split(/\n\s*\n+/)
    .map((p) => p.trim())
    .filter(Boolean);

  if (parts.length <= 1) return [trimmed];
  return capReplyBubbles(parts, MAX_BUBBLES, '\n');
}

const UNLISTED_ALLOWED_INTENTS = new Set<MessageIntent>([
  'availability',
  'location_pickup',
  'delivery',
  'payment',
]);

const SCAM_OR_PHISHING_REGEX =
  /(codigo\s+de\s+verificacao|código\s+de\s+verificação|enviei\s+o\s+codigo|enviei\s+o\s+código|mercado\s+pago\s+email|enjoei\s+email)/i;

const EXTERNAL_URL_REGEX = /(https?:\/\/|www\.|wa\.me|bit\.ly|t\.me)/i;

const WHATSAPP_CHAT_REGEX =
  /(whatsapp|wpp|chama\s+no\s+zap|meu\s+zap|manda\s+o\s+zap|passa\s+o\s+zap|seu\s+zap|qual\s+(?:o\s+)?(?:seu\s+)?(?:zap|whats|wpp|n[uú]mero|telefone|contato))/i;

const PLACEHOLDER_REGEX = /(\[[^\]]{2,}\]|\{\{[^}]+\}\}|<INSERIR[^>]*>)/i;

const PRICE_OFFER_REGEX =
  /(?:r\$\s*|por\s+|pago\s+|dou\s+|fa[zç]\s+|fecha\s+(?:em\s+|por\s+)?|aceita\s+)(\d{1,3}(?:\.\d{3})+|\d{2,6})(?:,\d{1,2})?/gi;

export function extractOfferedPrices(text: string): number[] {
  const prices: number[] = [];
  let match: RegExpExecArray | null;
  PRICE_OFFER_REGEX.lastIndex = 0;

  while ((match = PRICE_OFFER_REGEX.exec(text)) !== null) {
    const raw = match[1].replace(/\./g, '');
    const value = Number(raw);
    if (Number.isFinite(value) && value > 0) {
      prices.push(value);
    }
  }
  return prices;
}

function replyLeaksMinPrice(replyText: string, minPrice: number): boolean {
  const plain = String(Math.round(minPrice));
  const brFormatted = Math.round(minPrice).toLocaleString('pt-BR');
  return replyText.includes(plain) || replyText.includes(brFormatted);
}

export interface PreAiGuardInput {
  rules: AutomationRules;
  lastBuyerMessage: string;
  lastBuyerHasOnlyMedia: boolean;
  threadAutoReplyCount: number;
  allowWhatsappInChat?: boolean;
}

export interface PreAiGuardResult {
  finalAction: 'escalate';
  reason: string;
  intent: MessageIntent;
  guardCode: NonNullable<GuardResult['guardCode']>;
}

function checkMediaOrRiskEscalation(params: {
  rules: AutomationRules;
  lastBuyerMessage: string;
  lastBuyerHasOnlyMedia: boolean;
  allowWhatsappInChat: boolean;
  decisionIntent?: MessageIntent;
}): PreAiGuardResult | null {
  if (params.lastBuyerHasOnlyMedia && params.rules.escalateOnMediaOnly) {
    return {
      finalAction: 'escalate',
      reason: 'Comprador enviou apenas mídia (áudio, imagem ou figurinha) sem texto legível.',
      intent: 'other',
      guardCode: 'MEDIA_ONLY',
    };
  }

  const isScamOrUrl =
    params.decisionIntent === 'scam_or_spam' ||
    SCAM_OR_PHISHING_REGEX.test(params.lastBuyerMessage) ||
    (params.rules.escalateOnExternalLinks && EXTERNAL_URL_REGEX.test(params.lastBuyerMessage));
  const isBlockedWhatsappRequest =
    params.rules.escalateOnExternalLinks &&
    !params.allowWhatsappInChat &&
    WHATSAPP_CHAT_REGEX.test(params.lastBuyerMessage);

  if (isScamOrUrl || isBlockedWhatsappRequest) {
    return {
      finalAction: 'escalate',
      reason: isBlockedWhatsappRequest
        ? 'Comprador pediu WhatsApp/telefone (ativar "Permitir WhatsApp no chat" no Perfil para responder automático).'
        : 'Detectado link externo suspeito ou possível golpe.',
      intent: isBlockedWhatsappRequest ? 'other' : 'scam_or_spam',
      guardCode: 'EXTERNAL_LINK_OR_RISK',
    };
  }

  return null;
}

/**
 * Pré-triagem determinística antes de consultar a IA.
 * Economiza 100% dos tokens em casos que sempre seriam escalados pelo decisionGuard.
 */
export function evaluatePreAiGuard(input: PreAiGuardInput): PreAiGuardResult | null {
  const {
    rules,
    lastBuyerMessage,
    lastBuyerHasOnlyMedia,
    threadAutoReplyCount,
    allowWhatsappInChat = false,
  } = input;

  const mediaOrRisk = checkMediaOrRiskEscalation({
    rules,
    lastBuyerMessage,
    lastBuyerHasOnlyMedia,
    allowWhatsappInChat,
  });
  if (mediaOrRisk) return mediaOrRisk;

  if (threadAutoReplyCount >= rules.maxAutoRepliesPerThread) {
    return {
      finalAction: 'escalate',
      reason: `Limite de ${rules.maxAutoRepliesPerThread} respostas automáticas atingido nesta conversa.`,
      intent: 'other',
      guardCode: 'MAX_TURNS_REACHED',
    };
  }

  return null;
}

export function evaluateDecisionGuard(input: GuardInput): GuardResult {
  const {
    decision,
    rules,
    matchedProduct,
    lastBuyerMessage,
    lastBuyerHasOnlyMedia,
    threadAutoReplyCount,
    splitMessagesMode = 'auto_by_style',
    allowWhatsappInChat = false,
    deliveryAssessment = null,
    sellerOriginCep,
    messages = [],
    buyerName,
    now,
  } = input;

  const rawReplyMessages = resolveReplyMessages(decision, splitMessagesMode);
  const sellerAlreadyReplied = hasSellerRepliedBefore(messages, threadAutoReplyCount);
  const replyMessages =
    decision.action === 'ignore'
      ? []
      : sanitizeGreetingMessages({
          replyMessages: rawReplyMessages,
          sellerAlreadyReplied,
          buyerName,
          now,
        });
  const resolvedReplyText =
    replyMessages.length > 0
      ? replyMessages.join('\n')
      : decision.action === 'ignore'
        ? null
        : decision.replyText?.trim() || null;

  // 1 & 2. Mídia sem texto ou link externo / possível golpe / WhatsApp bloqueado
  const mediaOrRisk = checkMediaOrRiskEscalation({
    rules,
    lastBuyerMessage,
    lastBuyerHasOnlyMedia,
    allowWhatsappInChat,
    decisionIntent: decision.intent,
  });
  if (mediaOrRisk) {
    return {
      finalAction: 'escalate',
      replyText: resolvedReplyText,
      replyMessages,
      reason: mediaOrRisk.reason,
      overriddenByGuard: decision.action !== 'escalate',
      guardCode: mediaOrRisk.guardCode,
    };
  }

  // 3. Se a IA já decidiu ignorar (ex.: "obrigado", "ok"), mantém ignore
  if (decision.action === 'ignore') {
    return {
      finalAction: 'ignore',
      replyText: null,
      replyMessages: [],
      reason: decision.reason,
      overriddenByGuard: false,
    };
  }

  // 4. Se a IA já decidiu escalar, preserva o rascunho sugerido e o motivo
  if (decision.action === 'escalate') {
    return {
      finalAction: 'escalate',
      replyText: resolvedReplyText,
      replyMessages,
      reason: decision.reason,
      overriddenByGuard: false,
      guardCode: 'AI_UNCERTAIN',
    };
  }

  // A partir daqui decision.action === 'reply' — aplicar todas as travas determinísticas:

  // 5. Oferta de troca quando configurado para escalar
  if (rules.escalateOnTradeOffers && decision.intent === 'trade_offer') {
    return {
      finalAction: 'escalate',
      replyText: resolvedReplyText,
      replyMessages,
      reason: 'Comprador propôs troca; regra configurada para revisão humana.',
      overriddenByGuard: true,
      guardCode: 'TRADE_OFFER',
    };
  }

  // 6. Anúncio não cadastrado: só permite perguntas básicas do Perfil Global (ou envio de WhatsApp quando liberado)
  const isAllowedWhatsappReply =
    allowWhatsappInChat && WHATSAPP_CHAT_REGEX.test(lastBuyerMessage);
  if (!matchedProduct && !UNLISTED_ALLOWED_INTENTS.has(decision.intent) && !isAllowedWhatsappReply) {
    return {
      finalAction: 'escalate',
      replyText: resolvedReplyText,
      replyMessages,
      reason:
        'Anúncio não cadastrado no catálogo: apenas perguntas básicas (disponibilidade/local/entrega/pagamento) são respondidas automaticamente.',
      overriddenByGuard: true,
      guardCode: 'UNLISTED_RESTRICTED_INTENT',
    };
  }

  // 7. Proteção do valor mínimo (nunca revelar automaticamente nem aceitar abaixo do mínimo)
  if (matchedProduct?.minPrice !== undefined && matchedProduct.minPrice > 0) {
    const offers = extractOfferedPrices(lastBuyerMessage);
    const minBaseline = matchedProduct.listedPrice
      ? matchedProduct.listedPrice * 0.15
      : 10;
    const belowMinOffer = offers.find(
      (offer) => offer >= minBaseline && offer < matchedProduct.minPrice!
    );

    if (belowMinOffer !== undefined && matchedProduct.minPricePolicy === 'never_reveal_auto') {
      return {
        finalAction: 'escalate',
        replyText: resolvedReplyText,
        replyMessages,
        reason: `Oferta detectada (R$ ${belowMinOffer}) está abaixo do valor mínimo configurado (R$ ${matchedProduct.minPrice}).`,
        overriddenByGuard: true,
        guardCode: 'BELOW_MIN_PRICE',
      };
    }

    const leaksMinPrice =
      matchedProduct.minPricePolicy === 'never_reveal_auto' &&
      matchedProduct.minPrice !== matchedProduct.listedPrice &&
      Boolean(
        (resolvedReplyText && replyLeaksMinPrice(resolvedReplyText, matchedProduct.minPrice)) ||
          replyMessages.some((msg) => replyLeaksMinPrice(msg, matchedProduct.minPrice!))
      );

    if (leaksMinPrice) {
      return {
        finalAction: 'escalate',
        replyText: resolvedReplyText,
        replyMessages,
        reason: 'Resposta gerada mencionou o valor mínimo interno apesar da política de não revelar.',
        overriddenByGuard: true,
        guardCode: 'MIN_PRICE_LEAK_PREVENTED',
      };
    }
  }

  // 8. Limite de respostas automáticas consecutivas por conversa
  if (threadAutoReplyCount >= rules.maxAutoRepliesPerThread) {
    return {
      finalAction: 'escalate',
      replyText: resolvedReplyText,
      replyMessages,
      reason: `Limite de ${rules.maxAutoRepliesPerThread} respostas automáticas atingido nesta conversa.`,
      overriddenByGuard: true,
      guardCode: 'MAX_TURNS_REACHED',
    };
  }

  // 9. Limiar mínimo de confiança
  if (decision.confidence < rules.confidenceThreshold) {
    return {
      finalAction: 'escalate',
      replyText: resolvedReplyText,
      replyMessages,
      reason: `Confiança da IA (${Math.round(decision.confidence * 100)}%) abaixo do limite (${Math.round(rules.confidenceThreshold * 100)}%).`,
      overriddenByGuard: true,
      guardCode: 'LOW_CONFIDENCE',
    };
  }

  // 10. Validação de sanidade do texto de todas as bolhas da resposta
  const replyText = resolvedReplyText ?? '';
  const hasPlaceholder =
    PLACEHOLDER_REGEX.test(replyText) || replyMessages.some((msg) => PLACEHOLDER_REGEX.test(msg));
  if (!replyText || replyMessages.length === 0 || replyText.length > 650 || hasPlaceholder) {
    return {
      finalAction: 'escalate',
      replyText: replyText || null,
      replyMessages,
      reason: 'Texto da resposta inválido, vazio, longo demais ou contendo placeholder.',
      overriddenByGuard: true,
      guardCode: 'INVALID_REPLY_TEXT',
    };
  }

  // 10.1. Proteção de privacidade: nunca vazar o CEP exato do vendedor na resposta automática
  const originCepDigits = sellerOriginCep?.replace(/\D/g, '') ?? '';
  if (originCepDigits.length === 8) {
    const replyDigits = replyText.replace(/\D/g, '');
    if (replyDigits.includes(originCepDigits)) {
      return {
        finalAction: 'escalate',
        replyText,
        replyMessages,
        reason: 'Resposta gerada mencionou o CEP privado do vendedor.',
        overriddenByGuard: true,
        guardCode: 'PRIVATE_ADDRESS_LEAK_PREVENTED',
      };
    }
  }

  // 10.2. Trava determinística do sistema de Entrega & GPS (zona/cotação manual/local não resolvido)
  const isDeliveryRelevant =
    decision.intent === 'delivery' ||
    decision.intent === 'location_pickup' ||
    Boolean(deliveryAssessment?.buyerQueryRaw);
  if (deliveryAssessment?.recommendedAction === 'escalate' && isDeliveryRelevant) {
    return {
      finalAction: 'escalate',
      replyText,
      replyMessages,
      reason: `Regra GPS requer revisão humana: ${deliveryAssessment.summary.uiSummary}`,
      overriddenByGuard: true,
      guardCode: deliveryAssessment.guardCode ?? 'DELIVERY_ZONE_ESCALATE',
    };
  }

  // 11. Modo Rascunho / Teste (nunca envia automaticamente)
  if (rules.mode === 'draft_only') {
    return {
      finalAction: 'escalate',
      replyText,
      replyMessages,
      reason: 'Modo Rascunho ativo: resposta pronta para você revisar e enviar manualmente.',
      overriddenByGuard: true,
      guardCode: 'DRAFT_MODE',
    };
  }

  return {
    finalAction: 'reply',
    replyText,
    replyMessages,
    reason: decision.reason,
    overriddenByGuard: false,
  };
}
