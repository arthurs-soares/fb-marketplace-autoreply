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

export function stripThinkBlocks(raw: string): string {
  return raw.replace(/<think>[\s\S]*?<\/think>/gi, '').trim();
}

export function extractBalancedJsonObject(raw: string): string | null {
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

export function unescapePartialJsonString(raw: string): string {
  return raw
    .replace(/\\n/g, '\n')
    .replace(/\\r/g, '')
    .replace(/\\t/g, ' ')
    .replace(/\\"/g, '"')
    .replace(/\\\\/g, '\\')
    .trim();
}

/**
 * Escapa quebras de linha/tabs crus dentro de strings JSON e remove vírgulas extras antes de } ou ].
 */
export function sanitizeJsonText(raw: string): string {
  const noThink = stripThinkBlocks(raw);
  let out = '';
  let inString = false;
  let escaped = false;

  for (let i = 0; i < noThink.length; i++) {
    const ch = noThink[i];
    if (inString) {
      if (escaped) {
        escaped = false;
        out += ch;
        continue;
      }
      if (ch === '\\') {
        escaped = true;
        out += ch;
        continue;
      }
      if (ch === '"') {
        inString = false;
        out += ch;
        continue;
      }
      if (ch === '\n') {
        out += '\\n';
        continue;
      }
      if (ch === '\r') continue;
      if (ch === '\t') {
        out += '\\t';
        continue;
      }
      out += ch;
    } else {
      if (ch === '"') inString = true;
      out += ch;
    }
  }

  return out.replace(/,\s*([}\]])/g, '$1').trim();
}

export function parseLlmJsonObject(rawText: string): {
  obj: Record<string, unknown> | null;
  candidate: string;
  rawCandidate: string;
  noThink: string;
} {
  const noThink = stripThinkBlocks(rawText);
  const fencedMatch = noThink.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const rawCandidate = (fencedMatch ? fencedMatch[1] : noThink).trim();
  const candidate = sanitizeJsonText(rawCandidate);

  let parsed: unknown = null;
  try {
    parsed = JSON.parse(candidate);
  } catch {
    const balanced = extractBalancedJsonObject(candidate);
    if (balanced) {
      try {
        parsed = JSON.parse(sanitizeJsonText(balanced));
      } catch {
        parsed = null;
      }
    }
  }

  const obj =
    parsed && typeof parsed === 'object' && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : null;

  return { obj, candidate, rawCandidate, noThink };
}

export function dedupeStringList(
  raw: unknown,
  maxItems = 30,
  maxLen = 220,
  minLen = 1
): string[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of raw) {
    if (typeof item !== 'string') continue;
    const clean = item.trim().slice(0, maxLen);
    if (clean.length < minLen) continue;
    const key = clean.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(clean);
    if (out.length >= maxItems) break;
  }
  return out;
}

export function capReplyBubbles(messages: string[], maxBubbles = 3, joiner = ' '): string[] {
  const cleaned = messages.map((s) => s.trim()).filter(Boolean);
  if (cleaned.length <= maxBubbles) return cleaned;
  return [
    ...cleaned.slice(0, maxBubbles - 1),
    cleaned.slice(maxBubbles - 1).join(joiner).trim(),
  ];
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
    ? raw.filter((v): v is string => typeof v === 'string').map((s) => s.trim()).filter(Boolean)
    : [];

  if (cleaned.length === 0) {
    return fallbackText ? [fallbackText] : [];
  }
  // Preserva todo o conteúdo unindo excedentes na 3ª bolha para nunca perder informação
  return capReplyBubbles(cleaned, MAX_REPLY_BUBBLES, ' ');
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

  const { obj: parsedStrict, candidate, rawCandidate } = parseLlmJsonObject(trimmed);
  let parsed: Record<string, unknown> | null = parsedStrict;
  let strictValid = Boolean(parsedStrict);
  let repaired = false;

  if (!parsed) {
    const recovered = tryRecoverTruncatedJson(rawCandidate);
    if (recovered) {
      parsed = recovered;
      repaired = true;
    }
  }

  if (parsed) {
    return {
      strictValid,
      repaired,
      decision: normalizeParsedObject(parsed),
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
