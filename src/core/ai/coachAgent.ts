import { createEmptyStyleProfile } from '../../shared/defaults';
import type {
  AutomationRules,
  CoachAppliedChange,
  CoachChatMessage,
  CoachProductUndoEntry,
  CoachUndoSnapshot,
  DeliveryPlaceRule,
  DeliveryPolicyType,
  DeliveryZoneTier,
  DistanceCalculationMode,
  ExtensionStorageState,
  MinPricePolicy,
  ProductItem,
  ProductStatus,
  RideQuoteBehavior,
  SellerProfile,
  SellerStyleProfile,
  SellerStyleSituationalPatterns,
  SellerStyleWritingMechanics,
  SplitMessagesMode,
  ToneOfVoice,
} from '../../shared/types';
import { describePolicyShort, normalizeDeliveryTiers } from '../geo/deliveryZoneEngine';
import { dedupeStringList, parseLlmJsonObject } from './jsonParser';
import { getBrasiliaTimeContext, type ConversationTurn, type BuiltPrompt } from './promptBuilder';
import { generateParsedJsonWithRetry, type TokenUsage } from './provider';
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
  | 'product_remove_faq'
  | 'delivery_set_setting'
  | 'delivery_set_origin'
  | 'delivery_set_ride_estimate'
  | 'delivery_upsert_tier'
  | 'delivery_replace_tiers'
  | 'delivery_remove_tier'
  | 'delivery_upsert_place_rule'
  | 'delivery_remove_place_rule';

export type CoachOperationMode = 'replace' | 'append' | 'add' | 'remove' | 'clear';

export interface CoachDeliveryOriginSpec {
  publicLabel?: string;
  queryText?: string;
  cep?: string;
  city?: string;
  state?: string;
}

export interface CoachRideEstimateSpec {
  enabled?: boolean;
  baseFareBrl?: number;
  perKmBrl?: number;
  minFareBrl?: number;
  serviceLabel?: string;
}

export interface CoachDeliveryTierSpec {
  label?: string;
  minKm: number;
  maxKm?: number | null;
  policyType: DeliveryPolicyType;
  deliveryMethod?: string;
  fixedFeeBrl?: number | null;
  perKmBrl?: number | null;
  baseFeeBrl?: number | null;
  sellerSharePercent?: number | null;
  sellerSubsidyCapBrl?: number | null;
  quoteBehavior?: RideQuoteBehavior;
  action?: 'reply' | 'escalate';
  customInstruction?: string;
}

export interface CoachDeliveryPlaceRuleSpec {
  kind: 'blocked' | 'custom_policy';
  placeName: string;
  aliases?: string[];
  city?: string;
  state?: string;
  policyType?: DeliveryPolicyType;
  deliveryMethod?: string;
  fixedFeeBrl?: number | null;
  sellerSharePercent?: number | null;
  sellerSubsidyCapBrl?: number | null;
  quoteBehavior?: RideQuoteBehavior;
  action?: 'reply' | 'escalate';
  notes?: string;
}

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
  originSpec?: CoachDeliveryOriginSpec;
  rideEstimateSpec?: CoachRideEstimateSpec;
  tierSpec?: CoachDeliveryTierSpec;
  tiersSpec?: CoachDeliveryTierSpec[];
  placeRuleSpec?: CoachDeliveryPlaceRuleSpec;
}

export interface CoachTurnResult {
  reply: string;
  operations: CoachOperation[];
  usage?: TokenUsage;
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
  'delivery_set_setting',
  'delivery_set_origin',
  'delivery_set_ride_estimate',
  'delivery_upsert_tier',
  'delivery_replace_tiers',
  'delivery_remove_tier',
  'delivery_upsert_place_rule',
  'delivery_remove_place_rule',
]);

const VALID_MODES = new Set<CoachOperationMode>(['replace', 'append', 'add', 'remove', 'clear']);

const VALID_DELIVERY_POLICIES = new Set<DeliveryPolicyType>([
  'free',
  'fixed_fee',
  'per_km',
  'split_ride',
  'seller_subsidy_cap',
  'buyer_pays_delivery',
  'pickup_only',
  'no_delivery',
  'custom',
]);

const VALID_QUOTE_BEHAVIORS = new Set<RideQuoteBehavior>([
  'explain_rule',
  'show_estimate',
  'escalate_to_quote',
]);

const OPENROUTER_TIER_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  properties: {
    label: { type: 'string' },
    minKm: { type: 'number' },
    maxKm: { type: ['number', 'null'] },
    policyType: { type: 'string', enum: Array.from(VALID_DELIVERY_POLICIES) },
    deliveryMethod: { type: 'string' },
    fixedFeeBrl: { type: ['number', 'null'] },
    perKmBrl: { type: ['number', 'null'] },
    baseFeeBrl: { type: ['number', 'null'] },
    sellerSharePercent: { type: ['number', 'null'] },
    sellerSubsidyCapBrl: { type: ['number', 'null'] },
    quoteBehavior: { type: 'string', enum: Array.from(VALID_QUOTE_BEHAVIORS) },
    action: { type: 'string', enum: ['reply', 'escalate'] },
    customInstruction: { type: 'string' },
  },
  required: ['minKm', 'policyType'],
};

const GEMINI_TIER_SCHEMA = {
  type: 'OBJECT',
  properties: {
    label: { type: 'STRING' },
    minKm: { type: 'NUMBER' },
    maxKm: { type: 'NUMBER', nullable: true },
    policyType: { type: 'STRING', enum: Array.from(VALID_DELIVERY_POLICIES) },
    deliveryMethod: { type: 'STRING' },
    fixedFeeBrl: { type: 'NUMBER', nullable: true },
    perKmBrl: { type: 'NUMBER', nullable: true },
    baseFeeBrl: { type: 'NUMBER', nullable: true },
    sellerSharePercent: { type: 'NUMBER', nullable: true },
    sellerSubsidyCapBrl: { type: 'NUMBER', nullable: true },
    quoteBehavior: { type: 'STRING', enum: Array.from(VALID_QUOTE_BEHAVIORS) },
    action: { type: 'STRING', enum: ['reply', 'escalate'] },
    customInstruction: { type: 'STRING' },
  },
  required: ['minKm', 'policyType'],
};

export const COACH_OPENROUTER_SCHEMA = {
  name: 'marketplace_coach_response',
  strict: false,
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
            originSpec: {
              type: 'object',
              additionalProperties: false,
              properties: {
                publicLabel: { type: 'string' },
                queryText: { type: 'string' },
                cep: { type: 'string' },
                city: { type: 'string' },
                state: { type: 'string' },
              },
            },
            rideEstimateSpec: {
              type: 'object',
              additionalProperties: false,
              properties: {
                enabled: { type: 'boolean' },
                baseFareBrl: { type: 'number' },
                perKmBrl: { type: 'number' },
                minFareBrl: { type: 'number' },
                serviceLabel: { type: 'string' },
              },
            },
            tierSpec: OPENROUTER_TIER_SCHEMA,
            tiersSpec: { type: 'array', items: OPENROUTER_TIER_SCHEMA },
            placeRuleSpec: {
              type: 'object',
              additionalProperties: false,
              properties: {
                kind: { type: 'string', enum: ['blocked', 'custom_policy'] },
                placeName: { type: 'string' },
                aliases: { type: 'array', items: { type: 'string' } },
                city: { type: 'string' },
                state: { type: 'string' },
                policyType: { type: 'string', enum: Array.from(VALID_DELIVERY_POLICIES) },
                deliveryMethod: { type: 'string' },
                fixedFeeBrl: { type: ['number', 'null'] },
                sellerSharePercent: { type: ['number', 'null'] },
                sellerSubsidyCapBrl: { type: ['number', 'null'] },
                quoteBehavior: { type: 'string', enum: Array.from(VALID_QUOTE_BEHAVIORS) },
                action: { type: 'string', enum: ['reply', 'escalate'] },
                notes: { type: 'string' },
              },
              required: ['kind', 'placeName'],
            },
          },
          required: ['op', 'targetField', 'mode'],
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
          originSpec: {
            type: 'OBJECT',
            properties: {
              publicLabel: { type: 'STRING' },
              queryText: { type: 'STRING' },
              cep: { type: 'STRING' },
              city: { type: 'STRING' },
              state: { type: 'STRING' },
            },
          },
          rideEstimateSpec: {
            type: 'OBJECT',
            properties: {
              enabled: { type: 'BOOLEAN' },
              baseFareBrl: { type: 'NUMBER' },
              perKmBrl: { type: 'NUMBER' },
              minFareBrl: { type: 'NUMBER' },
              serviceLabel: { type: 'STRING' },
            },
          },
          tierSpec: GEMINI_TIER_SCHEMA,
          tiersSpec: { type: 'ARRAY', items: GEMINI_TIER_SCHEMA },
          placeRuleSpec: {
            type: 'OBJECT',
            properties: {
              kind: { type: 'STRING', enum: ['blocked', 'custom_policy'] },
              placeName: { type: 'STRING' },
              aliases: { type: 'ARRAY', items: { type: 'STRING' } },
              city: { type: 'STRING' },
              state: { type: 'STRING' },
              policyType: { type: 'STRING', enum: Array.from(VALID_DELIVERY_POLICIES) },
              deliveryMethod: { type: 'STRING' },
              fixedFeeBrl: { type: 'NUMBER', nullable: true },
              sellerSharePercent: { type: 'NUMBER', nullable: true },
              sellerSubsidyCapBrl: { type: 'NUMBER', nullable: true },
              quoteBehavior: { type: 'STRING', enum: Array.from(VALID_QUOTE_BEHAVIORS) },
              action: { type: 'STRING', enum: ['reply', 'escalate'] },
              notes: { type: 'STRING' },
            },
            required: ['kind', 'placeName'],
          },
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
  return messages.slice(-10).map((m) => {
    if (m.role === 'user') {
      return { role: 'user', content: clipText(m.content, 900) };
    }
    const changesNote =
      m.appliedChanges && m.appliedChanges.length > 0
        ? `\n[Alterações aplicadas: ${m.appliedChanges.map((c) => `${c.label}: ${c.summary}`).join('; ')}${m.undone ? ' (DESFEITAS pelo usuário)' : ''}]`
        : '';
    return {
      role: 'assistant',
      content: `${clipText(m.content, 900)}${changesNote}`,
    };
  });
}

export function buildCoachPrompt(state: ExtensionStorageState, userMessage: string): BuiltPrompt {
  const sl = state.styleLearning;
  const profile = sl.profile;
  const hasStyle = hasMeaningfulStyleProfile(profile);
  const brt = getBrasiliaTimeContext();

  const styleJson = profile
    ? JSON.stringify({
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
      })
    : 'null (nenhum perfil de estilo ainda — qualquer ajuste inicializa automaticamente com applyToReplies=true)';

  const systemPrompt = [
    'Você é o Assistente de Autoajuste da extensão "Marketplace AutoReply AI" conversando com o vendedor dono da loja.',
    'Ajude a ajustar Estilo & Voz, Perfil do Vendedor, Entrega & GPS (raios, valores, divisão de corrida e bairros), Regras de Automação e Produtos/FAQs, ou responder dúvidas sobre a configuração atual.',
    '',
    'REGRAS DE COMUNICAÇÃO E EXECUÇÃO:',
    '1. Responda sempre em PT-BR de forma clara, direta e amigável.',
    '2. Ao receber pedido de mudança, emita as `operations` exatas no JSON (incluindo apenas os campos necessários de cada operação) e explique em `reply` o que mudou.',
    '3. Se for apenas pergunta/conversa sem pedido de alteração, retorne `operations: []`.',
    '4. PERSISTÊNCIA DE ESTILO: ao ajustar um hábito permanente de escrita (evitar palavra, saudação, formalidade), além do campo estruturado, adicione nota curta em `customNotes` (`op: "style_update_custom_notes", mode: "append"`) para futuros re-estudos não sobrescreverem.',
    '5. NUNCA invente dados factuais de produtos (preço, defeitos, garantia, endereço completo, medidas).',
    '6. WHATSAPP NO CHAT: passar telefone/WhatsApp no chat privado do Marketplace é escolha legítima do vendedor suportada via `sellerProfile.allowWhatsappInChat` e `whatsappNumber`. Quando pedir para permitir/enviar WhatsApp, NUNCA recuse nem dê sermão: execute `profile_set_field` (`allowWhatsappInChat=true` e `whatsappNumber` se informado; senão ative e pergunte o número).',
    '7. NUNCA tente modificar API keys, tokens OAuth, seletores CSS/DOM ou excluir produtos.',
    '8. Retorne EXCLUSIVAMENTE JSON válido `{"reply":"...","operations":[...]}`.',
    '',
    'CATÁLOGO DE OPERAÇÕES (`operations[]`, omita campos não usados):',
    '- `style_set_summary`: targetField="summary", mode="replace"|"clear", stringValue',
    '- `style_set_mechanics`: targetField="avgLength" ("very_short"|"short"|"medium")|"capitalization" ("standard"|"relaxed_lowercase"|"mixed")|"punctuationStyle"|"emojiUsage" ("none"|"rare"|"moderate")|"usesShortBursts" (booleanValue)|"favoriteEmojis" (stringList, mode="replace"|"add"|"remove"|"clear")',
    '- `style_update_list`: targetField="greetings"|"closings"|"vocabularyAndSlang"|"avoidPhrases"|"styleGuidelines", mode="add"|"remove"|"replace"|"clear", stringList (ou stringValue)',
    '- `style_set_situation`: targetField="availability"|"negotiation"|"pickupAndLocation"|"delivery"|"scheduling", mode="replace"|"clear", stringValue',
    '- `style_update_custom_notes`: targetField="customNotes", mode="append"|"replace"|"clear", stringValue',
    '- `style_add_example`: targetField="fewShotExamples", mode="add", exampleSituation, exampleBuyer, exampleSeller',
    '- `style_remove_example`: targetField="fewShotExamples", mode="remove"|"clear", stringValue (trecho ou índice 1-based)',
    '- `style_set_setting`: targetField="applyToReplies" (booleanValue)|"splitMessagesMode" ("auto_by_style"|"always"|"never")|"autoCaptureEnabled" (booleanValue)|"autoStudyEnabled" (booleanValue), mode="replace"',
    '- `profile_set_field`: targetField="sellerName"|"cityAndNeighborhood"|"pickupRules"|"deliveryRules"|"paymentMethods"|"availabilityHours"|"whatsappNumber"|"allowWhatsappInChat" (booleanValue)|"toneOfVoice" ("friendly"|"direct"|"professional")|"allowEmojis" (booleanValue)|"generalRules", mode="replace"|"append"|"clear", stringValue/booleanValue',
    '- `rules_set_field`: targetField="enabled"|"mode" ("draft_only"|"auto_with_triage")|"confidenceThreshold" (0.5..0.95)|"debounceSeconds" (1..90)|"globalCooldownSeconds" (2..300)|"maxAutoRepliesPerThread" (1..15)|"minTypingDelayMs" (200..15000)|"maxTypingDelayMs" (1000..20000)|"pauseOnHumanTakeover"|"humanTakeoverHours" (1..168)|"escalateOnMediaOnly"|"escalateOnExternalLinks"|"escalateOnTradeOffers"|"autoScanUnreadThreads"|"activeHoursEnabled"|"activeHoursStart" ("HH:MM")|"activeHoursEnd" ("HH:MM"), mode="replace"',
    '- `product_set_field`: productRef (id ou parte do título), targetField="title"|"status" ("available"|"reserved"|"sold")|"listedPrice"|"minPrice"|"minPricePolicy" ("never_reveal_auto"|"counter_offer"|"only_if_asked")|"description"|"pickupOverride"|"deliveryOverride"|"matchKeywords" (stringList), mode="replace"|"append"|"add"|"remove"|"clear"',
    '- `product_upsert_faq`: productRef, targetField="faqs", mode="add"|"replace", faqQuestion, faqAnswer',
    '- `product_remove_faq`: productRef, targetField="faqs", mode="remove", faqQuestion (ou stringValue)',
    '- `delivery_set_setting`: targetField="enabled"|"askLocationWhenMissing"|"allowMentionDistanceInReply" (booleanValue)|"distanceMode" ("driving_with_fallback"|"straight_line_adjusted")|"onUnresolvedLocation" ("ask_cep_or_neighborhood"|"escalate")|"extraNotes" (stringValue), mode="replace"|"append"|"clear"',
    '- `delivery_set_origin`: targetField="origin", mode="replace", originSpec={publicLabel, queryText, cep, city, state} (ex: nunca salve número de casa/apto; use bairro, cidade e UF ou CEP)',
    '- `delivery_set_ride_estimate`: targetField="rideEstimate", mode="replace", rideEstimateSpec={enabled, baseFareBrl, perKmBrl, minFareBrl, serviceLabel}',
    '- `delivery_upsert_tier`: targetField="tiers", mode="add"|"replace", tierSpec={label, minKm, maxKm (null = acima disso), policyType ("free"|"fixed_fee"|"per_km"|"split_ride"|"seller_subsidy_cap"|"buyer_pays_delivery"|"pickup_only"|"no_delivery"|"custom"), deliveryMethod, fixedFeeBrl, perKmBrl, baseFeeBrl, sellerSharePercent (0..100), sellerSubsidyCapBrl, quoteBehavior ("explain_rule"|"show_estimate"|"escalate_to_quote"), action ("reply"|"escalate"), customInstruction}',
    '- `delivery_replace_tiers`: targetField="tiers", mode="replace", tiersSpec=[...faixas completas ordenadas]',
    '- `delivery_remove_tier`: targetField="tiers", mode="remove"|"clear", stringValue (rótulo ou índice 1-based)',
    '- `delivery_upsert_place_rule`: targetField="placeRules", mode="add"|"replace", placeRuleSpec={kind ("blocked"|"custom_policy"), placeName, aliases, city, state, policyType, deliveryMethod, fixedFeeBrl, sellerSharePercent, sellerSubsidyCapBrl, quoteBehavior, action, notes}',
    '- `delivery_remove_place_rule`: targetField="placeRules", mode="remove"|"clear", stringValue (nome do lugar)',
    'MAPEAMENTO DE ENTREGA & GPS:',
    '- "racho/pago 50% do Uber Flash até 10 km" -> policyType="split_ride", sellerSharePercent=50, minKm=0, maxKm=10, deliveryMethod="Uber Flash".',
    '- "cubro até R$ 15 da corrida" -> policyType="seller_subsidy_cap", sellerSubsidyCapBrl=15.',
    '- "não entrego em Osasco/Guarulhos/bairro X" -> `delivery_upsert_place_rule` com kind="blocked", policyType="no_delivery".',
    '- "se pedirem o valor do Uber, manda pra revisão pra eu cotar" -> quoteBehavior="escalate_to_quote".',
    '- "estima o Uber em R$ 8 + R$ 2,50 por km e passa aproximado" -> `delivery_set_ride_estimate` (enabled=true) + quoteBehavior="show_estimate".',
    '- Se o usuário configurar faixas ou ponto base pela primeira vez, garanta `delivery_set_setting` (enabled=true) ou deixe `delivery_set_origin`/`delivery_replace_tiers` ativarem automaticamente.',
    '',
    '=== ESTADO ATUAL DA EXTENSÃO ===',
    `Provedor: ${state.provider.activeProvider} (${state.provider.activeProvider === 'openrouter' ? state.provider.openrouter.selectedModel : state.provider.gemini.selectedModel})`,
    `sellerProfile: ${JSON.stringify(state.sellerProfile)}`,
    `deliveryGps: ${JSON.stringify({ enabled: state.deliveryGps.enabled, origin: { publicLabel: state.deliveryGps.origin.publicLabel, city: state.deliveryGps.origin.city, state: state.deliveryGps.origin.state, cep: state.deliveryGps.origin.cep, hasCoords: Boolean(state.deliveryGps.origin.coords) }, distanceMode: state.deliveryGps.distanceMode, askLocationWhenMissing: state.deliveryGps.askLocationWhenMissing, onUnresolvedLocation: state.deliveryGps.onUnresolvedLocation, allowMentionDistanceInReply: state.deliveryGps.allowMentionDistanceInReply, rideEstimate: state.deliveryGps.rideEstimate, tiers: state.deliveryGps.tiers, placeRules: state.deliveryGps.placeRules, extraNotes: state.deliveryGps.extraNotes })}`,
    `styleLearning (ativo=${sl.applyToReplies}, split=${sl.splitMessagesMode}, autoCapture=${sl.autoCaptureEnabled}, autoStudy=${sl.autoStudyEnabled}, perfilSignificativo=${hasStyle}): ${styleJson}`,
    `rules: ${JSON.stringify(state.rules)}`,
    '',
    '--- Produtos Cadastrados ---',
    summarizeProductsForPrompt(state.products),
    '',
    '--- Contexto Recente ---',
    summarizeRecentActivity(state),
    `Período BRT: ${brt.periodGreeting} (${brt.formattedDateTime.split(' às ')[0]})`,
  ].join('\n');

  return {
    systemPrompt,
    userPrompt: userMessage.trim(),
    history: buildCoachHistory(state.coachChat.messages),
  };
}

function normalizeTierSpec(raw: unknown): CoachDeliveryTierSpec | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
  const t = raw as Record<string, unknown>;
  const policyType = typeof t.policyType === 'string' ? (t.policyType.trim() as DeliveryPolicyType) : null;
  if (!policyType || !VALID_DELIVERY_POLICIES.has(policyType)) return undefined;
  const minKm = typeof t.minKm === 'number' && Number.isFinite(t.minKm) ? Math.max(0, t.minKm) : 0;
  const maxKm =
    t.maxKm === null || t.maxKm === undefined
      ? null
      : typeof t.maxKm === 'number' && Number.isFinite(t.maxKm)
        ? Math.max(minKm + 0.1, t.maxKm)
        : null;
  const quoteBehavior =
    typeof t.quoteBehavior === 'string' && VALID_QUOTE_BEHAVIORS.has(t.quoteBehavior as RideQuoteBehavior)
      ? (t.quoteBehavior as RideQuoteBehavior)
      : 'explain_rule';
  return {
    label: typeof t.label === 'string' ? t.label.trim().slice(0, 80) : undefined,
    minKm: Number(minKm.toFixed(2)),
    maxKm: maxKm === null ? null : Number(maxKm.toFixed(2)),
    policyType,
    deliveryMethod: typeof t.deliveryMethod === 'string' ? t.deliveryMethod.trim().slice(0, 80) : undefined,
    fixedFeeBrl: typeof t.fixedFeeBrl === 'number' && Number.isFinite(t.fixedFeeBrl) ? t.fixedFeeBrl : null,
    perKmBrl: typeof t.perKmBrl === 'number' && Number.isFinite(t.perKmBrl) ? t.perKmBrl : null,
    baseFeeBrl: typeof t.baseFeeBrl === 'number' && Number.isFinite(t.baseFeeBrl) ? t.baseFeeBrl : null,
    sellerSharePercent:
      typeof t.sellerSharePercent === 'number' && Number.isFinite(t.sellerSharePercent)
        ? Math.max(0, Math.min(100, Math.round(t.sellerSharePercent)))
        : null,
    sellerSubsidyCapBrl:
      typeof t.sellerSubsidyCapBrl === 'number' && Number.isFinite(t.sellerSubsidyCapBrl)
        ? Math.max(0, t.sellerSubsidyCapBrl)
        : null,
    quoteBehavior,
    action: t.action === 'escalate' ? 'escalate' : 'reply',
    customInstruction:
      typeof t.customInstruction === 'string' ? t.customInstruction.trim().slice(0, 260) : undefined,
  };
}

function normalizePlaceRuleSpec(raw: unknown): CoachDeliveryPlaceRuleSpec | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
  const r = raw as Record<string, unknown>;
  const placeName = typeof r.placeName === 'string' ? r.placeName.trim().slice(0, 100) : '';
  if (!placeName) return undefined;
  const kind = r.kind === 'blocked' ? 'blocked' : 'custom_policy';
  const rawPolicy = typeof r.policyType === 'string' ? (r.policyType.trim() as DeliveryPolicyType) : undefined;
  const policyType = rawPolicy && VALID_DELIVERY_POLICIES.has(rawPolicy)
    ? rawPolicy
    : kind === 'blocked'
      ? 'no_delivery'
      : 'custom';
  const aliases = Array.isArray(r.aliases)
    ? r.aliases.filter((a): a is string => typeof a === 'string').map((a) => a.trim()).filter(Boolean).slice(0, 12)
    : [];
  const quoteBehavior =
    typeof r.quoteBehavior === 'string' && VALID_QUOTE_BEHAVIORS.has(r.quoteBehavior as RideQuoteBehavior)
      ? (r.quoteBehavior as RideQuoteBehavior)
      : 'explain_rule';
  return {
    kind,
    placeName,
    aliases,
    city: typeof r.city === 'string' ? r.city.trim().slice(0, 80) : undefined,
    state: typeof r.state === 'string' ? r.state.trim().toUpperCase().slice(0, 2) : undefined,
    policyType,
    deliveryMethod: typeof r.deliveryMethod === 'string' ? r.deliveryMethod.trim().slice(0, 80) : undefined,
    fixedFeeBrl: typeof r.fixedFeeBrl === 'number' && Number.isFinite(r.fixedFeeBrl) ? r.fixedFeeBrl : null,
    sellerSharePercent:
      typeof r.sellerSharePercent === 'number' && Number.isFinite(r.sellerSharePercent)
        ? Math.max(0, Math.min(100, Math.round(r.sellerSharePercent)))
        : null,
    sellerSubsidyCapBrl:
      typeof r.sellerSubsidyCapBrl === 'number' && Number.isFinite(r.sellerSubsidyCapBrl)
        ? Math.max(0, r.sellerSubsidyCapBrl)
        : null,
    quoteBehavior,
    action: r.action === 'escalate' ? 'escalate' : 'reply',
    notes: typeof r.notes === 'string' ? r.notes.trim().slice(0, 260) : undefined,
  };
}

function normalizeOriginSpec(raw: unknown): CoachDeliveryOriginSpec | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
  const o = raw as Record<string, unknown>;
  return {
    publicLabel: typeof o.publicLabel === 'string' ? o.publicLabel.trim().slice(0, 120) : undefined,
    queryText: typeof o.queryText === 'string' ? o.queryText.trim().slice(0, 160) : undefined,
    cep: typeof o.cep === 'string' ? o.cep.trim().slice(0, 16) : undefined,
    city: typeof o.city === 'string' ? o.city.trim().slice(0, 80) : undefined,
    state: typeof o.state === 'string' ? o.state.trim().toUpperCase().slice(0, 2) : undefined,
  };
}

function normalizeRideEstimateSpec(raw: unknown): CoachRideEstimateSpec | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
  const r = raw as Record<string, unknown>;
  return {
    enabled: typeof r.enabled === 'boolean' ? r.enabled : undefined,
    baseFareBrl: typeof r.baseFareBrl === 'number' && Number.isFinite(r.baseFareBrl) ? Math.max(0, r.baseFareBrl) : undefined,
    perKmBrl: typeof r.perKmBrl === 'number' && Number.isFinite(r.perKmBrl) ? Math.max(0, r.perKmBrl) : undefined,
    minFareBrl: typeof r.minFareBrl === 'number' && Number.isFinite(r.minFareBrl) ? Math.max(0, r.minFareBrl) : undefined,
    serviceLabel: typeof r.serviceLabel === 'string' ? r.serviceLabel.trim().slice(0, 60) : undefined,
  };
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

  const tiersSpec = Array.isArray(o.tiersSpec)
    ? o.tiersSpec.map(normalizeTierSpec).filter((t): t is CoachDeliveryTierSpec => Boolean(t))
    : undefined;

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
    originSpec: normalizeOriginSpec(o.originSpec),
    rideEstimateSpec: normalizeRideEstimateSpec(o.rideEstimateSpec),
    tierSpec: normalizeTierSpec(o.tierSpec),
    tiersSpec: tiersSpec && tiersSpec.length > 0 ? tiersSpec : undefined,
    placeRuleSpec: normalizePlaceRuleSpec(o.placeRuleSpec),
  };
}

export function parseCoachResponseJson(
  rawText: string,
  options: { allowPlainTextFallback?: boolean } = {}
): CoachTurnResult {
  const { obj, candidate, noThink } = parseLlmJsonObject(rawText);

  if (obj) {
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
    next = dedupeStringList(incoming, maxCount, maxLen);
  } else if (op.mode === 'remove') {
    const targets = incoming.map((s) => s.toLowerCase());
    next = current.filter((item) => {
      const lower = item.toLowerCase();
      return !targets.some((t) => lower === t || (t.length >= 4 && lower.includes(t)));
    });
  } else {
    // add / append
    next = dedupeStringList([...current, ...incoming], maxCount, maxLen);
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
  if (partialMatches.length > 0) return partialMatches[0];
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

interface OpContext {
  draft: ExtensionStorageState;
  appliedChanges: CoachAppliedChange[];
  skippedNotes: string[];
  captureProfileUndo: () => void;
  captureStyleUndo: () => void;
  ensureStyleProfile: () => SellerStyleProfile;
  captureRulesUndo: () => void;
  captureProductUndo: (product: ProductItem) => void;
  captureDeliveryUndo: () => void;
}

const RULES_BOOL_FIELDS = new Set<keyof AutomationRules>([
  'enabled',
  'pauseOnHumanTakeover',
  'escalateOnMediaOnly',
  'escalateOnExternalLinks',
  'escalateOnTradeOffers',
  'autoScanUnreadThreads',
  'activeHoursEnabled',
]);

const RULES_NUM_BOUNDS: Partial<Record<keyof AutomationRules, [number, number]>> = {
  debounceSeconds: [1, 90],
  globalCooldownSeconds: [2, 300],
  maxAutoRepliesPerThread: [1, 15],
  minTypingDelayMs: [200, 15000],
  maxTypingDelayMs: [1000, 20000],
  humanTakeoverHours: [1, 168],
};

function applyStyleOperation(ctx: OpContext, op: CoachOperation): void {
  const { draft, appliedChanges, skippedNotes, captureStyleUndo, ensureStyleProfile } = ctx;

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
      } else if (val) {
        const existingLines = prev
          .split('\n')
          .map((l) => l.trim().toLowerCase())
          .filter(Boolean);
        if (!existingLines.includes(val.toLowerCase())) {
          next = (prev.trim() ? `${prev.trim()}\n${val}` : val).slice(0, 1200);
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
  }
}

function applyProfileOperation(ctx: OpContext, op: CoachOperation): void {
  const { draft, appliedChanges, skippedNotes, captureProfileUndo } = ctx;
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
    if ((v === 'friendly' || v === 'direct' || v === 'professional') && draft.sellerProfile.toneOfVoice !== v) {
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
}

function applyRulesOperation(ctx: OpContext, op: CoachOperation): void {
  const { draft, appliedChanges, skippedNotes, captureRulesUndo } = ctx;
  const f = op.targetField as keyof AutomationRules;

  if (RULES_BOOL_FIELDS.has(f)) {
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
  } else if (f in RULES_NUM_BOUNDS) {
    const n = parseNumberValue(op);
    const bounds = RULES_NUM_BOUNDS[f]!;
    if (n !== null) {
      let clamped = clampInt(n, bounds[0], bounds[1]);
      if (f === 'maxTypingDelayMs') {
        clamped = Math.max(draft.rules.minTypingDelayMs, clamped);
      }
      if (draft.rules[f] !== clamped) {
        captureRulesUndo();
        (draft.rules[f] as number) = clamped;
        if (f === 'minTypingDelayMs' && draft.rules.maxTypingDelayMs < clamped) {
          draft.rules.maxTypingDelayMs = clamped;
        }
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
}

function applyProductOperation(ctx: OpContext, op: CoachOperation): void {
  const { draft, appliedChanges, skippedNotes, captureProductUndo } = ctx;
  const product = resolveProduct(draft.products, op.productRef ?? '');
  if (!product) {
    skippedNotes.push(`Produto não encontrado para ajuste: "${op.productRef}"`);
    return;
  }

  if (op.op === 'product_upsert_faq') {
    const q = (op.faqQuestion ?? '').trim().slice(0, 180);
    const a = (op.faqAnswer ?? '').trim().slice(0, 420);
    if (!q || !a) {
      skippedNotes.push('FAQ ignorado (pergunta ou resposta vazia).');
      return;
    }
    captureProductUndo(product);
    const idx = product.faqs.findIndex((f) => f.question.trim().toLowerCase() === q.toLowerCase());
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
    return;
  }

  if (op.op === 'product_remove_faq') {
    const query = (op.faqQuestion || op.stringValue || '').trim().toLowerCase();
    if (!query) return;
    const nextFaqs = product.faqs.filter(
      (f) => !f.question.toLowerCase().includes(query) && !f.answer.toLowerCase().includes(query)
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
    return;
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
  } else if (f === 'title' || f === 'description' || f === 'pickupOverride' || f === 'deliveryOverride') {
    const prev = product[f];
    const val = (op.stringValue ?? '').trim();
    let next = prev;
    if (op.mode === 'clear') next = '';
    else if (op.mode === 'append' && val) next = prev.trim() ? `${prev.trim()}\n${val}` : val;
    else next = val;

    if (f === 'title' && !next) return;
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
}

function buildTierFromSpec(spec: CoachDeliveryTierSpec, existingId?: string): DeliveryZoneTier {
  const defaultLabel = describePolicyShort({
    label: spec.label ?? '',
    policyType: spec.policyType,
    deliveryMethod: spec.deliveryMethod,
    fixedFeeBrl: spec.fixedFeeBrl ?? undefined,
    perKmBrl: spec.perKmBrl ?? undefined,
    baseFeeBrl: spec.baseFeeBrl ?? undefined,
    sellerSharePercent: spec.sellerSharePercent ?? undefined,
    sellerSubsidyCapBrl: spec.sellerSubsidyCapBrl ?? undefined,
    quoteBehavior: spec.quoteBehavior ?? 'explain_rule',
    action: spec.action ?? 'reply',
    notes: spec.customInstruction,
  });
  return {
    id: existingId ?? crypto.randomUUID(),
    label: (spec.label?.trim() || defaultLabel).slice(0, 80),
    minKm: spec.minKm,
    maxKm: spec.maxKm ?? null,
    policyType: spec.policyType,
    deliveryMethod: spec.deliveryMethod,
    fixedFeeBrl: spec.fixedFeeBrl ?? undefined,
    perKmBrl: spec.perKmBrl ?? undefined,
    baseFeeBrl: spec.baseFeeBrl ?? undefined,
    sellerSharePercent: spec.sellerSharePercent ?? undefined,
    sellerSubsidyCapBrl: spec.sellerSubsidyCapBrl ?? undefined,
    quoteBehavior: spec.quoteBehavior ?? 'explain_rule',
    action: spec.action ?? 'reply',
    customInstruction: spec.customInstruction,
  };
}

function applyDeliveryOperation(ctx: OpContext, op: CoachOperation): void {
  const { draft, appliedChanges, skippedNotes, captureDeliveryUndo } = ctx;
  const gps = draft.deliveryGps;

  switch (op.op) {
    case 'delivery_set_setting': {
      const f = op.targetField;
      if (
        f === 'enabled' ||
        f === 'askLocationWhenMissing' ||
        f === 'allowMentionDistanceInReply'
      ) {
        const b = parseBooleanValue(op);
        if (b !== null && gps[f] !== b) {
          captureDeliveryUndo();
          gps[f] = b;
          const labels = {
            enabled: 'Sistema de Entrega & GPS',
            askLocationWhenMissing: 'Perguntar bairro/CEP quando faltar',
            allowMentionDistanceInReply: 'Mencionar distância aproximada',
          };
          appliedChanges.push({
            id: crypto.randomUUID(),
            domain: 'delivery',
            label: labels[f],
            summary: b ? 'Ativado' : 'Desativado',
          });
        }
      } else if (f === 'distanceMode') {
        const v = op.stringValue as DistanceCalculationMode;
        if ((v === 'driving_with_fallback' || v === 'straight_line_adjusted') && gps.distanceMode !== v) {
          captureDeliveryUndo();
          gps.distanceMode = v;
          appliedChanges.push({
            id: crypto.randomUUID(),
            domain: 'delivery',
            label: 'Cálculo de distância',
            summary: v === 'driving_with_fallback' ? 'Rota real (OSRM + fallback)' : 'Linha reta ajustada',
          });
        }
      } else if (f === 'onUnresolvedLocation') {
        const v = op.stringValue;
        if ((v === 'ask_cep_or_neighborhood' || v === 'escalate') && gps.onUnresolvedLocation !== v) {
          captureDeliveryUndo();
          gps.onUnresolvedLocation = v;
          appliedChanges.push({
            id: crypto.randomUUID(),
            domain: 'delivery',
            label: 'Local não localizado',
            summary: v === 'escalate' ? 'Encaminhar para revisão' : 'Pedir CEP ou bairro',
          });
        }
      } else if (f === 'extraNotes') {
        const prev = gps.extraNotes;
        const val = (op.stringValue ?? '').trim();
        let next = prev;
        if (op.mode === 'clear') next = '';
        else if (op.mode === 'append' && val) next = prev.trim() ? `${prev.trim()}\n${val}` : val;
        else next = val;
        next = next.slice(0, 800);
        if (next !== prev) {
          captureDeliveryUndo();
          gps.extraNotes = next;
          appliedChanges.push({
            id: crypto.randomUUID(),
            domain: 'delivery',
            label: 'Notas extras de entrega',
            summary: next ? clipText(next, 110) : 'Notas limpas',
          });
        }
      } else {
        skippedNotes.push(`Configuração de Entrega & GPS desconhecida: "${op.targetField}"`);
      }
      break;
    }

    case 'delivery_set_origin': {
      const spec = op.originSpec;
      if (!spec) {
        skippedNotes.push('Dados do ponto base ausentes.');
        break;
      }
      captureDeliveryUndo();
      const prevLabel = gps.origin.publicLabel;
      if (spec.publicLabel !== undefined) gps.origin.publicLabel = spec.publicLabel;
      if (spec.queryText !== undefined) gps.origin.queryText = spec.queryText;
      if (spec.cep !== undefined) gps.origin.cep = spec.cep || undefined;
      if (spec.city !== undefined) gps.origin.city = spec.city;
      if (spec.state !== undefined) gps.origin.state = spec.state;
      if (!gps.origin.publicLabel) {
        gps.origin.publicLabel = [gps.origin.city, gps.origin.state].filter(Boolean).join(' - ') || gps.origin.queryText;
      }
      if (!gps.origin.queryText) {
        gps.origin.queryText = gps.origin.cep || gps.origin.publicLabel;
      }
      if (!gps.enabled) {
        gps.enabled = true;
      }
      appliedChanges.push({
        id: crypto.randomUUID(),
        domain: 'delivery',
        label: 'Ponto base do GPS',
        summary: gps.origin.publicLabel || gps.origin.queryText,
        beforePreview: prevLabel || undefined,
        afterPreview: gps.origin.publicLabel || undefined,
      });
      break;
    }

    case 'delivery_set_ride_estimate': {
      const spec = op.rideEstimateSpec;
      if (!spec) {
        skippedNotes.push('Dados da estimativa de corrida ausentes.');
        break;
      }
      captureDeliveryUndo();
      if (spec.enabled !== undefined) gps.rideEstimate.enabled = spec.enabled;
      if (spec.baseFareBrl !== undefined) gps.rideEstimate.baseFareBrl = Number(spec.baseFareBrl.toFixed(2));
      if (spec.perKmBrl !== undefined) gps.rideEstimate.perKmBrl = Number(spec.perKmBrl.toFixed(2));
      if (spec.minFareBrl !== undefined) gps.rideEstimate.minFareBrl = Number(spec.minFareBrl.toFixed(2));
      if (spec.serviceLabel !== undefined && spec.serviceLabel.trim()) {
        gps.rideEstimate.serviceLabel = spec.serviceLabel.trim();
      }
      appliedChanges.push({
        id: crypto.randomUUID(),
        domain: 'delivery',
        label: 'Estimativa de corrida',
        summary: `${gps.rideEstimate.enabled ? 'Ativa' : 'Desativada'} · R$ ${gps.rideEstimate.baseFareBrl} + R$ ${gps.rideEstimate.perKmBrl}/km (${gps.rideEstimate.serviceLabel})`,
      });
      break;
    }

    case 'delivery_replace_tiers': {
      if (!op.tiersSpec || op.tiersSpec.length === 0) {
        skippedNotes.push('Lista de faixas de entrega vazia.');
        break;
      }
      captureDeliveryUndo();
      const nextTiers = normalizeDeliveryTiers(
        op.tiersSpec.slice(0, 20).map((spec) => buildTierFromSpec(spec))
      );
      gps.tiers = nextTiers;
      gps.enabled = true;
      appliedChanges.push({
        id: crypto.randomUUID(),
        domain: 'delivery',
        label: 'Faixas de raio de entrega',
        summary: `${nextTiers.length} faixa(s): ${nextTiers
          .map((t) => `${t.minKm}-${t.maxKm === null ? '∞' : t.maxKm}km (${t.label})`)
          .join(' · ')}`,
      });
      break;
    }

    case 'delivery_upsert_tier': {
      if (!op.tierSpec) {
        skippedNotes.push('Dados da faixa de entrega ausentes.');
        break;
      }
      captureDeliveryUndo();
      const spec = op.tierSpec;
      const existingIdx = gps.tiers.findIndex(
        (t) =>
          (spec.label && t.label.toLowerCase() === spec.label.toLowerCase()) ||
          (t.minKm === spec.minKm && t.maxKm === (spec.maxKm ?? null))
      );
      const nextTier = buildTierFromSpec(
        spec,
        existingIdx >= 0 ? gps.tiers[existingIdx].id : undefined
      );
      if (existingIdx >= 0) {
        gps.tiers[existingIdx] = nextTier;
      } else {
        gps.tiers.push(nextTier);
      }
      gps.tiers = normalizeDeliveryTiers(gps.tiers).slice(0, 20);
      gps.enabled = true;
      appliedChanges.push({
        id: crypto.randomUUID(),
        domain: 'delivery',
        label: existingIdx >= 0 ? 'Faixa atualizada' : 'Nova faixa de entrega',
        summary: `${nextTier.minKm} a ${nextTier.maxKm === null ? '∞' : `${nextTier.maxKm} km`} · ${nextTier.label}`,
      });
      break;
    }

    case 'delivery_remove_tier': {
      if (gps.tiers.length === 0) break;
      captureDeliveryUndo();
      const prevLen = gps.tiers.length;
      if (op.mode === 'clear') {
        gps.tiers = [];
      } else {
        const query = (op.stringValue ?? '').trim().toLowerCase();
        const idxNum = Number(query);
        if (Number.isInteger(idxNum) && idxNum >= 1 && idxNum <= gps.tiers.length) {
          gps.tiers = gps.tiers.filter((_, i) => i !== idxNum - 1);
        } else if (query) {
          gps.tiers = gps.tiers.filter((t) => !t.label.toLowerCase().includes(query));
        }
      }
      if (gps.tiers.length !== prevLen) {
        appliedChanges.push({
          id: crypto.randomUUID(),
          domain: 'delivery',
          label: 'Faixas de entrega',
          summary: `${prevLen - gps.tiers.length} faixa(s) removida(s)`,
        });
      }
      break;
    }

    case 'delivery_upsert_place_rule': {
      const spec = op.placeRuleSpec;
      if (!spec) {
        skippedNotes.push('Dados da exceção de local ausentes.');
        break;
      }
      captureDeliveryUndo();
      const existingIdx = gps.placeRules.findIndex(
        (r) => r.placeName.toLowerCase() === spec.placeName.toLowerCase()
      );
      const nextRule: DeliveryPlaceRule = {
        id: existingIdx >= 0 ? gps.placeRules[existingIdx].id : crypto.randomUUID(),
        kind: spec.kind,
        placeName: spec.placeName,
        aliases: spec.aliases ?? [],
        city: spec.city,
        state: spec.state,
        policyType: spec.policyType ?? (spec.kind === 'blocked' ? 'no_delivery' : 'custom'),
        deliveryMethod: spec.deliveryMethod,
        fixedFeeBrl: spec.fixedFeeBrl ?? undefined,
        sellerSharePercent: spec.sellerSharePercent ?? undefined,
        sellerSubsidyCapBrl: spec.sellerSubsidyCapBrl ?? undefined,
        quoteBehavior: spec.quoteBehavior ?? 'explain_rule',
        action: spec.action ?? 'reply',
        notes: spec.notes,
      };
      if (existingIdx >= 0) {
        gps.placeRules[existingIdx] = nextRule;
      } else {
        gps.placeRules.push(nextRule);
      }
      gps.placeRules = gps.placeRules.slice(0, 60);
      gps.enabled = true;
      appliedChanges.push({
        id: crypto.randomUUID(),
        domain: 'delivery',
        label: nextRule.kind === 'blocked' ? 'Local bloqueado' : 'Exceção de local',
        summary: `${nextRule.placeName} → ${describePolicyShort({
          label: nextRule.placeName,
          policyType: nextRule.policyType,
          deliveryMethod: nextRule.deliveryMethod,
          fixedFeeBrl: nextRule.fixedFeeBrl,
          sellerSharePercent: nextRule.sellerSharePercent,
          sellerSubsidyCapBrl: nextRule.sellerSubsidyCapBrl,
          quoteBehavior: nextRule.quoteBehavior,
          action: nextRule.action,
          notes: nextRule.notes,
        })}`,
      });
      break;
    }

    case 'delivery_remove_place_rule': {
      if (gps.placeRules.length === 0) break;
      captureDeliveryUndo();
      const prevLen = gps.placeRules.length;
      if (op.mode === 'clear') {
        gps.placeRules = [];
      } else {
        const query = (op.stringValue ?? op.placeRuleSpec?.placeName ?? '').trim().toLowerCase();
        if (query) {
          gps.placeRules = gps.placeRules.filter(
            (r) =>
              !r.placeName.toLowerCase().includes(query) &&
              !r.aliases.some((a) => a.toLowerCase().includes(query))
          );
        }
      }
      if (gps.placeRules.length !== prevLen) {
        appliedChanges.push({
          id: crypto.randomUUID(),
          domain: 'delivery',
          label: 'Exceções de local',
          summary: `${prevLen - gps.placeRules.length} local(is) removido(s)`,
        });
      }
      break;
    }
  }
}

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
  const captureDeliveryUndo = () => {
    if (!undoSnapshot.deliveryGps) {
      undoSnapshot.deliveryGps = structuredClone(draft.deliveryGps);
    }
  };

  const ctx: OpContext = {
    draft,
    appliedChanges,
    skippedNotes,
    captureProfileUndo,
    captureStyleUndo,
    ensureStyleProfile,
    captureRulesUndo,
    captureProductUndo,
    captureDeliveryUndo,
  };

  for (const op of operations) {
    if (op.op.startsWith('style_')) applyStyleOperation(ctx, op);
    else if (op.op === 'profile_set_field') applyProfileOperation(ctx, op);
    else if (op.op === 'rules_set_field') applyRulesOperation(ctx, op);
    else if (op.op.startsWith('product_')) applyProductOperation(ctx, op);
    else if (op.op.startsWith('delivery_')) applyDeliveryOperation(ctx, op);
  }

  if (productUndoMap.size > 0) {
    undoSnapshot.products = Array.from(productUndoMap.values());
  }

  const hasUndo =
    Boolean(undoSnapshot.sellerProfile) ||
    Boolean(undoSnapshot.styleLearning) ||
    Boolean(undoSnapshot.rules) ||
    Boolean(undoSnapshot.products?.length) ||
    Boolean(undoSnapshot.deliveryGps);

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

  if (snapshot.deliveryGps) {
    draft.deliveryGps = structuredClone(snapshot.deliveryGps);
    reverted = true;
  }

  return reverted;
}

export async function runCoachChatTurn(
  state: ExtensionStorageState,
  userMessage: string,
  fetchImpl: typeof fetch = fetch
): Promise<CoachTurnResult> {
  return generateParsedJsonWithRetry({
    providerConfig: state.provider,
    prompt: buildCoachPrompt(state, userMessage),
    openRouterSchema: COACH_OPENROUTER_SCHEMA,
    geminiSchema: COACH_GEMINI_SCHEMA,
    maxTokens: 2200,
    retryMaxTokens: 2400,
    temperature: 0.25,
    retryInstruction:
      'ATENÇÃO CRÍTICA: Sua resposta anterior falhou no parser JSON. Responda AGORA exclusivamente com um único objeto JSON válido começando com { e terminando com }, no formato {"reply":"...","operations":[]}, sem <think>, sem markdown e sem texto fora do JSON.',
    parse: (rawText, isRetry) =>
      parseCoachResponseJson(rawText, { allowPlainTextFallback: isRetry }),
    fetchImpl,
  });
}
