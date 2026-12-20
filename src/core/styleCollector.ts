import { fastStableHash } from '../shared/hash';
import type {
  MessageOriginAuthor,
  MessageOriginRecord,
  ReviewQueueItem,
  SellerStyleSample,
  StyleSampleSource,
  ThreadSnapshot,
} from '../shared/types';

const MAX_BUYER_CHARS = 260;
const MAX_SELLER_CHARS = 420;
const MAX_IDENTICAL_SELLER_REPLIES = 2;
const GLOBAL_AI_TEXT_MIN_LENGTH = 20;

const MEDIA_PLACEHOLDERS = new Set(['[anexo de mídia]', '[mídia recebida]']);

const URL_REGEX = /(?:https?:\/\/|www\.)\S+/gi;
const EMAIL_REGEX = /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g;
const UUID_REGEX = /\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi;
const CPF_FORMATTED_REGEX = /\b\d{3}\.\d{3}\.\d{3}-\d{2}\b/g;
const CEP_REGEX = /\b\d{5}-\d{3}\b/g;
const PHONE_BR_REGEX =
  /(?:\+?55[\s.-]*)?(?:\(?\d{2}\)?[\s.-]*)?(?:9[\s.-]?\d{4}|\d{4})[-\s.]\d{4}\b/g;
const LONG_DIGIT_ID_REGEX = /\b\d{10,14}\b/g;

export function normalizeForStyleHash(text: string): string {
  return text
    .normalize('NFKC')
    .replace(/[\u200B-\u200D\uFEFF]/g, '')
    .replace(/[“”]/g, '"')
    .replace(/[‘’]/g, "'")
    .replace(/[–—]/g, '-')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}

export function buildExtensionSentKey(threadId: string, text: string): string {
  return fastStableHash(`${threadId}|seller|${normalizeForStyleHash(text)}`);
}

export function buildGlobalTextHash(text: string): string {
  return fastStableHash(`text|${normalizeForStyleHash(text)}`);
}

export function isAiOriginAuthor(author: MessageOriginAuthor): boolean {
  return author === 'ai_auto' || author === 'ai_draft_approved';
}

export function createMessageOriginRecord(params: {
  threadId: string;
  buyerName?: string;
  listingTitle?: string;
  author: MessageOriginAuthor;
  text: string;
  timestamp?: number;
}): MessageOriginRecord {
  const now = params.timestamp ?? Date.now();
  const threadTextKey = buildExtensionSentKey(params.threadId, params.text);
  const textHash = buildGlobalTextHash(params.text);
  const isAi = isAiOriginAuthor(params.author);
  const id = fastStableHash(`${isAi ? 'ai' : 'seller'}|${threadTextKey}|${params.author}`);

  return {
    id,
    threadId: params.threadId,
    buyerName: (params.buyerName ?? '').trim() || 'Comprador',
    listingTitle: (params.listingTitle ?? '').trim() || 'Anúncio Marketplace',
    author: params.author,
    textHash,
    threadTextKey,
    textPreview: sanitizeStyleText(params.text).slice(0, 180),
    usedForStyle: !isAi,
    timestamp: now,
  };
}

export function upsertMessageOrigins(
  existing: MessageOriginRecord[],
  incoming: MessageOriginRecord[],
  maxRecords = 1000
): MessageOriginRecord[] {
  const byId = new Map<string, MessageOriginRecord>();
  const aiThreadTextKeys = new Set<string>();
  for (const item of existing) {
    byId.set(item.id, item);
    if (isAiOriginAuthor(item.author)) {
      aiThreadTextKeys.add(item.threadTextKey);
    }
  }
  for (const item of incoming) {
    // Nunca permite que um registro manual sobrescreva uma mensagem já registrada como enviada pela IA
    const isAi = isAiOriginAuthor(item.author);
    if (!isAi && aiThreadTextKeys.has(item.threadTextKey)) {
      continue;
    }
    byId.set(item.id, item);
    if (isAi) {
      aiThreadTextKeys.add(item.threadTextKey);
    }
  }
  return Array.from(byId.values())
    .sort((a, b) => b.timestamp - a.timestamp)
    .slice(0, maxRecords);
}

/**
 * Proteção em 4 camadas para garantir que a IA NUNCA estude mensagens geradas/enviadas por ela:
 * 1. Hash exato (threadId + texto normalizado) em extensionSentHashes ou messageOrigins (ai_auto / ai_draft_approved)
 * 2. Match entre URLs diferentes (/marketplace/inbox vs /messages/t/...) pelo mesmo comprador ou anúncio + texto
 * 3. Match global pelo hash do texto normalizado para mensagens distintivas da IA (>= 20 chars)
 * 4. Match linha a linha (quando várias bolhas da IA forem agrupadas ou separadas pelo DOM)
 */
export function isAiOriginatedMessage(params: {
  threadId: string;
  buyerName?: string;
  listingTitle?: string;
  text: string;
  extensionSentHashes: Record<string, number>;
  messageOrigins?: MessageOriginRecord[];
}): boolean {
  const normalized = normalizeForStyleHash(params.text);
  if (!normalized) return false;

  const threadKey = buildExtensionSentKey(params.threadId, params.text);
  if (params.extensionSentHashes[threadKey]) {
    return true;
  }

  const origins = params.messageOrigins ?? [];
  if (origins.length === 0) return false;

  const textHash = buildGlobalTextHash(params.text);
  const normBuyer = normalizeForStyleHash(params.buyerName ?? '');
  const normListing = normalizeForStyleHash(params.listingTitle ?? '');

  for (const rec of origins) {
    if (!isAiOriginAuthor(rec.author)) continue;

    // Camada 1: mesma thread + mesmo texto
    if (rec.threadTextKey === threadKey) return true;

    // Camada 2: URL mudou (/marketplace/inbox vs /messages/t/), mas é mesmo texto + mesmo comprador/anúncio
    if (rec.textHash === textHash) {
      if (normalized.length >= GLOBAL_AI_TEXT_MIN_LENGTH) {
        // Camada 3: frase distintiva da IA (>= 20 chars) — bloqueia em qualquer conversa/URL
        return true;
      }
      const recBuyer = normalizeForStyleHash(rec.buyerName);
      const recListing = normalizeForStyleHash(rec.listingTitle);
      if (
        (normBuyer && normBuyer !== 'comprador' && recBuyer === normBuyer) ||
        (normListing && normListing !== 'anúncio marketplace' && recListing === normListing)
      ) {
        return true;
      }
    }
  }

  return false;
}

/**
 * Verifica autoria da IA no texto inteiro e, se houver múltiplas linhas, linha a linha.
 */
export function isAiOriginatedTextOrLines(params: {
  threadId: string;
  buyerName?: string;
  listingTitle?: string;
  text: string;
  extensionSentHashes: Record<string, number>;
  messageOrigins?: MessageOriginRecord[];
}): boolean {
  if (isAiOriginatedMessage(params)) return true;
  const lines = params.text
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean);
  return (
    lines.length > 1 &&
    lines.every((line) => isAiOriginatedMessage({ ...params, text: line }))
  );
}

/**
 * Filtra defensivamente qualquer amostra cujo texto corresponda a uma mensagem enviada pela IA.
 */
export function filterOutAiSamples(
  samples: SellerStyleSample[],
  extensionSentHashes: Record<string, number>,
  messageOrigins: MessageOriginRecord[]
): SellerStyleSample[] {
  return samples.filter((sample) => {
    // Edições humanas explícitas na Revisão e exemplos manuais são sempre autoria humana
    if (sample.source === 'review_edit' || sample.source === 'manual') {
      return true;
    }
    return !isAiOriginatedTextOrLines({
      threadId: sample.threadId,
      text: sample.sellerReply,
      extensionSentHashes,
      messageOrigins,
    });
  });
}

/**
 * Mascara dados pessoais sensíveis (CPF, Pix, telefone/WhatsApp, e-mail, CEP, URLs)
 * antes de salvar amostras no storage ou enviar para o provedor de IA.
 */
export function sanitizeStyleText(text: string): string {
  return text
    .replace(/\u200B/g, '')
    .replace(/<\/?(?:buyer_conversation|style_reference_only)>/gi, '')
    .replace(URL_REGEX, '[LINK]')
    .replace(EMAIL_REGEX, '[EMAIL]')
    .replace(UUID_REGEX, '[CHAVE_PIX]')
    .replace(CPF_FORMATTED_REGEX, '[CPF]')
    .replace(CEP_REGEX, '[CEP]')
    .replace(PHONE_BR_REGEX, '[TELEFONE]')
    .replace(LONG_DIGIT_ID_REGEX, '[NUMERO]')
    .replace(/[ \t]+/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

export function isSubstanceMessage(text: string): boolean {
  const clean = text.trim();
  if (clean.length < 2) return false;
  if (MEDIA_PLACEHOLDERS.has(clean.toLowerCase())) return false;
  // Precisa conter ao menos 1 letra ou número (não apenas pontuação isolada)
  return /[\p{L}\p{N}]/u.test(clean);
}

interface GroupedTurn {
  role: 'buyer' | 'seller';
  texts: string[];
}

function groupConsecutiveTurns(snapshot: ThreadSnapshot): GroupedTurn[] {
  const turns: GroupedTurn[] = [];
  for (const msg of snapshot.messages) {
    const raw = msg.text.trim();
    if (!raw || MEDIA_PLACEHOLDERS.has(raw.toLowerCase())) continue;

    const last = turns[turns.length - 1];
    if (last && last.role === msg.role) {
      last.texts.push(raw);
    } else {
      turns.push({ role: msg.role, texts: [raw] });
    }
  }
  return turns;
}

/**
 * Extrai pares reais (comprador -> vendedor) de um snapshot do Marketplace,
 * descartando mensagens enviadas pela própria extensão (anti-loop).
 */
export function extractSellerSamplesFromSnapshot(
  snapshot: ThreadSnapshot,
  extensionSentHashes: Record<string, number>,
  source: 'passive_chat' | 'inbox_scan',
  now = Date.now(),
  messageOrigins: MessageOriginRecord[] = []
): SellerStyleSample[] {
  if (!snapshot.isMarketplace || snapshot.messages.length === 0) return [];

  const turns = groupConsecutiveTurns(snapshot);
  const samples: SellerStyleSample[] = [];

  const isAlreadySavedReviewEdit = (text: string): boolean => {
    const key = buildExtensionSentKey(snapshot.threadId, text);
    return messageOrigins.some(
      (rec) => rec.author === 'seller_edited' && rec.threadTextKey === key
    );
  };

  for (let i = 0; i < turns.length; i++) {
    const turn = turns[i];
    if (turn.role !== 'seller') continue;

    // Ignora turnos inteiros enviados pela própria IA (proteção em 4 camadas)
    const joinedRaw = turn.texts.join('\n').trim();
    if (
      isAiOriginatedMessage({
        threadId: snapshot.threadId,
        buyerName: snapshot.buyerName,
        listingTitle: snapshot.listingTitle,
        text: joinedRaw,
        extensionSentHashes,
        messageOrigins,
      }) ||
      isAlreadySavedReviewEdit(joinedRaw)
    ) {
      continue;
    }

    // Filtra bolha por bolha (se a IA mandou bolha 1 e o vendedor complementou na bolha 2, pega só a do vendedor!)
    const humanTexts = turn.texts.filter(
      (txt) =>
        !isAiOriginatedMessage({
          threadId: snapshot.threadId,
          buyerName: snapshot.buyerName,
          listingTitle: snapshot.listingTitle,
          text: txt,
          extensionSentHashes,
          messageOrigins,
        }) && !isAlreadySavedReviewEdit(txt)
    );
    if (humanTexts.length === 0) continue;

    const sanitizedSeller = sanitizeStyleText(humanTexts.join('\n')).slice(0, MAX_SELLER_CHARS).trim();
    if (!isSubstanceMessage(sanitizedSeller)) continue;

    const prevTurn = i > 0 ? turns[i - 1] : null;
    const rawBuyer =
      prevTurn && prevTurn.role === 'buyer'
        ? prevTurn.texts.slice(-2).join('\n')
        : '';
    const sanitizedBuyer = rawBuyer
      ? sanitizeStyleText(rawBuyer).slice(0, MAX_BUYER_CHARS).trim()
      : '';

    const id = fastStableHash(
      `sample|${snapshot.threadId}|${normalizeForStyleHash(sanitizedBuyer)}|${normalizeForStyleHash(sanitizedSeller)}`
    );

    samples.push({
      id,
      threadId: snapshot.threadId,
      source,
      buyerMessage: sanitizedBuyer,
      sellerReply: sanitizedSeller,
      wasMultiBubble: humanTexts.length > 1,
      capturedAt: now,
    });
  }

  return samples;
}

/**
 * Cria uma amostra de altíssimo sinal quando o vendedor edita o rascunho da IA na Fila de Revisão.
 * Se o vendedor enviou o texto idêntico ao da IA sem alterar nada, retorna null (evita reforço artificial).
 */
export function createSampleFromReviewEdit(
  item: Pick<ReviewQueueItem, 'threadId' | 'lastBuyerMessage' | 'suggestedReply'>,
  editedText: string,
  now = Date.now()
): SellerStyleSample | null {
  const cleanEdited = editedText.trim();
  if (!isSubstanceMessage(cleanEdited)) return null;

  const normSuggested = normalizeForStyleHash(item.suggestedReply ?? '');
  const normEdited = normalizeForStyleHash(cleanEdited);

  // Sem alteração real em relação ao rascunho gerado pela IA
  if (normSuggested.length > 0 && normSuggested === normEdited) {
    return null;
  }

  const sanitizedBuyer = sanitizeStyleText(item.lastBuyerMessage ?? '')
    .slice(0, MAX_BUYER_CHARS)
    .trim();
  const sanitizedSeller = sanitizeStyleText(cleanEdited).slice(0, MAX_SELLER_CHARS).trim();
  if (!isSubstanceMessage(sanitizedSeller)) return null;

  const sanitizedDraft = item.suggestedReply?.trim()
    ? sanitizeStyleText(item.suggestedReply).slice(0, MAX_SELLER_CHARS).trim()
    : undefined;

  const id = fastStableHash(
    `review_edit|${item.threadId}|${normalizeForStyleHash(sanitizedBuyer)}|${normalizeForStyleHash(sanitizedSeller)}`
  );

  return {
    id,
    threadId: item.threadId,
    source: 'review_edit',
    buyerMessage: sanitizedBuyer,
    sellerReply: sanitizedSeller,
    originalAiDraft: sanitizedDraft,
    wasMultiBubble: false,
    capturedAt: now,
  };
}

export function createManualStyleSample(
  buyerMessage: string,
  sellerReply: string,
  now = Date.now()
): SellerStyleSample | null {
  const sanitizedSeller = sanitizeStyleText(sellerReply).slice(0, MAX_SELLER_CHARS).trim();
  if (!isSubstanceMessage(sanitizedSeller)) return null;

  const sanitizedBuyer = sanitizeStyleText(buyerMessage).slice(0, MAX_BUYER_CHARS).trim();
  const id = fastStableHash(
    `manual|${normalizeForStyleHash(sanitizedBuyer)}|${normalizeForStyleHash(sanitizedSeller)}`
  );

  return {
    id,
    threadId: 'manual',
    source: 'manual',
    buyerMessage: sanitizedBuyer,
    sellerReply: sanitizedSeller,
    wasMultiBubble: false,
    capturedAt: now,
  };
}

function sourcePriority(source: StyleSampleSource): number {
  if (source === 'review_edit') return 3;
  if (source === 'manual') return 2;
  return 1;
}

/**
 * Mescla novas amostras no corpus existente com deduplicação idempotente,
 * limite de repetições idênticas e retenção prioritária de edições humanas.
 */
export function mergeStyleSamples(
  existing: SellerStyleSample[],
  incoming: SellerStyleSample[],
  maxSamples = 100
): { samples: SellerStyleSample[]; addedCount: number } {
  const byId = new Map<string, SellerStyleSample>();
  const replyCounts = new Map<string, number>();

  for (const s of existing) {
    byId.set(s.id, s);
    const key = normalizeForStyleHash(s.sellerReply);
    replyCounts.set(key, (replyCounts.get(key) ?? 0) + 1);
  }

  let addedCount = 0;

  for (const sample of incoming) {
    const prev = byId.get(sample.id);
    if (prev) {
      // Se já existe mas a nova entrada tem prioridade maior (ex: review_edit), atualiza
      if (sourcePriority(sample.source) > sourcePriority(prev.source)) {
        byId.set(sample.id, sample);
      }
      continue;
    }

    const replyKey = normalizeForStyleHash(sample.sellerReply);
    const count = replyCounts.get(replyKey) ?? 0;
    const isHighPriority = sample.source === 'review_edit' || sample.source === 'manual';

    if (!isHighPriority && count >= MAX_IDENTICAL_SELLER_REPLIES) {
      continue;
    }

    byId.set(sample.id, sample);
    replyCounts.set(replyKey, count + 1);
    addedCount++;
  }

  let merged = Array.from(byId.values());

  if (merged.length > maxSamples) {
    // Mantém prioritariamente review_edit/manual e depois as mais recentes
    merged.sort((a, b) => {
      const pDiff = sourcePriority(b.source) - sourcePriority(a.source);
      if (pDiff !== 0) return pDiff;
      return b.capturedAt - a.capturedAt;
    });
    merged = merged.slice(0, maxSamples);
  }

  // Ordenação final de exibição: mais recente primeiro
  merged.sort((a, b) => b.capturedAt - a.capturedAt);

  return { samples: merged, addedCount };
}
