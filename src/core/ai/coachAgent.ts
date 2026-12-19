import { createEmptyStyleProfile } from '../../shared/defaults';
import type {
  AutomationRules,
  CoachAppliedChange,
  CoachChatMessage,
  CoachProductUndoEntry,
  CoachUndoSnapshot,
  ExtensionStorageState,
  MinPricePolicy,
  ProductItem,
  ProductStatus,
  SellerProfile,
  SellerStyleProfile,
  SellerStyleSituationalPatterns,
  SellerStyleWritingMechanics,
  SplitMessagesMode,
  ToneOfVoice,
} from '../../shared/types';
import { getBrasiliaTimeContext, type BuiltPrompt, type ConversationTurn } from './promptBuilder';
import { generateStructuredJson } from './provider';
import { hasMeaningfulStyleProfile } from './styleAnalyzer';

export type CoachOperationType =
  | 'style_set_summary'
  | 'style_set_mechanics'
  | 'style_update_list'
  | 'style_set_situation'
  | 'style_update_custom_notes'
  | 'style_add_example'
  | 'style_remove_example'
  | 'style_set_setting'
  | 'profile_set_field'
  | 'rules_set_field'
  | 'product_set_field'
  | 'product_upsert_faq'
  | 'product_remove_faq';

export type CoachOperationMode = 'replace' | 'append' | 'add' | 'remove' | 'clear';

export interface CoachOperation {
  op: CoachOperationType;
  targetField: string;
  mode: CoachOperationMode;
  stringValue?: string;
  booleanValue?: boolean | null;
  numberValue?: number | null;
  stringList?: string[];
  productRef?: string;
  faqQuestion?: string;
  faqAnswer?: string;
  exampleSituation?: string;
  exampleBuyer?: string;
  exampleSeller?: string;
}

export interface CoachTurnResult {
  reply: string;
  operations: CoachOperation[];
  usage?: {
    promptTokens?: number;
    completionTokens?: number;
    totalTokens?: number;
  };
}

export interface ApplyCoachOperationsResult {
  appliedChanges: CoachAppliedChange[];
  skippedNotes: string[];
  undoSnapshot: CoachUndoSnapshot | null;
}

const VALID_OPS = new Set<CoachOperationType>([
  'style_set_summary',
  'style_set_mechanics',
  'style_update_list',
  'style_set_situation',
  'style_update_custom_notes',
  'style_add_example',
  'style_remove_example',
  'style_set_setting',
  'profile_set_field',
  'rules_set_field',
  'product_set_field',
  'product_upsert_faq',
  'product_remove_faq',
]);

const VALID_MODES = new Set<CoachOperationMode>(['replace', 'append', 'add', 'remove', 'clear']);

export const COACH_OPENROUTER_SCHEMA = {
  name: 'marketplace_coach_response',
  strict: true,
  schema: {
    type: 'object',
    additionalProperties: false,
    properties: {
      reply: { type: 'string' },
      operations: {
        type: 'array',
        items: {
          type: 'object',
          additionalProperties: false,
          properties: {
            op: { type: 'string', enum: Array.from(VALID_OPS) },
            targetField: { type: 'string' },
            mode: { type: 'string', enum: Array.from(VALID_MODES) },
            stringValue: { type: 'string' },
            booleanValue: { type: ['boolean', 'null'] },
            numberValue: { type: ['number', 'null'] },
            stringList: { type: 'array', items: { type: 'string' } },
            productRef: { type: 'string' },
            faqQuestion: { type: 'string' },
            faqAnswer: { type: 'string' },
            exampleSituation: { type: 'string' },
            exampleBuyer: { type: 'string' },
            exampleSeller: { type: 'string' },
          },
          required: [
            'op',
            'targetField',
            'mode',
            'stringValue',
            'booleanValue',
            'numberValue',
            'stringList',
            'productRef',
            'faqQuestion',
            'faqAnswer',
            'exampleSituation',
            'exampleBuyer',
            'exampleSeller',
          ],
        },
      },
    },
    required: ['reply', 'operations'],
  },
};

export const COACH_GEMINI_SCHEMA = {
  type: 'OBJECT',
  properties: {
    reply: { type: 'STRING' },
    operations: {
      type: 'ARRAY',
      items: {
        type: 'OBJECT',
        properties: {
          op: { type: 'STRING', enum: Array.from(VALID_OPS) },
          targetField: { type: 'STRING' },
          mode: { type: 'STRING', enum: Array.from(VALID_MODES) },
          stringValue: { type: 'STRING' },
          booleanValue: { type: 'BOOLEAN', nullable: true },
          numberValue: { type: 'NUMBER', nullable: true },
          stringList: { type: 'ARRAY', items: { type: 'STRING' } },
          productRef: { type: 'STRING' },
          faqQuestion: { type: 'STRING' },
          faqAnswer: { type: 'STRING' },
          exampleSituation: { type: 'STRING' },
          exampleBuyer: { type: 'STRING' },
          exampleSeller: { type: 'STRING' },
        },
        required: ['op', 'targetField', 'mode'],
      },
    },
  },
  required: ['reply', 'operations'],
};

function clipText(raw: string | undefined, maxLen: number): string {
  if (!raw) return '';
  const clean = raw.replace(/\s+/g, ' ').trim();
  if (clean.length <= maxLen) return clean;
  return `${clean.slice(0, maxLen - 1)}…`;
}

function summarizeProductsForPrompt(products: ProductItem[]): string {
  if (products.length === 0) return 'Nenhum produto cadastrado no catálogo.';

  const lines: string[] = [];
  let budget = 3500;
  for (const p of products.slice(0, 25)) {
    const faqsPreview = p.faqs
      .slice(0, 5)
      .map((f) => `P: "${clipText(f.question, 60)}" -> R: "${clipText(f.answer, 90)}"`)
      .join(' | ');
    const block = [
      `- [${p.id}] "${p.title}" (status=${p.status}, preço=${p.listedPrice ?? 'n/d'}, mínimo=${p.minPrice ?? 'n/d'}, política=${p.minPricePolicy})`,
      `  keywords=[${p.matchKeywords.join(', ')}]`,
      p.pickupOverride ? `  retiradaOverride="${clipText(p.pickupOverride, 120)}"` : '',
      p.deliveryOverride ? `  entregaOverride="${clipText(p.deliveryOverride, 120)}"` : '',
      `  descrição="${clipText(p.description, 220)}"`,
      faqsPreview ? `  FAQs: ${faqsPreview}` : '  FAQs: nenhuma',
    ]
      .filter(Boolean)
      .join('\n');

    if (budget - block.length < 0 && lines.length > 0) {
      lines.push(`... (+${products.length - lines.length} produtos omitidos para economia de contexto)`);
      break;
    }
    budget -= block.length;
    lines.push(block);
  }
  return lines.join('\n');
}

function summarizeRecentActivity(state: ExtensionStorageState): string {
  const recentLogs = state.activityLogs
    .filter((l) => l.type === 'auto_replied' || l.type === 'manual_replied' || l.type === 'escalated')
    .slice(0, 6);

  const pendingReviews = state.reviewQueue.filter((r) => r.status === 'pending').slice(0, 4);

  const parts: string[] = [];
  if (recentLogs.length > 0) {
    parts.push('Últimas respostas/revisões registradas:');
    for (const log of recentLogs) {
      parts.push(
        `- [${log.type}] ${log.buyerName ?? 'Cliente'} (${log.listingTitle ?? 'Anúncio'}): ${log.summary}${log.detail ? ` — ${clipText(log.detail, 180)}` : ''}`
      );
    }
  }
  if (pendingReviews.length > 0) {
    parts.push('Itens atualmente pendentes na Fila de Revisão:');
    for (const r of pendingReviews) {
      parts.push(
        `- ${r.buyerName} (${r.listingTitle}): comprou/perguntou "${clipText(r.lastBuyerMessage, 100)}" | rascunho="${clipText(r.suggestedReply, 120)}" | motivo="${clipText(r.reason, 90)}"`
      );
    }
  }
  return parts.length > 0 ? parts.join('\n') : 'Nenhuma resposta recente registrada ainda.';
}

function buildCoachHistory(messages: CoachChatMessage[]): ConversationTurn[] {
  return messages.slice(-12).map((m) => {
    if (m.role === 'user') {
      return { role: 'user', content: clipText(m.content, 1200) };
    }
    const changesNote =
      m.appliedChanges && m.appliedChanges.length > 0
        ? `\n[Alterações aplicadas: ${m.appliedChanges.map((c) => `${c.label}: ${c.summary}`).join('; ')}${m.undone ? ' (DESFEITAS pelo usuário)' : ''}]`
        : '';
    return {
      role: 'assistant',
      content: `${clipText(m.content, 1200)}${changesNote}`,
    };
  });
}

export function buildCoachPrompt(state: ExtensionStorageState, userMessage: string): BuiltPrompt {
  const sl = state.styleLearning;
  const profile = sl.profile;
  const hasStyle = hasMeaningfulStyleProfile(profile);

  const styleJson = profile
    ? JSON.stringify(
        {
          summary: profile.summary,
          greetings: profile.greetings,
          closings: profile.closings,
          vocabularyAndSlang: profile.vocabularyAndSlang,
          avoidPhrases: profile.avoidPhrases,
          writingMechanics: profile.writingMechanics,
          situationalPatterns: profile.situationalPatterns,
          styleGuidelines: profile.styleGuidelines,
          fewShotExamples: profile.fewShotExamples.map((e) => ({
            situation: e.situation,
            buyerMessage: e.buyerMessage,
            sellerReply: e.sellerReply,
          })),
          customNotes: profile.customNotes,
        },
        null,
        2
      )
    : 'null (nenhum perfil de estilo criado ainda — qualquer ajuste de estilo inicializará automaticamente um perfil novo com applyToReplies=true)';

  const systemPrompt = [
    'Você é o Assistente de Autoajuste da extensão "Marketplace AutoReply AI" conversando diretamente com o vendedor dono da loja.',
    'O vendedor conversa com você para:',
    '- Apontar padrões indesejados ou desejados na forma como a extensão responde compradores e pedir que você ajuste seu comportamento na hora;',
    '- Alterar regras do Perfil do Vendedor, Estilo & Voz, Automação ou FAQs/descrições de Produtos;',
    '- Tirar dúvidas sobre como você está configurado agora ou pedir dicas.',
    '',
    'REGRAS DE COMUNICAÇÃO E EXECUÇÃO:',
    '1. Responda sempre em português do Brasil (PT-BR), de forma clara, direta, amigável e transparente.',
    '2. Quando o vendedor pedir qualquer mudança de comportamento, estilo, perfil, regra ou produto, você DEVE emitir as `operations` exatas no JSON para aplicar a alteração imediatamente, e explicar em `reply` exatamente o que mudou.',
    '3. Quando o vendedor apenas fizer uma pergunta, pedir resumo ou conversar sem pedir alteração, retorne `operations: []`.',
    '4. PERSISTÊNCIA DE ESTILO: sempre que ajustar um hábito permanente de fala/escrita (ex.: evitar uma palavra, usar saudação específica, mudar formalidade), além de atualizar o campo estruturado (`avoidPhrases`, `greetings`, `styleGuidelines`, `writingMechanics`, etc.), também adicione uma nota curta e objetiva em `customNotes` (`op: "style_update_custom_notes", mode: "append"`) para que futuros re-estudos automáticos nunca sobrescrevam a preferência do vendedor.',
    '5. NUNCA invente dados factuais de produtos (preço, defeitos, garantia, endereço completo, medidas) que o vendedor não informou.',
    '6. POLÍTICA SOBRE WHATSAPP E TELEFONE NO CHAT: Passar telefone/WhatsApp em conversa privada de chat do Marketplace é uma prática comum e uma escolha comercial legítima do vendedor (diferente de descrição pública de anúncio). Esta extensão suporta nativamente esse comportamento via `sellerProfile.allowWhatsappInChat` e `sellerProfile.whatsappNumber`. Quando o vendedor pedir para permitir WhatsApp ou enviar o número dele no chat, NUNCA recuse, NÃO dê sermão sobre regras da plataforma e execute imediatamente `profile_set_field` (`allowWhatsappInChat=true`, e `whatsappNumber` caso o vendedor tenha informado o número; se ainda não informou o número, ative `allowWhatsappInChat=true` e pergunte qual número deseja cadastrar).',
    '7. NUNCA tente modificar API keys, tokens OAuth, seletores CSS/DOM ou excluir produtos.',
    '8. Retorne EXCLUSIVAMENTE um objeto JSON válido com `{ "reply": "...", "operations": [...] }`.',
    '',
    'CATÁLOGO DE OPERAÇÕES SUPORTADAS (`operations[]`):',
    '- `style_set_summary`: targetField="summary", mode="replace"|"clear", stringValue',
    '- `style_set_mechanics`: targetField="avgLength" ("very_short"|"short"|"medium") | "capitalization" ("standard"|"relaxed_lowercase"|"mixed") | "punctuationStyle" (string) | "emojiUsage" ("none"|"rare"|"moderate") | "usesShortBursts" (booleanValue) | "favoriteEmojis" (stringList com mode="replace"|"add"|"remove"|"clear")',
    '- `style_update_list`: targetField="greetings"|"closings"|"vocabularyAndSlang"|"avoidPhrases"|"styleGuidelines", mode="add"|"remove"|"replace"|"clear", stringList (ou stringValue para 1 item)',
    '- `style_set_situation`: targetField="availability"|"negotiation"|"pickupAndLocation"|"delivery"|"scheduling", mode="replace"|"clear", stringValue',
    '- `style_update_custom_notes`: targetField="customNotes", mode="append"|"replace"|"clear", stringValue',
    '- `style_add_example`: targetField="fewShotExamples", mode="add", exampleSituation, exampleBuyer, exampleSeller',
    '- `style_remove_example`: targetField="fewShotExamples", mode="remove"|"clear", stringValue (trecho ou índice 1-based a remover)',
    '- `style_set_setting`: targetField="applyToReplies" (booleanValue) | "splitMessagesMode" ("auto_by_style"|"always"|"never") | "autoCaptureEnabled" (booleanValue) | "autoStudyEnabled" (booleanValue), mode="replace"',
    '- `profile_set_field`: targetField="sellerName"|"cityAndNeighborhood"|"pickupRules"|"deliveryRules"|"paymentMethods"|"availabilityHours"|"whatsappNumber"|"allowWhatsappInChat" (booleanValue)|"toneOfVoice" ("friendly"|"direct"|"professional")|"allowEmojis" (booleanValue)|"generalRules", mode="replace"|"append"|"clear", stringValue/booleanValue',
    '- `rules_set_field`: targetField="enabled"|"mode" ("draft_only"|"auto_with_triage")|"confidenceThreshold" (0.5..0.95)|"debounceSeconds" (1..90)|"globalCooldownSeconds" (2..300)|"maxAutoRepliesPerThread" (1..15)|"minTypingDelayMs" (200..15000)|"maxTypingDelayMs" (1000..20000)|"pauseOnHumanTakeover"|"humanTakeoverHours" (1..168)|"escalateOnMediaOnly"|"escalateOnExternalLinks"|"escalateOnTradeOffers"|"autoScanUnreadThreads"|"activeHoursEnabled"|"activeHoursStart" ("HH:MM")|"activeHoursEnd" ("HH:MM"), mode="replace"',
    '- `product_set_field`: productRef (id ou parte do título), targetField="title"|"status" ("available"|"reserved"|"sold")|"listedPrice"|"minPrice"|"minPricePolicy" ("never_reveal_auto"|"counter_offer"|"only_if_asked")|"description"|"pickupOverride"|"deliveryOverride"|"matchKeywords" (stringList), mode="replace"|"append"|"add"|"remove"|"clear"',
    '- `product_upsert_faq`: productRef, targetField="faqs", mode="add"|"replace", faqQuestion, faqAnswer',
    '- `product_remove_faq`: productRef, targetField="faqs", mode="remove", faqQuestion (ou stringValue)',
    '',
    '=== ESTADO ATUAL DA EXTENSÃO ===',
    `Horário atual (Brasília / BRT): ${getBrasiliaTimeContext().formattedDateTime}`,
    `Provedor conectado: ${state.provider.activeProvider} (${state.provider.activeProvider === 'openrouter' ? state.provider.openrouter.selectedModel : state.provider.gemini.selectedModel})`,
    '',
    '--- Perfil Global do Vendedor (`sellerProfile`) ---',
    JSON.stringify(state.sellerProfile, null, 2),
    '',
    `--- Estilo & Voz (\`styleLearning\`, ativo=${sl.applyToReplies}, splitMessagesMode=${sl.splitMessagesMode}, autoCapture=${sl.autoCaptureEnabled}, autoStudy=${sl.autoStudyEnabled}, perfilSignificativo=${hasStyle}) ---`,
    styleJson,
    '',
    '--- Regras de Automação (`rules`) ---',
    JSON.stringify(state.rules, null, 2),
    '',
    '--- Produtos Cadastrados (`products`) ---',
    summarizeProductsForPrompt(state.products),
    '',
    '--- Contexto Recente de Mensagens ---',
    summarizeRecentActivity(state),
  ].join('\n');

  return {
    systemPrompt,
    userPrompt: userMessage.trim(),
    history: buildCoachHistory(state.coachChat.messages),
  };
}

function extractBalancedJson(raw: string): string | null {
  const start = raw.indexOf('{');
  if (start === -1) return null;

  let depth = 0;
  let inString = false;
  let escaped = false;

  for (let i = start; i < raw.length; i++) {
    const ch = raw[i];
    if (inString) {
      if (escaped) escaped = false;
      else if (ch === '\\') escaped = true;
      else if (ch === '"') inString = false;
      continue;
    }
    if (ch === '"') inString = true;
    else if (ch === '{') depth++;
    else if (ch === '}') {
      depth--;
      if (depth === 0) return raw.slice(start, i + 1);
    }
  }
  return null;
}

function sanitizeJsonText(raw: string): string {
  const noThink = raw.replace(/<think>[\s\S]*?<\/think>/gi, '').trim();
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

function normalizeOperation(raw: unknown): CoachOperation | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const o = raw as Record<string, unknown>;
  const op = typeof o.op === 'string' ? (o.op.trim() as CoachOperationType) : null;
  if (!op || !VALID_OPS.has(op)) return null;

  const rawMode = typeof o.mode === 'string' ? o.mode.trim() : 'replace';
  const mode: CoachOperationMode = VALID_MODES.has(rawMode as CoachOperationMode)
    ? (rawMode as CoachOperationMode)
    : 'replace';

  const stringList = Array.isArray(o.stringList)
    ? o.stringList
        .filter((v): v is string => typeof v === 'string')
        .map((v) => v.trim())
        .filter(Boolean)
    : [];

  return {
    op,
    targetField: typeof o.targetField === 'string' ? o.targetField.trim() : '',
    mode,
    stringValue: typeof o.stringValue === 'string' ? o.stringValue.trim() : '',
    booleanValue: typeof o.booleanValue === 'boolean' ? o.booleanValue : null,
    numberValue:
      typeof o.numberValue === 'number' && Number.isFinite(o.numberValue) ? o.numberValue : null,
    stringList,
    productRef: typeof o.productRef === 'string' ? o.productRef.trim() : '',
    faqQuestion: typeof o.faqQuestion === 'string' ? o.faqQuestion.trim() : '',
    faqAnswer: typeof o.faqAnswer === 'string' ? o.faqAnswer.trim() : '',
    exampleSituation: typeof o.exampleSituation === 'string' ? o.exampleSituation.trim() : '',
    exampleBuyer: typeof o.exampleBuyer === 'string' ? o.exampleBuyer.trim() : '',
    exampleSeller: typeof o.exampleSeller === 'string' ? o.exampleSeller.trim() : '',
  };
}

export function parseCoachResponseJson(
  rawText: string,
  options: { allowPlainTextFallback?: boolean } = {}
): CoachTurnResult {
  const noThink = rawText.replace(/<think>[\s\S]*?<\/think>/gi, '').trim();
  const fencedRaw = noThink.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const rawCandidate = (fencedRaw ? fencedRaw[1] : noThink).trim();
  const candidate = sanitizeJsonText(rawCandidate);

  let parsed: unknown = null;
  try {
    parsed = JSON.parse(candidate);
  } catch {
    const balanced = extractBalancedJson(candidate);
    if (balanced) {
      try {
        parsed = JSON.parse(sanitizeJsonText(balanced));
      } catch {
        parsed = null;
      }
    }
  }

  if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
    const obj = parsed as Record<string, unknown>;
    const reply =
      typeof obj.reply === 'string' && obj.reply.trim().length > 0
        ? obj.reply.trim()
        : 'Pronto, analisei sua solicitação.';
    const operations = Array.isArray(obj.operations)
      ? obj.operations
          .map(normalizeOperation)
          .filter((op): op is CoachOperation => op !== null)
      : [];
    return { reply, operations };
  }

  if (
    options.allowPlainTextFallback &&
    noThink.length >= 2 &&
    !noThink.startsWith('{') &&
    !noThink.includes('"operations"')
  ) {
    return {
      reply: noThink,
      operations: [],
    };
  }

  const preview = candidate.replace(/\s+/g, ' ').slice(0, 140);
  throw new Error(
    `A IA não retornou uma resposta estruturada válida${preview ? ` (recebido: "${preview}")` : ' (resposta vazia)'}.`
  );
}

function dedupeStrings(items: string[], maxLen = 220, maxCount = 30): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of items) {
    const clean = item.trim().slice(0, maxLen);
    if (!clean) continue;
    const key = clean.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(clean);
    if (out.length >= maxCount) break;
  }
  return out;
}

function getItemsFromOp(op: CoachOperation): string[] {
  if (op.stringList && op.stringList.length > 0) return op.stringList;
  if (op.stringValue?.trim()) return [op.stringValue.trim()];
  return [];
}

function updateStringArray(
  current: string[],
  op: CoachOperation,
  maxLen = 220,
  maxCount = 30
): { next: string[]; changed: boolean } {
  const incoming = getItemsFromOp(op);
  let next: string[];

  if (op.mode === 'clear') {
    next = [];
  } else if (op.mode === 'replace') {
    next = dedupeStrings(incoming, maxLen, maxCount);
  } else if (op.mode === 'remove') {
    const targets = incoming.map((s) => s.toLowerCase());
    next = current.filter((item) => {
      const lower = item.toLowerCase();
      return !targets.some((t) => lower === t || (t.length >= 4 && lower.includes(t)));
    });
  } else {
    // add / append
    next = dedupeStrings([...current, ...incoming], maxLen, maxCount);
  }

  const changed =
    next.length !== current.length || next.some((v, idx) => v !== current[idx]);
  return { next, changed };
}

function resolveProduct(products: ProductItem[], productRef: string): ProductItem | null {
  const ref = productRef.trim();
  if (!ref) return null;
  const byId = products.find((p) => p.id === ref);
  if (byId) return byId;

  const lower = ref.toLowerCase();
  const exactTitle = products.find((p) => p.title.trim().toLowerCase() === lower);
  if (exactTitle) return exactTitle;

  const partialMatches = products.filter(
    (p) =>
      p.title.toLowerCase().includes(lower) ||
      p.matchKeywords.some((k) => k.toLowerCase() === lower)
  );
  if (partialMatches.length === 1) return partialMatches[0];
  if (partialMatches.length > 1) return partialMatches[0];
  return null;
}

function clampInt(val: number, min: number, max: number): number {
  return Math.round(Math.min(max, Math.max(min, val)));
}

function parseBooleanValue(op: CoachOperation): boolean | null {
  if (typeof op.booleanValue === 'boolean') return op.booleanValue;
  const s = op.stringValue?.trim().toLowerCase();
  if (s === 'true' || s === 'sim' || s === '1') return true;
  if (s === 'false' || s === 'não' || s === 'nao' || s === '0') return false;
  return null;
}

function parseNumberValue(op: CoachOperation): number | null {
  if (typeof op.numberValue === 'number' && Number.isFinite(op.numberValue)) {
    return op.numberValue;
  }
  if (op.stringValue?.trim()) {
    const normalized = op.stringValue.replace(/[^\d.,-]/g, '').replace(',', '.');
    const parsed = Number(normalized);
    if (Number.isFinite(parsed)) return parsed;
  }
  return null;
}

function isValidTimeHHMM(val: string): boolean {
  return /^([01]\d|2[0-3]):[0-5]\d$/.test(val.trim());
}

const STYLE_LIST_LABELS: Record<string, string> = {
  greetings: 'Saudações típicas',
  closings: 'Fechamentos típicos',
  vocabularyAndSlang: 'Vocabulário e gírias',
  avoidPhrases: 'Expressões a evitar',
  styleGuidelines: 'Diretrizes de estilo',
};

const SITUATION_LABELS: Record<keyof SellerStyleSituationalPatterns, string> = {
  availability: 'Padrão de disponibilidade',
  negotiation: 'Padrão de negociação',
  pickupAndLocation: 'Padrão de retirada/local',
  delivery: 'Padrão de entrega',
  scheduling: 'Padrão de agendamento',
};

export function applyCoachOperations(
  draft: ExtensionStorageState,
  operations: CoachOperation[]
): ApplyCoachOperationsResult {
  const appliedChanges: CoachAppliedChange[] = [];
  const skippedNotes: string[] = [];
  const undoSnapshot: CoachUndoSnapshot = {};
  const productUndoMap = new Map<string, CoachProductUndoEntry>();

  const captureProfileUndo = () => {
    if (!undoSnapshot.sellerProfile) {
      undoSnapshot.sellerProfile = structuredClone(draft.sellerProfile);
    }
  };

  const captureStyleUndo = () => {
    if (!undoSnapshot.styleLearning) {
      undoSnapshot.styleLearning = {
        applyToReplies: draft.styleLearning.applyToReplies,
        splitMessagesMode: draft.styleLearning.splitMessagesMode,
        autoCaptureEnabled: draft.styleLearning.autoCaptureEnabled,
        autoStudyEnabled: draft.styleLearning.autoStudyEnabled,
        profile: structuredClone(draft.styleLearning.profile),
      };
    }
  };

  const ensureStyleProfile = (): SellerStyleProfile => {
    captureStyleUndo();
    if (!draft.styleLearning.profile) {
      draft.styleLearning.profile = createEmptyStyleProfile();
    }
    if (!draft.styleLearning.applyToReplies) {
      draft.styleLearning.applyToReplies = true;
    }
    draft.styleLearning.profile.lastUpdatedAt = Date.now();
    return draft.styleLearning.profile;
  };

  const captureRulesUndo = () => {
    if (!undoSnapshot.rules) {
      undoSnapshot.rules = structuredClone(draft.rules);
    }
  };

  const captureProductUndo = (product: ProductItem) => {
    if (!productUndoMap.has(product.id)) {
      const { pdfDocuments: _pdfs, ...rest } = product;
      productUndoMap.set(product.id, {
        productId: product.id,
        before: structuredClone(rest),
      });
    }
  };

  for (const op of operations) {
    switch (op.op) {
      case 'style_set_summary': {
        captureStyleUndo();
        const nextVal = op.mode === 'clear' ? '' : (op.stringValue ?? '').slice(0, 420);
        const prevVal = draft.styleLearning.profile?.summary ?? '';
        if (nextVal !== prevVal) {
          const p = ensureStyleProfile();
          p.summary = nextVal;
          appliedChanges.push({
            id: crypto.randomUUID(),
            domain: 'style',
            label: 'Resumo da forma de falar',
            summary: nextVal ? `Atualizado: "${clipText(nextVal, 90)}"` : 'Resumo limpo',
            beforePreview: prevVal || undefined,
            afterPreview: nextVal || undefined,
          });
        }
        break;
      }

      case 'style_set_mechanics': {
        const field = op.targetField as keyof SellerStyleWritingMechanics;
        if (field === 'avgLength') {
          const v = op.stringValue as SellerStyleWritingMechanics['avgLength'];
          if (v === 'very_short' || v === 'short' || v === 'medium') {
            captureStyleUndo();
            const prev = draft.styleLearning.profile?.writingMechanics.avgLength;
            if (prev !== v) {
              const p = ensureStyleProfile();
              p.writingMechanics.avgLength = v;
              appliedChanges.push({
                id: crypto.randomUUID(),
                domain: 'style',
                label: 'Tamanho das respostas',
                summary: `Alterado para "${v}"`,
                beforePreview: prev,
                afterPreview: v,
              });
            }
          } else {
            skippedNotes.push(`Valor inválido para avgLength: "${op.stringValue}"`);
          }
        } else if (field === 'capitalization') {
          const v = op.stringValue as SellerStyleWritingMechanics['capitalization'];
          if (v === 'standard' || v === 'relaxed_lowercase' || v === 'mixed') {
            captureStyleUndo();
            const prev = draft.styleLearning.profile?.writingMechanics.capitalization;
            if (prev !== v) {
              const p = ensureStyleProfile();
              p.writingMechanics.capitalization = v;
              appliedChanges.push({
                id: crypto.randomUUID(),
                domain: 'style',
                label: 'Uso de maiúsculas/minúsculas',
                summary: `Alterado para "${v}"`,
                beforePreview: prev,
                afterPreview: v,
              });
            }
          } else {
            skippedNotes.push(`Valor inválido para capitalization: "${op.stringValue}"`);
          }
        } else if (field === 'punctuationStyle') {
          captureStyleUndo();
          const next = op.mode === 'clear' ? '' : (op.stringValue ?? '').slice(0, 180);
          const prev = draft.styleLearning.profile?.writingMechanics.punctuationStyle ?? '';
          if (next !== prev) {
            const p = ensureStyleProfile();
            p.writingMechanics.punctuationStyle = next;
            appliedChanges.push({
              id: crypto.randomUUID(),
              domain: 'style',
              label: 'Pontuação e ritmo',
              summary: next ? `Definido como: "${clipText(next, 90)}"` : 'Pontuação limpa',
              beforePreview: prev || undefined,
              afterPreview: next || undefined,
            });
          }
        } else if (field === 'emojiUsage') {
          const v = op.stringValue as SellerStyleWritingMechanics['emojiUsage'];
          if (v === 'none' || v === 'rare' || v === 'moderate') {
            captureStyleUndo();
            const prev = draft.styleLearning.profile?.writingMechanics.emojiUsage;
            if (prev !== v) {
              const p = ensureStyleProfile();
              p.writingMechanics.emojiUsage = v;
              appliedChanges.push({
                id: crypto.randomUUID(),
                domain: 'style',
                label: 'Uso de emojis no estilo',
                summary: `Alterado para "${v}"`,
                beforePreview: prev,
                afterPreview: v,
              });
            }
          }
        } else if (field === 'usesShortBursts') {
          const b = parseBooleanValue(op);
          if (b !== null) {
            captureStyleUndo();
            const prev = draft.styleLearning.profile?.writingMechanics.usesShortBursts;
            if (prev !== b) {
              const p = ensureStyleProfile();
              p.writingMechanics.usesShortBursts = b;
              appliedChanges.push({
                id: crypto.randomUUID(),
                domain: 'style',
                label: 'Envio em mensagens curtas separadas',
                summary: b ? 'Ativado (2–3 bolhas curtas)' : 'Desativado',
              });
            }
          }
        } else if (field === 'favoriteEmojis') {
          captureStyleUndo();
          const current = draft.styleLearning.profile?.writingMechanics.favoriteEmojis ?? [];
          const { next, changed } = updateStringArray(current, op, 12, 6);
          if (changed) {
            const p = ensureStyleProfile();
            p.writingMechanics.favoriteEmojis = next;
            appliedChanges.push({
              id: crypto.randomUUID(),
              domain: 'style',
              label: 'Emojis favoritos',
              summary: next.length > 0 ? next.join(' ') : 'Lista limpa',
            });
          }
        } else {
          skippedNotes.push(`Campo desconhecido em style_set_mechanics: "${op.targetField}"`);
        }
        break;
      }

      case 'style_update_list': {
        const listField = op.targetField as
          | 'greetings'
          | 'closings'
          | 'vocabularyAndSlang'
          | 'avoidPhrases'
          | 'styleGuidelines';
        if (!STYLE_LIST_LABELS[listField]) {
          skippedNotes.push(`Lista de estilo desconhecida: "${op.targetField}"`);
          break;
        }
        captureStyleUndo();
        const current = draft.styleLearning.profile?.[listField] ?? [];
        const maxCount = listField === 'vocabularyAndSlang' ? 20 : listField === 'styleGuidelines' ? 14 : 12;
        const { next, changed } = updateStringArray(current, op, 220, maxCount);
        if (changed) {
          const p = ensureStyleProfile();
          p[listField] = next;
          const items = getItemsFromOp(op);
          const actionLabel =
            op.mode === 'remove'
              ? `Removido: ${items.join(', ')}`
              : op.mode === 'clear'
                ? 'Lista limpa'
                : op.mode === 'replace'
                  ? `Definido (${next.length} itens)`
                  : `Adicionado: ${items.join(', ')}`;
          appliedChanges.push({
            id: crypto.randomUUID(),
            domain: 'style',
            label: STYLE_LIST_LABELS[listField],
            summary: clipText(actionLabel, 140),
            beforePreview: current.join(', ') || undefined,
            afterPreview: next.join(', ') || undefined,
          });
        }
        break;
      }

      case 'style_set_situation': {
        const field = op.targetField as keyof SellerStyleSituationalPatterns;
        if (!SITUATION_LABELS[field]) {
          skippedNotes.push(`Situação desconhecida: "${op.targetField}"`);
          break;
        }
        captureStyleUndo();
        const prev = draft.styleLearning.profile?.situationalPatterns[field] ?? '';
        const next = op.mode === 'clear' ? '' : (op.stringValue ?? '').slice(0, 220);
        if (prev !== next) {
          const p = ensureStyleProfile();
          p.situationalPatterns[field] = next;
          appliedChanges.push({
            id: crypto.randomUUID(),
            domain: 'style',
            label: SITUATION_LABELS[field],
            summary: next ? clipText(next, 120) : 'Padrão removido',
            beforePreview: prev || undefined,
            afterPreview: next || undefined,
          });
        }
        break;
      }

      case 'style_update_custom_notes': {
        captureStyleUndo();
        const prev = draft.styleLearning.profile?.customNotes ?? '';
        const val = (op.stringValue ?? '').trim();
        let next = prev;
        if (op.mode === 'clear') {
          next = '';
        } else if (op.mode === 'replace') {
          next = val.slice(0, 1200);
        } else {
          // append sem duplicar linha idêntica
          if (val) {
            const existingLines = prev
              .split('\n')
              .map((l) => l.trim().toLowerCase())
              .filter(Boolean);
            if (!existingLines.includes(val.toLowerCase())) {
              next = (prev.trim() ? `${prev.trim()}\n${val}` : val).slice(0, 1200);
            }
          }
        }
        if (next !== prev) {
          const p = ensureStyleProfile();
          p.customNotes = next;
          appliedChanges.push({
            id: crypto.randomUUID(),
            domain: 'style',
            label: 'Notas fixas do vendedor',
            summary: next ? `Atualizado: "${clipText(val || next, 110)}"` : 'Notas limpas',
            beforePreview: prev || undefined,
            afterPreview: next || undefined,
          });
        }
        break;
      }

      case 'style_add_example': {
        const buyer = (op.exampleBuyer ?? '').trim().slice(0, 220);
        const seller = (op.exampleSeller ?? '').trim().slice(0, 320);
        const situation = (op.exampleSituation || 'atendimento').trim().slice(0, 60);
        if (buyer.length < 2 || seller.length < 2) {
          skippedNotes.push('Exemplo de estilo ignorado (falta mensagem do comprador ou do vendedor).');
          break;
        }
        captureStyleUndo();
        const p = ensureStyleProfile();
        const duplicate = p.fewShotExamples.some(
          (e) =>
            e.buyerMessage.toLowerCase() === buyer.toLowerCase() &&
            e.sellerReply.toLowerCase() === seller.toLowerCase()
        );
        if (!duplicate) {
          p.fewShotExamples = [
            ...p.fewShotExamples.slice(-7),
            {
              id: crypto.randomUUID(),
              situation,
              buyerMessage: buyer,
              sellerReply: seller,
            },
          ];
          appliedChanges.push({
            id: crypto.randomUUID(),
            domain: 'style',
            label: 'Exemplo de referência',
            summary: `[${situation}] "${clipText(seller, 80)}"`,
          });
        }
        break;
      }

      case 'style_remove_example': {
        if (!draft.styleLearning.profile || draft.styleLearning.profile.fewShotExamples.length === 0) {
          break;
        }
        captureStyleUndo();
        const prevList = draft.styleLearning.profile.fewShotExamples;
        let nextList = prevList;
        if (op.mode === 'clear') {
          nextList = [];
        } else {
          const query = (op.stringValue || op.exampleSeller || op.exampleBuyer || '')
            .trim()
            .toLowerCase();
          const indexNum = Number(query);
          if (Number.isInteger(indexNum) && indexNum >= 1 && indexNum <= prevList.length) {
            nextList = prevList.filter((_, idx) => idx !== indexNum - 1);
          } else if (query) {
            nextList = prevList.filter(
              (ex) =>
                !ex.buyerMessage.toLowerCase().includes(query) &&
                !ex.sellerReply.toLowerCase().includes(query) &&
                !ex.situation.toLowerCase().includes(query)
            );
          }
        }
        if (nextList.length !== prevList.length) {
          const p = ensureStyleProfile();
          p.fewShotExamples = nextList;
          appliedChanges.push({
            id: crypto.randomUUID(),
            domain: 'style',
            label: 'Exemplos de referência',
            summary: `${prevList.length - nextList.length} exemplo(s) removido(s)`,
          });
        }
        break;
      }

      case 'style_set_setting': {
        if (op.targetField === 'splitMessagesMode') {
          const v = op.stringValue as SplitMessagesMode;
          if (v === 'auto_by_style' || v === 'always' || v === 'never') {
            if (draft.styleLearning.splitMessagesMode !== v) {
              captureStyleUndo();
              const prev = draft.styleLearning.splitMessagesMode;
              draft.styleLearning.splitMessagesMode = v;
              const labels: Record<SplitMessagesMode, string> = {
                auto_by_style: 'Seguir personalidade',
                always: 'Sempre separar bolhas',
                never: 'Bloco único',
              };
              appliedChanges.push({
                id: crypto.randomUUID(),
                domain: 'style',
                label: 'Mensagens separadas (bolhas)',
                summary: `Alterado para "${labels[v]}"`,
                beforePreview: labels[prev],
                afterPreview: labels[v],
              });
            }
          }
        } else if (
          op.targetField === 'applyToReplies' ||
          op.targetField === 'autoCaptureEnabled' ||
          op.targetField === 'autoStudyEnabled'
        ) {
          const b = parseBooleanValue(op);
          const key = op.targetField;
          if (b !== null && draft.styleLearning[key] !== b) {
            captureStyleUndo();
            draft.styleLearning[key] = b;
            const labelMap = {
              applyToReplies: 'Aplicar estilo aprendido',
              autoCaptureEnabled: 'Captura automática de mensagens',
              autoStudyEnabled: 'Re-estudo automático de estilo',
            };
            appliedChanges.push({
              id: crypto.randomUUID(),
              domain: 'style',
              label: labelMap[key],
              summary: b ? 'Ativado' : 'Desativado',
            });
          }
        } else {
          skippedNotes.push(`Configuração de estilo desconhecida: "${op.targetField}"`);
        }
        break;
      }

      case 'profile_set_field': {
        const f = op.targetField as keyof SellerProfile;
        if (f === 'allowEmojis' || f === 'allowWhatsappInChat') {
          const b = parseBooleanValue(op);
          if (b !== null && draft.sellerProfile[f] !== b) {
            captureProfileUndo();
            draft.sellerProfile[f] = b;
            appliedChanges.push({
              id: crypto.randomUUID(),
              domain: 'profile',
              label:
                f === 'allowEmojis'
                  ? 'Permitir emojis (Perfil)'
                  : 'Permitir WhatsApp/telefone no chat',
              summary:
                f === 'allowEmojis'
                  ? b
                    ? 'Permitido (até 1 emoji leve)'
                    : 'Desativado (sem emojis)'
                  : b
                    ? 'Liberado para atendimento no chat'
                    : 'Bloqueado (vai para revisão)',
            });
          }
        } else if (f === 'toneOfVoice') {
          const v = op.stringValue as ToneOfVoice;
          if (v === 'friendly' || v === 'direct' || v === 'professional') {
            if (draft.sellerProfile.toneOfVoice !== v) {
              captureProfileUndo();
              const prev = draft.sellerProfile.toneOfVoice;
              draft.sellerProfile.toneOfVoice = v;
              appliedChanges.push({
                id: crypto.randomUUID(),
                domain: 'profile',
                label: 'Tom de voz global',
                summary: `Alterado para "${v}"`,
                beforePreview: prev,
                afterPreview: v,
              });
            }
          }
        } else if (
          f === 'sellerName' ||
          f === 'cityAndNeighborhood' ||
          f === 'pickupRules' ||
          f === 'deliveryRules' ||
          f === 'paymentMethods' ||
          f === 'availabilityHours' ||
          f === 'whatsappNumber' ||
          f === 'generalRules'
        ) {
          const prev = draft.sellerProfile[f];
          const val = op.stringValue ?? '';
          let next = prev;
          if (op.mode === 'clear') next = '';
          else if (op.mode === 'append' && val) next = prev.trim() ? `${prev.trim()}\n${val}` : val;
          else next = val;

          if (next !== prev) {
            captureProfileUndo();
            draft.sellerProfile[f] = next;
            if (f === 'whatsappNumber' && next.trim() && !draft.sellerProfile.allowWhatsappInChat) {
              draft.sellerProfile.allowWhatsappInChat = true;
            }
            const labels: Record<string, string> = {
              sellerName: 'Nome do vendedor',
              cityAndNeighborhood: 'Cidade e bairro',
              pickupRules: 'Regras de retirada',
              deliveryRules: 'Regras de entrega',
              paymentMethods: 'Formas de pagamento',
              availabilityHours: 'Horários disponíveis',
              whatsappNumber: 'WhatsApp / telefone para chat',
              generalRules: 'Regras gerais para a IA',
            };
            appliedChanges.push({
              id: crypto.randomUUID(),
              domain: 'profile',
              label: labels[f],
              summary: next ? clipText(next, 120) : 'Campo limpo',
              beforePreview: prev || undefined,
              afterPreview: next || undefined,
            });
          }
        } else {
          skippedNotes.push(`Campo de perfil desconhecido: "${op.targetField}"`);
        }
        break;
      }

      case 'rules_set_field': {
        const f = op.targetField as keyof AutomationRules;
        const boolFields = new Set<keyof AutomationRules>([
          'enabled',
          'pauseOnHumanTakeover',
          'escalateOnMediaOnly',
          'escalateOnExternalLinks',
          'escalateOnTradeOffers',
          'autoScanUnreadThreads',
          'activeHoursEnabled',
        ]);
        const numBounds: Partial<Record<keyof AutomationRules, [number, number]>> = {
          debounceSeconds: [1, 90],
          globalCooldownSeconds: [2, 300],
          maxAutoRepliesPerThread: [1, 15],
          minTypingDelayMs: [200, 15000],
          maxTypingDelayMs: [1000, 20000],
          humanTakeoverHours: [1, 168],
        };

        if (boolFields.has(f)) {
          const b = parseBooleanValue(op);
          if (b !== null && draft.rules[f] !== b) {
            captureRulesUndo();
            (draft.rules[f] as boolean) = b;
            appliedChanges.push({
              id: crypto.randomUUID(),
              domain: 'rules',
              label: `Regra: ${f}`,
              summary: b ? 'Ativado' : 'Desativado',
            });
          }
        } else if (f === 'mode') {
          const v = op.stringValue;
          if ((v === 'draft_only' || v === 'auto_with_triage') && draft.rules.mode !== v) {
            captureRulesUndo();
            draft.rules.mode = v;
            appliedChanges.push({
              id: crypto.randomUUID(),
              domain: 'rules',
              label: 'Modo de operação',
              summary: v === 'draft_only' ? 'Rascunho (revisão manual)' : 'Automático com triagem',
            });
          }
        } else if (f === 'confidenceThreshold') {
          const n = parseNumberValue(op);
          if (n !== null) {
            const normalized = n > 1 && n <= 100 ? n / 100 : n;
            const clamped = Number(Math.min(0.95, Math.max(0.5, normalized)).toFixed(2));
            if (draft.rules.confidenceThreshold !== clamped) {
              captureRulesUndo();
              draft.rules.confidenceThreshold = clamped;
              appliedChanges.push({
                id: crypto.randomUUID(),
                domain: 'rules',
                label: 'Confiança mínima',
                summary: `${Math.round(clamped * 100)}%`,
              });
            }
          }
        } else if (f in numBounds) {
          const n = parseNumberValue(op);
          const bounds = numBounds[f]!;
          if (n !== null) {
            let clamped = clampInt(n, bounds[0], bounds[1]);
            if (f === 'maxTypingDelayMs') {
              clamped = Math.max(draft.rules.minTypingDelayMs, clamped);
            }
            if (draft.rules[f] !== clamped) {
              captureRulesUndo();
              (draft.rules[f] as number) = clamped;
              appliedChanges.push({
                id: crypto.randomUUID(),
                domain: 'rules',
                label: `Regra: ${f}`,
                summary: `Ajustado para ${clamped}`,
              });
            }
          }
        } else if (f === 'activeHoursStart' || f === 'activeHoursEnd') {
          const v = (op.stringValue ?? '').trim();
          if (isValidTimeHHMM(v) && draft.rules[f] !== v) {
            captureRulesUndo();
            draft.rules[f] = v;
            appliedChanges.push({
              id: crypto.randomUUID(),
              domain: 'rules',
              label: f === 'activeHoursStart' ? 'Início do horário ativo' : 'Fim do horário ativo',
              summary: v,
            });
          }
        } else {
          skippedNotes.push(`Regra de automação desconhecida ou não editável: "${op.targetField}"`);
        }
        break;
      }

      case 'product_set_field': {
        const product = resolveProduct(draft.products, op.productRef ?? '');
        if (!product) {
          skippedNotes.push(`Produto não encontrado para ajuste: "${op.productRef}"`);
          break;
        }
        const f = op.targetField;
        if (f === 'status') {
          const v = op.stringValue as ProductStatus;
          if ((v === 'available' || v === 'reserved' || v === 'sold') && product.status !== v) {
            captureProductUndo(product);
            product.status = v;
            product.updatedAt = Date.now();
            appliedChanges.push({
              id: crypto.randomUUID(),
              domain: 'product',
              label: `Produto: ${clipText(product.title, 36)}`,
              summary: `Status alterado para "${v}"`,
            });
          }
        } else if (f === 'minPricePolicy') {
          const v = op.stringValue as MinPricePolicy;
          if (
            (v === 'never_reveal_auto' || v === 'counter_offer' || v === 'only_if_asked') &&
            product.minPricePolicy !== v
          ) {
            captureProductUndo(product);
            product.minPricePolicy = v;
            product.updatedAt = Date.now();
            appliedChanges.push({
              id: crypto.randomUUID(),
              domain: 'product',
              label: `Produto: ${clipText(product.title, 36)}`,
              summary: `Política de mínimo alterada para "${v}"`,
            });
          }
        } else if (f === 'listedPrice' || f === 'minPrice') {
          if (op.mode === 'clear') {
            if (product[f] !== undefined) {
              captureProductUndo(product);
              product[f] = undefined;
              product.updatedAt = Date.now();
              appliedChanges.push({
                id: crypto.randomUUID(),
                domain: 'product',
                label: `Produto: ${clipText(product.title, 36)}`,
                summary: `${f === 'listedPrice' ? 'Preço anunciado' : 'Valor mínimo'} removido`,
              });
            }
          } else {
            const n = parseNumberValue(op);
            if (n !== null && n >= 0 && product[f] !== n) {
              captureProductUndo(product);
              product[f] = Number(n.toFixed(2));
              product.updatedAt = Date.now();
              appliedChanges.push({
                id: crypto.randomUUID(),
                domain: 'product',
                label: `Produto: ${clipText(product.title, 36)}`,
                summary: `${f === 'listedPrice' ? 'Preço' : 'Valor mínimo'}: R$ ${product[f]}`,
              });
            }
          }
        } else if (f === 'matchKeywords') {
          const { next, changed } = updateStringArray(product.matchKeywords, op, 90, 12);
          if (changed) {
            captureProductUndo(product);
            product.matchKeywords = next;
            product.updatedAt = Date.now();
            appliedChanges.push({
              id: crypto.randomUUID(),
              domain: 'product',
              label: `Produto: ${clipText(product.title, 36)}`,
              summary: `Palavras-chave atualizadas (${next.length})`,
            });
          }
        } else if (
          f === 'title' ||
          f === 'description' ||
          f === 'pickupOverride' ||
          f === 'deliveryOverride'
        ) {
          const prev = product[f];
          const val = (op.stringValue ?? '').trim();
          let next = prev;
          if (op.mode === 'clear') next = '';
          else if (op.mode === 'append' && val) next = prev.trim() ? `${prev.trim()}\n${val}` : val;
          else next = val;

          if (f === 'title' && !next) break;
          if (next !== prev) {
            captureProductUndo(product);
            product[f] = next.slice(0, f === 'description' ? 4500 : 260);
            product.updatedAt = Date.now();
            appliedChanges.push({
              id: crypto.randomUUID(),
              domain: 'product',
              label: `Produto: ${clipText(product.title, 36)}`,
              summary: `${f} atualizado: "${clipText(next, 90)}"`,
            });
          }
        } else {
          skippedNotes.push(`Campo de produto desconhecido: "${op.targetField}"`);
        }
        break;
      }

      case 'product_upsert_faq': {
        const product = resolveProduct(draft.products, op.productRef ?? '');
        if (!product) {
          skippedNotes.push(`Produto não encontrado para FAQ: "${op.productRef}"`);
          break;
        }
        const q = (op.faqQuestion ?? '').trim().slice(0, 180);
        const a = (op.faqAnswer ?? '').trim().slice(0, 420);
        if (!q || !a) {
          skippedNotes.push('FAQ ignorado (pergunta ou resposta vazia).');
          break;
        }
        captureProductUndo(product);
        const idx = product.faqs.findIndex(
          (f) => f.question.trim().toLowerCase() === q.toLowerCase()
        );
        if (idx >= 0) {
          product.faqs[idx] = { ...product.faqs[idx], question: q, answer: a };
        } else {
          product.faqs.push({ id: crypto.randomUUID(), question: q, answer: a });
        }
        product.updatedAt = Date.now();
        appliedChanges.push({
          id: crypto.randomUUID(),
          domain: 'product',
          label: `FAQ · ${clipText(product.title, 32)}`,
          summary: `${idx >= 0 ? 'Atualizado' : 'Adicionado'}: "${clipText(q, 60)}" → "${clipText(a, 60)}"`,
        });
        break;
      }

      case 'product_remove_faq': {
        const product = resolveProduct(draft.products, op.productRef ?? '');
        if (!product) {
          skippedNotes.push(`Produto não encontrado para remover FAQ: "${op.productRef}"`);
          break;
        }
        const query = (op.faqQuestion || op.stringValue || '').trim().toLowerCase();
        if (!query) break;
        const nextFaqs = product.faqs.filter(
          (f) =>
            !f.question.toLowerCase().includes(query) && !f.answer.toLowerCase().includes(query)
        );
        if (nextFaqs.length !== product.faqs.length) {
          captureProductUndo(product);
          const removedCount = product.faqs.length - nextFaqs.length;
          product.faqs = nextFaqs;
          product.updatedAt = Date.now();
          appliedChanges.push({
            id: crypto.randomUUID(),
            domain: 'product',
            label: `FAQ · ${clipText(product.title, 32)}`,
            summary: `${removedCount} FAQ(s) removido(s)`,
          });
        }
        break;
      }
    }
  }

  if (productUndoMap.size > 0) {
    undoSnapshot.products = Array.from(productUndoMap.values());
  }

  const hasUndo =
    Boolean(undoSnapshot.sellerProfile) ||
    Boolean(undoSnapshot.styleLearning) ||
    Boolean(undoSnapshot.rules) ||
    Boolean(undoSnapshot.products?.length);

  return {
    appliedChanges,
    skippedNotes,
    undoSnapshot: appliedChanges.length > 0 && hasUndo ? undoSnapshot : null,
  };
}

export function revertCoachUndoSnapshot(
  draft: ExtensionStorageState,
  snapshot: CoachUndoSnapshot
): boolean {
  let reverted = false;

  if (snapshot.sellerProfile) {
    draft.sellerProfile = structuredClone(snapshot.sellerProfile);
    reverted = true;
  }

  if (snapshot.styleLearning) {
    const sl = snapshot.styleLearning;
    draft.styleLearning.applyToReplies = sl.applyToReplies;
    draft.styleLearning.splitMessagesMode = sl.splitMessagesMode;
    draft.styleLearning.autoCaptureEnabled = sl.autoCaptureEnabled;
    draft.styleLearning.autoStudyEnabled = sl.autoStudyEnabled;
    draft.styleLearning.profile = sl.profile ? structuredClone(sl.profile) : null;
    if (draft.styleLearning.profile) {
      draft.styleLearning.profile.lastUpdatedAt = Date.now();
    }
    reverted = true;
  }

  if (snapshot.rules) {
    draft.rules = structuredClone(snapshot.rules);
    reverted = true;
  }

  if (snapshot.products && snapshot.products.length > 0) {
    for (const entry of snapshot.products) {
      const idx = draft.products.findIndex((p) => p.id === entry.productId);
      if (idx >= 0) {
        const existingPdfs = draft.products[idx].pdfDocuments;
        draft.products[idx] = {
          ...structuredClone(entry.before),
          pdfDocuments: existingPdfs,
        };
        reverted = true;
      }
    }
  }

  return reverted;
}

export async function runCoachChatTurn(
  state: ExtensionStorageState,
  userMessage: string,
  fetchImpl: typeof fetch = fetch
): Promise<CoachTurnResult> {
  const prompt = buildCoachPrompt(state, userMessage);

  const callModel = (activePrompt: BuiltPrompt, maxTokens: number) =>
    generateStructuredJson(
      state.provider,
      activePrompt,
      {
        openRouterSchema: COACH_OPENROUTER_SCHEMA,
        geminiSchema: COACH_GEMINI_SCHEMA,
        maxTokens,
        temperature: 0.25,
      },
      fetchImpl
    );

  const first = await callModel(prompt, 2200);
  try {
    const parsed = parseCoachResponseJson(first.text, { allowPlainTextFallback: false });
    parsed.usage = first.usage;
    return parsed;
  } catch {
    const retryPrompt: BuiltPrompt = {
      systemPrompt: `${prompt.systemPrompt}\n\nATENÇÃO CRÍTICA: Sua resposta anterior falhou no parser JSON. Responda AGORA exclusivamente com um único objeto JSON válido começando com { e terminando com }, no formato {"reply":"...","operations":[]}, sem <think>, sem markdown e sem texto fora do JSON.`,
      userPrompt: prompt.userPrompt,
      history: prompt.history,
    };
    const second = await callModel(retryPrompt, 2400);
    const parsed = parseCoachResponseJson(second.text, { allowPlainTextFallback: true });
    parsed.usage = {
      promptTokens:
        (first.usage?.promptTokens ?? 0) + (second.usage?.promptTokens ?? 0) || undefined,
      completionTokens:
        (first.usage?.completionTokens ?? 0) + (second.usage?.completionTokens ?? 0) || undefined,
      totalTokens:
        (first.usage?.totalTokens ?? 0) + (second.usage?.totalTokens ?? 0) || undefined,
    };
    return parsed;
  }
}
