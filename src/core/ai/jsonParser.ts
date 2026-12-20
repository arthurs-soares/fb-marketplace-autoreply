import type { AIReplyDecision, MessageIntent } from '../../shared/types';

const VALID_ACTIONS = new Set(['reply', 'escalate', 'ignore']);
const VALID_INTENTS = new Set<MessageIntent>([
  'availability',
  'location_pickup',
  'delivery',
  'product_specs',
  'price_negotiation',
  'trade_offer',
  'schedule_meetup',
  'payment',
  'scam_or_spam',
  'other',
]);

export interface ParsedDecisionResult {
  decision: AIReplyDecision;
  strictValid: boolean;
  repaired: boolean;
}

function extractBalancedJsonObject(raw: string): string | null {
  const start = raw.indexOf('{');
  if (start === -1) return null;

  let depth = 0;
  let inString = false;
  let escaped = false;

  for (let i = start; i < raw.length; i++) {
    const ch = raw[i];
    if (inString) {
      if (escaped) {
        escaped = false;
      } else if (ch === '\\') {
        escaped = true;
      } else if (ch === '"') {
        inString = false;
      }
      continue;
    }

    if (ch === '"') {
      inString = true;
    } else if (ch === '{') {
      depth++;
    } else if (ch === '}') {
      depth--;
      if (depth === 0) {
        return raw.slice(start, i + 1);
      }
    }
  }
  return null;
}

function unescapePartialJsonString(raw: string): string {
  return raw
    .replace(/\\n/g, '\n')
    .replace(/\\r/g, '')
    .replace(/\\t/g, ' ')
    .replace(/\\"/g, '"')
    .replace(/\\\\/g, '\\')
    .trim();
}

/**
 * Recupera campos de um JSON truncado (ex.: cortado por max_tokens antes de fechar `}`).
 */
function tryRecoverTruncatedJson(candidate: string): Record<string, unknown> | null {
  if (!candidate.includes('{')) return null;

  const actionMatch = candidate.match(/"action"\s*:\s*"(reply|escalate|ignore)"/i);
  const confMatch = candidate.match(/"confidence"\s*:\s*([0-9]+(?:\.[0-9]+)?)/i);
  const intentMatch = candidate.match(/"intent"\s*:\s*"([a-z_]+)"/i);
  const replyNullMatch = candidate.match(/"replyText"\s*:\s*null/i);
  const replyStrMatch = candidate.match(/"replyText"\s*:\s*"((?:[^"\\]|\\.)*)(?:"|$)/);
  const replyMsgsMatch = candidate.match(/"replyMessages"\s*:\s*\[([\s\S]*?)(?:\]|$)/);
  const reasonMatch = candidate.match(/"reason"\s*:\s*"((?:[^"\\]|\\.)*)(?:"|$)/);

  const recoveredMessages = replyMsgsMatch
    ? Array.from(replyMsgsMatch[1].matchAll(/"((?:[^"\\]|\\.)+)(?:"|$)/g))
        .map((m) => unescapePartialJsonString(m[1]))
        .filter(Boolean)
    : [];

  if (!actionMatch && !replyStrMatch && recoveredMessages.length === 0) return null;

  const replyText = replyNullMatch
    ? null
    : replyStrMatch?.[1]
      ? unescapePartialJsonString(replyStrMatch[1])
      : recoveredMessages.length > 0
        ? recoveredMessages.join('\n')
        : null;

  return {
    action: actionMatch?.[1]?.toLowerCase() ?? (replyText ? 'reply' : 'escalate'),
    confidence: confMatch ? Number(confMatch[1]) : replyText ? 0.8 : 0,
    intent: intentMatch?.[1]?.toLowerCase() ?? 'other',
    replyText,
    replyMessages: recoveredMessages.length > 0 ? recoveredMessages : replyText ? [replyText] : [],
    reason: reasonMatch?.[1]
      ? unescapePartialJsonString(reasonMatch[1])
      : 'Resposta JSON parcialmente recuperada.',
    missingInfo: [],
  };
}

const MAX_REPLY_BUBBLES = 3;

function normalizeReplyMessagesList(raw: unknown, fallbackText: string | null): string[] {
  const cleaned = Array.isArray(raw)
    ? raw
        .filter((v): v is string => typeof v === 'string')
        .map((s) => s.trim())
        .filter((s) => s.length > 0)
    : [];

  if (cleaned.length === 0) {
    return fallbackText ? [fallbackText] : [];
  }
  if (cleaned.length <= MAX_REPLY_BUBBLES) {
    return cleaned;
  }
  // Preserva todo o conteúdo unindo excedentes na 3ª bolha para nunca perder informação
  return [
    cleaned[0],
    cleaned[1],
    cleaned.slice(2).join(' ').trim(),
  ];
}

function normalizeParsedObject(obj: Record<string, unknown>): AIReplyDecision {
  const rawAction = typeof obj.action === 'string' ? obj.action.toLowerCase().trim() : 'escalate';
  const action: AIReplyDecision['action'] = VALID_ACTIONS.has(rawAction)
    ? (rawAction as AIReplyDecision['action'])
    : 'escalate';

  const rawConf = typeof obj.confidence === 'number' ? obj.confidence : Number(obj.confidence);
  const confidence = Number.isFinite(rawConf) ? Math.min(1, Math.max(0, rawConf)) : 0;

  const rawIntent = typeof obj.intent === 'string' ? obj.intent.toLowerCase().trim() : 'other';
  const intent: MessageIntent = VALID_INTENTS.has(rawIntent as MessageIntent)
    ? (rawIntent as MessageIntent)
    : 'other';

  const rawReplyText =
    typeof obj.replyText === 'string' && obj.replyText.trim().length > 0
      ? obj.replyText.trim()
      : null;

  const replyMessages =
    action === 'ignore' && !rawReplyText
      ? []
      : normalizeReplyMessagesList(obj.replyMessages, rawReplyText);

  const replyText =
    rawReplyText ?? (replyMessages.length > 0 ? replyMessages.join('\n') : null);

  const reason =
    typeof obj.reason === 'string' && obj.reason.trim().length > 0
      ? obj.reason.trim()
      : 'Sem justificativa informada pelo modelo.';

  const missingInfo = Array.isArray(obj.missingInfo)
    ? obj.missingInfo.filter((v): v is string => typeof v === 'string' && v.trim().length > 0)
    : [];

  return {
    action,
    confidence,
    intent,
    replyText,
    replyMessages,
    reason,
    missingInfo,
  };
}

function looksLikePlainChatReply(text: string): boolean {
  const trimmed = text.trim();
  if (trimmed.length < 3 || trimmed.length > 500) return false;
  if (trimmed.includes('{') || trimmed.includes('}') || trimmed.includes('```')) return false;
  if (/^(error|erro|desculpe, como uma ia|as an ai)/i.test(trimmed)) return false;
  return true;
}

export function parseDecisionDetailed(rawText: string): ParsedDecisionResult {
  const trimmed = rawText.trim();
  if (!trimmed) {
    return {
      strictValid: false,
      repaired: false,
      decision: {
        action: 'escalate',
        confidence: 0,
        intent: 'other',
        replyText: null,
        reason: 'A IA retornou uma resposta vazia.',
        missingInfo: ['Tentar outro modelo ou revisar manualmente'],
      },
    };
  }

  const fencedMatch = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = fencedMatch ? fencedMatch[1].trim() : trimmed;

  let parsed: unknown = null;
  let strictValid = false;
  let repaired = false;

  try {
    parsed = JSON.parse(candidate);
    strictValid = true;
  } catch {
    const extracted = extractBalancedJsonObject(candidate);
    if (extracted) {
      try {
        parsed = JSON.parse(extracted);
        strictValid = true;
      } catch {
        parsed = null;
      }
    }

    if (!parsed) {
      const recovered = tryRecoverTruncatedJson(candidate);
      if (recovered) {
        parsed = recovered;
        repaired = true;
      }
    }
  }

  if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
    return {
      strictValid,
      repaired,
      decision: normalizeParsedObject(parsed as Record<string, unknown>),
    };
  }

  // Fallback amigável: modelo retornou texto simples em vez de JSON -> aproveita como rascunho
  const plainDraft = looksLikePlainChatReply(candidate)
    ? candidate.replace(/^["']|["']$/g, '').trim()
    : null;

  return {
    strictValid: false,
    repaired: false,
    decision: {
      action: 'escalate',
      confidence: 0,
      intent: 'other',
      replyText: plainDraft,
      replyMessages: plainDraft ? [plainDraft] : [],
      reason: plainDraft
        ? 'A IA respondeu em texto simples (sem JSON estruturado); rascunho preenchido para revisão.'
        : 'A IA retornou texto fora do formato JSON esperado.',
      missingInfo: ['Revisar resposta manualmente'],
    },
  };
}

export function parseDecisionJson(rawText: string): AIReplyDecision {
  return parseDecisionDetailed(rawText).decision;
}
