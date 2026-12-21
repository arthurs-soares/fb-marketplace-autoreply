import type { ChatMessage, DeliveryGpsConfig, DeliveryPlaceRule } from '../../shared/types';

export type BuyerLocationSignalKind =
  | 'cep'
  | 'place_rule'
  | 'extracted_place'
  | 'reply_to_location_question'
  | 'delivery_asked_no_location'
  | 'none';

export interface BuyerLocationSignal {
  kind: BuyerLocationSignalKind;
  rawQuery?: string;
  cep?: string;
  matchedPlaceRule?: DeliveryPlaceRule;
  isDeliveryContext: boolean;
  sourceMessageText?: string;
}

export function normalizePlaceText(text: string): string {
  return text
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9\s-]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

const DELIVERY_QUESTION_REGEX =
  /\b(entreg[a-z]*|envi[a-z]*|lev[a-z]*|traz[a-z]*|frete|uber\s*flash|99\s*(?:entrega|pop|moto)|motoboy|corrida|taxa\s+de\s+entrega|manda\s+(?:aqui|pra|pro|por))\b/i;

const SELLER_ASKED_LOCATION_REGEX =
  /\b(qual\s+(?:o\s+)?(?:seu\s+)?bairro|qual\s+(?:a\s+)?(?:sua\s+)?(?:cidade|regi[aã]o)|qual\s+(?:o\s+)?cep|onde\s+(?:voc[eê]|vc|tu)\s+(?:mora|fica|est[aá])|passa\s+(?:o\s+)?(?:seu\s+)?(?:bairro|cep)|manda\s+(?:o\s+)?(?:seu\s+)?(?:bairro|cep)|pra\s+qual\s+bairro)\b/i;

const HYPHENATED_CEP_REGEX = /\b(\d{5})-(\d{3})\b/;
const EXPLICIT_CEP_REGEX = /\bcep\s*[:=-]?\s*(\d{5})\s*-?\s*(\d{3})\b/i;
const BARE_CEP_REGEX = /(?:^|\s)(\d{8})(?:$|\s|[.,;!?])/;

const LOCATION_TRIGGER_PATTERNS: RegExp[] = [
  /(?:moro|fico|estou|to|tô|trabalho)\s+(?:no|na|nos|nas|em|aqui\s+no|aqui\s+na|aqui\s+em|l[aá]\s+no|l[aá]\s+na|l[aá]\s+em)\s+([^,.!?;:\n]{2,55})/i,
  /(?:sou)\s+(?:de|do|da|dos|das)\s+([^,.!?;:\n]{2,55})/i,
  /(?:entrega|entregam|entregaria|envia|enviam|leva|levam|levaria|traz|traria|manda)\s+(?:aqui\s+)?(?:no|na|nos|nas|em|pro|pra|para|at[eé])\s+(?:o\s+|a\s+|os\s+|as\s+)?([^,.!?;:\n]{2,55})/i,
  /(?:aqui\s+(?:no|na|em)|bairro|regi[aã]o\s+(?:de|do|da)|perto\s+(?:do|da|de))\s+([^,.!?;:\n]{2,55})/i,
];

const ZONE_REGEX = /\b(zona\s+(?:norte|sul|leste|oeste|central))\b/i;

const TRAILING_NOISE_REGEX =
  /\s+\b(?:hoje|amanh[aã]|agora|por\s+favor|pfv|pf|amigo|amg|parceiro|irmao|irm[aã]o|chefe|quanto|qual|valor|fica|sai|custa|faz|entrega|vc|voce|voc[eê]|tu|t[aá]|ta|ok|blz|beleza|ai|a[ií]|mesmo|tb|tamb[eé]m|obg|obrigad[oa]|se|d[aá]|da|consegue|pode|tem|como)\b.*$/i;

const NON_LOCATION_REPLIES = new Set([
  'oi',
  'ola',
  'opa',
  'bom dia',
  'boa tarde',
  'boa noite',
  'sim',
  'nao',
  'ok',
  'blz',
  'beleza',
  'obrigado',
  'obrigada',
  'valeu',
  'entendi',
  'topo',
  'pode ser',
  'ainda esta disponivel',
  'esta disponivel',
  'disponivel',
  'quanto faz',
  'qual o minimo',
  'aceita troca',
  'faz menos',
  'retirada',
  'vou retirar',
  'busco',
]);

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function cleanExtractedCandidate(raw: string): string {
  let cleaned = raw
    .trim()
    .replace(/^[-–—:,.\s]+|[-–—:,.\s?!]+$/g, '')
    .replace(/^(?:o|a|os|as|no|na|em|de|do|da)\s+/i, '');

  cleaned = cleaned.replace(TRAILING_NOISE_REGEX, '').trim();
  cleaned = cleaned.replace(/[-–—:,.\s?!]+$/g, '').trim();

  // Limita a no máximo 6 palavras para não engolir frases inteiras
  const words = cleaned.split(/\s+/).filter(Boolean);
  if (words.length > 6) {
    cleaned = words.slice(0, 6).join(' ');
  }
  return cleaned;
}

function isValidPlaceCandidate(candidate: string): boolean {
  const norm = normalizePlaceText(candidate);
  if (norm.length < 3 || norm.length > 60) return false;
  if (NON_LOCATION_REPLIES.has(norm)) return false;
  if (/^\d+$/.test(norm)) return false;
  if (/^(r\$|rs)\s*\d/i.test(candidate.trim())) return false;
  if (/\b(?:aceita|troca|desconto|pix|cartao|cartão|dinheiro|preco|preço|menor\s+valor|minimo|mínimo|disponivel|disponível|anuncio|anúncio)\b/.test(norm)) {
    return false;
  }
  return /[a-z]/.test(norm);
}

export function extractCepFromText(text: string): string | null {
  const explicit = text.match(EXPLICIT_CEP_REGEX);
  if (explicit) return `${explicit[1]}${explicit[2]}`;

  const hyphen = text.match(HYPHENATED_CEP_REGEX);
  if (hyphen) return `${hyphen[1]}${hyphen[2]}`;

  const bare = text.match(BARE_CEP_REGEX);
  if (bare) {
    const digits = bare[1];
    // Evita confundir anos/zeros ou sequências triviais
    if (!/^(\d)\1{7}$/.test(digits)) {
      // Só aceita 8 dígitos puros se não parecer parte de telefone de 9-11 dígitos
      const idx = bare.index ?? 0;
      const surrounding = text.slice(Math.max(0, idx - 4), idx + bare[0].length + 4);
      if (!/\(\d{2}\)|\+55/.test(surrounding)) {
        return digits;
      }
    }
  }
  return null;
}

export function formatCep(cep: string): string {
  const digits = cep.replace(/\D/g, '').slice(0, 8);
  if (digits.length === 8) {
    return `${digits.slice(0, 5)}-${digits.slice(5)}`;
  }
  return digits;
}

export function findMatchingPlaceRuleInText(
  text: string,
  placeRules: DeliveryPlaceRule[]
): DeliveryPlaceRule | null {
  if (!text.trim() || placeRules.length === 0) return null;
  const normText = normalizePlaceText(text);
  if (!normText) return null;

  const candidates: Array<{ term: string; rule: DeliveryPlaceRule }> = [];
  for (const rule of placeRules) {
    const primary = normalizePlaceText(rule.placeName);
    if (primary.length >= 2) {
      candidates.push({ term: primary, rule });
    }
    for (const alias of rule.aliases) {
      const normAlias = normalizePlaceText(alias);
      if (normAlias.length >= 2) {
        candidates.push({ term: normAlias, rule });
      }
    }
  }

  // Prefere match mais longo/específico primeiro (ex.: "Vila Maria Alta" antes de "Vila Maria")
  candidates.sort((a, b) => b.term.length - a.term.length);

  for (const { term, rule } of candidates) {
    const rx = new RegExp(`(?:^|\\s)${escapeRegExp(term)}(?:$|\\s)`);
    if (rx.test(normText)) {
      return rule;
    }
  }
  return null;
}

function extractPlaceFromSingleMessage(text: string): string | null {
  for (const pattern of LOCATION_TRIGGER_PATTERNS) {
    const match = text.match(pattern);
    if (match?.[1]) {
      const candidate = cleanExtractedCandidate(match[1]);
      if (isValidPlaceCandidate(candidate)) {
        return candidate;
      }
    }
  }

  const zoneMatch = text.match(ZONE_REGEX);
  if (zoneMatch?.[1]) {
    return zoneMatch[1].trim();
  }

  return null;
}

function isShortLocationReply(text: string): string | null {
  const cleaned = cleanExtractedCandidate(text);
  const words = cleaned.split(/\s+/).filter(Boolean);
  if (words.length < 1 || words.length > 5) return null;
  if (!isValidPlaceCandidate(cleaned)) return null;
  return cleaned;
}

export function extractBuyerLocationSignal(
  messages: ChatMessage[],
  config: Pick<DeliveryGpsConfig, 'placeRules'>
): BuyerLocationSignal {
  const buyerMessages = messages.filter((m) => m.role === 'buyer' && m.text.trim().length > 0);
  if (buyerMessages.length === 0) {
    return { kind: 'none', isDeliveryContext: false };
  }

  const lastBuyer = buyerMessages[buyerMessages.length - 1];
  const isDeliveryContext = buyerMessages
    .slice(-4)
    .some((m) => DELIVERY_QUESTION_REGEX.test(m.text));

  // Percorre do mais recente ao mais antigo para priorizar localização atualizada do comprador
  for (let i = buyerMessages.length - 1; i >= Math.max(0, buyerMessages.length - 6); i--) {
    const msg = buyerMessages[i].text;

    const cep = extractCepFromText(msg);
    if (cep) {
      return {
        kind: 'cep',
        rawQuery: formatCep(cep),
        cep,
        isDeliveryContext: true,
        sourceMessageText: msg,
      };
    }

    const rule = findMatchingPlaceRuleInText(msg, config.placeRules);
    if (rule) {
      return {
        kind: 'place_rule',
        rawQuery: rule.placeName,
        matchedPlaceRule: rule,
        isDeliveryContext: true,
        sourceMessageText: msg,
      };
    }
  }

  // Checa se o vendedor perguntou bairro/CEP imediatamente antes da última mensagem do comprador
  const lastIdx = messages.length - 1;
  const lastMsg = messages[lastIdx];
  if (lastMsg?.role === 'buyer') {
    const prevSeller = [...messages.slice(0, lastIdx)].reverse().find((m) => m.role === 'seller');
    if (prevSeller && SELLER_ASKED_LOCATION_REGEX.test(prevSeller.text)) {
      const replyPlace = isShortLocationReply(lastMsg.text);
      if (replyPlace) {
        return {
          kind: 'reply_to_location_question',
          rawQuery: replyPlace,
          isDeliveryContext: true,
          sourceMessageText: lastMsg.text,
        };
      }
    }
  }

  // Busca por padrões explícitos de localização nas últimas mensagens do comprador
  for (let i = buyerMessages.length - 1; i >= Math.max(0, buyerMessages.length - 5); i--) {
    const msg = buyerMessages[i].text;
    const place = extractPlaceFromSingleMessage(msg);
    if (place) {
      return {
        kind: 'extracted_place',
        rawQuery: place,
        isDeliveryContext: isDeliveryContext || DELIVERY_QUESTION_REGEX.test(msg),
        sourceMessageText: msg,
      };
    }
  }

  if (DELIVERY_QUESTION_REGEX.test(lastBuyer.text)) {
    return {
      kind: 'delivery_asked_no_location',
      isDeliveryContext: true,
      sourceMessageText: lastBuyer.text,
    };
  }

  return { kind: 'none', isDeliveryContext: false };
}
