import type {
  AIReplyDecision,
  AutomationRules,
  GuardResult,
  MessageIntent,
  ProductItem,
  SplitMessagesMode,
} from '../shared/types';

export interface GuardInput {
  decision: AIReplyDecision;
  rules: AutomationRules;
  matchedProduct: ProductItem | null;
  lastBuyerMessage: string;
  lastBuyerHasOnlyMedia: boolean;
  threadAutoReplyCount: number;
  splitMessagesMode?: SplitMessagesMode;
  allowWhatsappInChat?: boolean;
}

const MAX_BUBBLES = 3;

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
  if (fromArray.length <= MAX_BUBBLES) {
    return fromArray;
  }
  return [fromArray[0], fromArray[1], fromArray.slice(2).join(' ').trim()];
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
  } = input;

  const replyMessages = resolveReplyMessages(decision, splitMessagesMode);
  const resolvedReplyText =
    replyMessages.length > 0 ? replyMessages.join('\n') : decision.replyText?.trim() || null;

  // 1. Mídia sem texto (áudio, foto, figurinha) -> revisão humana
  if (lastBuyerHasOnlyMedia && rules.escalateOnMediaOnly) {
    return {
      finalAction: 'escalate',
      replyText: resolvedReplyText,
      replyMessages,
      reason: 'Comprador enviou apenas mídia (áudio, imagem ou figurinha) sem texto legível.',
      overriddenByGuard: decision.action !== 'escalate',
      guardCode: 'MEDIA_ONLY',
    };
  }

  // 2. Link externo / possível golpe (e WhatsApp apenas quando allowWhatsappInChat estiver desativado)
  const isScamOrUrl =
    decision.intent === 'scam_or_spam' ||
    SCAM_OR_PHISHING_REGEX.test(lastBuyerMessage) ||
    (rules.escalateOnExternalLinks && EXTERNAL_URL_REGEX.test(lastBuyerMessage));
  const isBlockedWhatsappRequest =
    rules.escalateOnExternalLinks &&
    !allowWhatsappInChat &&
    WHATSAPP_CHAT_REGEX.test(lastBuyerMessage);

  if (isScamOrUrl || isBlockedWhatsappRequest) {
    return {
      finalAction: 'escalate',
      replyText: resolvedReplyText,
      replyMessages,
      reason: isBlockedWhatsappRequest
        ? 'Comprador pediu WhatsApp/telefone (ativar "Permitir WhatsApp no chat" no Perfil para responder automático).'
        : 'Detectado link externo suspeito ou possível golpe.',
      overriddenByGuard: decision.action !== 'escalate',
      guardCode: 'EXTERNAL_LINK_OR_RISK',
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
