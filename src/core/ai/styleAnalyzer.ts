import type {
  ProviderConfig,
  SellerProfile,
  SellerStyleProfile,
  SellerStyleSample,
  SellerStyleWritingMechanics,
  StyleFewShotExample,
} from '../../shared/types';
import type { BuiltPrompt } from './promptBuilder';
import { generateStructuredJson } from './provider';

export interface StyleStudyResult {
  profile: SellerStyleProfile;
  analyzedSamples: number;
  usage?: {
    promptTokens?: number;
    completionTokens?: number;
    totalTokens?: number;
  };
}

export const STYLE_STUDY_OPENROUTER_SCHEMA = {
  name: 'marketplace_seller_style_study',
  strict: true,
  schema: {
    type: 'object',
    additionalProperties: false,
    properties: {
      summary: { type: 'string' },
      greetings: { type: 'array', items: { type: 'string' } },
      closings: { type: 'array', items: { type: 'string' } },
      vocabularyAndSlang: { type: 'array', items: { type: 'string' } },
      avoidPhrases: { type: 'array', items: { type: 'string' } },
      writingMechanics: {
        type: 'object',
        additionalProperties: false,
        properties: {
          avgLength: { type: 'string', enum: ['very_short', 'short', 'medium'] },
          capitalization: { type: 'string', enum: ['standard', 'relaxed_lowercase', 'mixed'] },
          punctuationStyle: { type: 'string' },
          emojiUsage: { type: 'string', enum: ['none', 'rare', 'moderate'] },
          favoriteEmojis: { type: 'array', items: { type: 'string' } },
          usesShortBursts: { type: 'boolean' },
        },
        required: [
          'avgLength',
          'capitalization',
          'punctuationStyle',
          'emojiUsage',
          'favoriteEmojis',
          'usesShortBursts',
        ],
      },
      situationalPatterns: {
        type: 'object',
        additionalProperties: false,
        properties: {
          availability: { type: 'string' },
          negotiation: { type: 'string' },
          pickupAndLocation: { type: 'string' },
          delivery: { type: 'string' },
          scheduling: { type: 'string' },
        },
        required: [
          'availability',
          'negotiation',
          'pickupAndLocation',
          'delivery',
          'scheduling',
        ],
      },
      styleGuidelines: { type: 'array', items: { type: 'string' } },
      fewShotExamples: {
        type: 'array',
        items: {
          type: 'object',
          additionalProperties: false,
          properties: {
            situation: { type: 'string' },
            buyerMessage: { type: 'string' },
            sellerReply: { type: 'string' },
          },
          required: ['situation', 'buyerMessage', 'sellerReply'],
        },
      },
    },
    required: [
      'summary',
      'greetings',
      'closings',
      'vocabularyAndSlang',
      'avoidPhrases',
      'writingMechanics',
      'situationalPatterns',
      'styleGuidelines',
      'fewShotExamples',
    ],
  },
};

export const STYLE_STUDY_GEMINI_SCHEMA = {
  type: 'OBJECT',
  properties: {
    summary: { type: 'STRING' },
    greetings: { type: 'ARRAY', items: { type: 'STRING' } },
    closings: { type: 'ARRAY', items: { type: 'STRING' } },
    vocabularyAndSlang: { type: 'ARRAY', items: { type: 'STRING' } },
    avoidPhrases: { type: 'ARRAY', items: { type: 'STRING' } },
    writingMechanics: {
      type: 'OBJECT',
      properties: {
        avgLength: { type: 'STRING', enum: ['very_short', 'short', 'medium'] },
        capitalization: { type: 'STRING', enum: ['standard', 'relaxed_lowercase', 'mixed'] },
        punctuationStyle: { type: 'STRING' },
        emojiUsage: { type: 'STRING', enum: ['none', 'rare', 'moderate'] },
        favoriteEmojis: { type: 'ARRAY', items: { type: 'STRING' } },
        usesShortBursts: { type: 'BOOLEAN' },
      },
      required: [
        'avgLength',
        'capitalization',
        'punctuationStyle',
        'emojiUsage',
        'favoriteEmojis',
        'usesShortBursts',
      ],
    },
    situationalPatterns: {
      type: 'OBJECT',
      properties: {
        availability: { type: 'STRING' },
        negotiation: { type: 'STRING' },
        pickupAndLocation: { type: 'STRING' },
        delivery: { type: 'STRING' },
        scheduling: { type: 'STRING' },
      },
      required: [
        'availability',
        'negotiation',
        'pickupAndLocation',
        'delivery',
        'scheduling',
      ],
    },
    styleGuidelines: { type: 'ARRAY', items: { type: 'STRING' } },
    fewShotExamples: {
      type: 'ARRAY',
      items: {
        type: 'OBJECT',
        properties: {
          situation: { type: 'STRING' },
          buyerMessage: { type: 'STRING' },
          sellerReply: { type: 'STRING' },
        },
        required: ['situation', 'buyerMessage', 'sellerReply'],
      },
    },
  },
  required: [
    'summary',
    'greetings',
    'closings',
    'vocabularyAndSlang',
    'avoidPhrases',
    'writingMechanics',
    'situationalPatterns',
    'styleGuidelines',
    'fewShotExamples',
  ],
};

export function hasMeaningfulStyleProfile(
  profile: SellerStyleProfile | null | undefined
): profile is SellerStyleProfile {
  if (!profile) return false;
  return Boolean(
    profile.summary.trim() ||
      profile.styleGuidelines.length > 0 ||
      profile.fewShotExamples.length > 0 ||
      profile.customNotes.trim() ||
      profile.greetings.length > 0 ||
      profile.closings.length > 0 ||
      profile.vocabularyAndSlang.length > 0 ||
      profile.avoidPhrases.length > 0 ||
      profile.writingMechanics.punctuationStyle.trim() ||
      profile.writingMechanics.capitalization !== 'standard' ||
      profile.writingMechanics.emojiUsage !== 'none' ||
      profile.writingMechanics.favoriteEmojis.length > 0 ||
      profile.writingMechanics.usesShortBursts ||
      profile.situationalPatterns.availability.trim() ||
      profile.situationalPatterns.negotiation.trim() ||
      profile.situationalPatterns.pickupAndLocation.trim() ||
      profile.situationalPatterns.delivery.trim() ||
      profile.situationalPatterns.scheduling.trim()
  );
}

export function selectSamplesForStudy(
  samples: SellerStyleSample[],
  maxCount = 60
): SellerStyleSample[] {
  const highPriority = samples
    .filter((s) => s.source === 'review_edit' || s.source === 'manual')
    .sort((a, b) => b.capturedAt - a.capturedAt)
    .slice(0, Math.min(30, maxCount));

  const remainingSlots = Math.max(0, maxCount - highPriority.length);
  const regular = samples
    .filter((s) => s.source !== 'review_edit' && s.source !== 'manual')
    .sort((a, b) => b.capturedAt - a.capturedAt)
    .slice(0, remainingSlots);

  return [...highPriority, ...regular];
}

export function buildStyleStudyPrompt(
  samples: SellerStyleSample[],
  sellerProfile: SellerProfile,
  previousProfile?: SellerStyleProfile | null
): BuiltPrompt {
  const selected = selectSamplesForStudy(samples, 60);
  const reviewEdits = selected.filter((s) => s.source === 'review_edit');
  const otherSamples = selected.filter((s) => s.source !== 'review_edit');

  const systemPrompt = [
    'Você é um especialista em estilística conversacional em português do Brasil (PT-BR) e atendimento humanizado no Facebook Marketplace.',
    'Sua tarefa é estudar amostras REAIS de mensagens enviadas por um vendedor e gerar um Perfil Comportamental de Estilo estruturado para que um assistente de IA escreva de forma praticamente indistinguível do vendedor humano.',
    '',
    'REGRAS INVIOLÁVEIS:',
    '1. Foque 100% em COMO o vendedor escreve: saudações, fechamentos, vocabulário, abreviações ("vc", "pra", "tá", "blz", "q", etc.), tamanho das mensagens, uso de maiúsculas/minúsculas, pontuação, ritmo, emojis, hábito de mandar várias mensagens curtas separadas (`usesShortBursts: true` quando aparecem várias entradas com `[várias msgs curtas seguidas]` ou quebras naturais de chat) e jeito de lidar com cada situação.',
    '2. NUNCA inclua no perfil ou nos exemplos: endereços completos, números de casa/apartamento, telefones/WhatsApp, CPFs, chaves Pix, nomes de compradores ou preços/especificações fixas de um anúncio específico.',
    '3. Se uma amostra real mencionar um bairro/preço específico de um produto antigo, extraia o PADRÃO de comportamento (ex.: "fala o bairro direto e combina retirada") e generalize qualquer exemplo em `fewShotExamples` para que sirva apenas de referência de estilo.',
    '4. Dê PESO MÁXIMO ao bloco "CORREÇÕES MANUAIS DO VENDEDOR SOBRE A IA" (quando presente): ali você vê exatamente o que o vendedor achou robótico ou diferente do jeito dele.',
    '5. `avoidPhrases`: liste 4 a 8 expressões robóticas ou formais demais que o vendedor claramente evita (ex.: "Prezado", "Fico à disposição", "Atenciosamente", "Excelente escolha").',
    '6. `styleGuidelines`: escreva de 5 a 8 diretrizes práticas, diretas e acionáveis em PT-BR para a IA imitar o vendedor.',
    '7. `fewShotExamples`: selecione ou adapte 4 a 6 pares reais curtos (`situation`, `buyerMessage`, `sellerReply`) que melhor representem a voz autêntica do vendedor em situações variadas (disponibilidade, localização, negociação, entrega, dúvidas).',
    '8. `situationalPatterns`: para cada situação (`availability`, `negotiation`, `pickupAndLocation`, `delivery`, `scheduling`), descreva brevemente como esse vendedor costuma reagir; se não houver evidência nas amostras para alguma situação, deixe string vazia "".',
    '9. Responda EXCLUSIVAMENTE com um único objeto JSON válido seguindo o schema, sem <think>, sem markdown e sem texto fora do JSON.',
  ].join('\n');

  const userParts: string[] = [
    '=== CONTEXTO DO VENDEDOR (apenas referência) ===',
    `Nome: ${sellerProfile.sellerName || 'Não informado'}`,
    `Tom configurado anteriormente: ${sellerProfile.toneOfVoice}`,
    `Total de amostras selecionadas: ${selected.length}`,
  ];

  if (previousProfile?.customNotes?.trim()) {
    userParts.push(
      '',
      '=== PREFERÊNCIAS EXPLÍCITAS DO VENDEDOR (respeitar sempre) ===',
      previousProfile.customNotes.trim()
    );
  }

  if (reviewEdits.length > 0) {
    userParts.push(
      '',
      '=== CORREÇÕES MANUAIS DO VENDEDOR SOBRE A IA (PRIORIDADE MÁXIMA) ==='
    );
    for (const s of reviewEdits) {
      const lines: string[] = [];
      if (s.buyerMessage) lines.push(`Comprador: "${s.buyerMessage}"`);
      if (s.originalAiDraft) lines.push(`IA havia sugerido: "${s.originalAiDraft}"`);
      lines.push(`Vendedor real escreveu: "${s.sellerReply}"`);
      userParts.push(`- ${lines.join(' | ')}`);
    }
  }

  if (otherSamples.length > 0) {
    userParts.push('', '=== MENSAGENS REAIS DO VENDEDOR EM CONVERSAS ===');
    for (const s of otherSamples) {
      const burstTag = s.wasMultiBubble ? ' [várias msgs curtas seguidas]' : '';
      if (s.buyerMessage) {
        userParts.push(`- Comprador: "${s.buyerMessage}" → Vendedor${burstTag}: "${s.sellerReply}"`);
      } else {
        userParts.push(`- Vendedor${burstTag}: "${s.sellerReply}"`);
      }
    }
  }

  userParts.push(
    '',
    'Analise o padrão real de escrita e comportamento acima e retorne apenas o JSON do perfil de estilo.'
  );

  return {
    systemPrompt,
    userPrompt: userParts.join('\n'),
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

function cleanStringList(raw: unknown, maxItems: number, maxLen: number): string[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of raw) {
    if (typeof item !== 'string') continue;
    const trimmed = item.trim().slice(0, maxLen);
    if (!trimmed) continue;
    const key = trimmed.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(trimmed);
    if (out.length >= maxItems) break;
  }
  return out;
}

function cleanShortText(raw: unknown, maxLen: number): string {
  return typeof raw === 'string' ? raw.trim().slice(0, maxLen) : '';
}

export function parseStyleStudyJson(
  rawText: string,
  previousProfile?: SellerStyleProfile | null,
  analyzedSampleCount = 0,
  modelName?: string
): SellerStyleProfile {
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

  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    const preview = candidate.replace(/\s+/g, ' ').slice(0, 140);
    throw new Error(
      `A IA não retornou JSON válido ao estudar o estilo do vendedor${preview ? ` (recebido: "${preview}")` : ' (resposta vazia)'}.`
    );
  }

  const obj = parsed as Record<string, unknown>;
  const rawMech =
    obj.writingMechanics && typeof obj.writingMechanics === 'object'
      ? (obj.writingMechanics as Record<string, unknown>)
      : {};
  const rawSit =
    obj.situationalPatterns && typeof obj.situationalPatterns === 'object'
      ? (obj.situationalPatterns as Record<string, unknown>)
      : {};

  const avgLength: SellerStyleWritingMechanics['avgLength'] =
    rawMech.avgLength === 'very_short' ||
    rawMech.avgLength === 'short' ||
    rawMech.avgLength === 'medium'
      ? rawMech.avgLength
      : 'short';

  const capitalization: SellerStyleWritingMechanics['capitalization'] =
    rawMech.capitalization === 'standard' ||
    rawMech.capitalization === 'relaxed_lowercase' ||
    rawMech.capitalization === 'mixed'
      ? rawMech.capitalization
      : 'standard';

  const emojiUsage: SellerStyleWritingMechanics['emojiUsage'] =
    rawMech.emojiUsage === 'none' ||
    rawMech.emojiUsage === 'rare' ||
    rawMech.emojiUsage === 'moderate'
      ? rawMech.emojiUsage
      : 'none';

  const fewShotExamples: StyleFewShotExample[] = Array.isArray(obj.fewShotExamples)
    ? obj.fewShotExamples
        .filter((v): v is Record<string, unknown> => Boolean(v && typeof v === 'object'))
        .map((ex) => ({
          id: crypto.randomUUID(),
          situation: cleanShortText(ex.situation, 60) || 'atendimento',
          buyerMessage: cleanShortText(ex.buyerMessage, 220),
          sellerReply: cleanShortText(ex.sellerReply, 320),
        }))
        .filter((ex) => ex.buyerMessage.length >= 2 && ex.sellerReply.length >= 2)
        .slice(0, 6)
    : [];

  return {
    summary: cleanShortText(obj.summary, 420),
    greetings: cleanStringList(obj.greetings, 8, 60),
    closings: cleanStringList(obj.closings, 8, 80),
    vocabularyAndSlang: cleanStringList(obj.vocabularyAndSlang, 16, 40),
    avoidPhrases: cleanStringList(obj.avoidPhrases, 12, 80),
    writingMechanics: {
      avgLength,
      capitalization,
      punctuationStyle: cleanShortText(rawMech.punctuationStyle, 180),
      emojiUsage,
      favoriteEmojis: cleanStringList(rawMech.favoriteEmojis, 6, 12),
      usesShortBursts: Boolean(rawMech.usesShortBursts),
    },
    situationalPatterns: {
      availability: cleanShortText(rawSit.availability, 220),
      negotiation: cleanShortText(rawSit.negotiation, 220),
      pickupAndLocation: cleanShortText(rawSit.pickupAndLocation, 220),
      delivery: cleanShortText(rawSit.delivery, 220),
      scheduling: cleanShortText(rawSit.scheduling, 220),
    },
    styleGuidelines: cleanStringList(obj.styleGuidelines, 10, 220),
    fewShotExamples,
    // Preserva sempre as notas manuais do vendedor entre re-estudos automáticos
    customNotes: previousProfile?.customNotes ?? '',
    lastStudiedAt: Date.now(),
    lastStudiedModel: modelName,
    analyzedSampleCount,
  };
}

export async function studySellerStyleWithAI(
  providerConfig: ProviderConfig,
  samples: SellerStyleSample[],
  sellerProfile: SellerProfile,
  previousProfile?: SellerStyleProfile | null,
  modelName?: string,
  fetchImpl: typeof fetch = fetch
): Promise<StyleStudyResult> {
  const selected = selectSamplesForStudy(samples, 60);
  if (selected.length === 0) {
    throw new Error('Nenhuma amostra real do vendedor disponível para estudo.');
  }

  const prompt = buildStyleStudyPrompt(selected, sellerProfile, previousProfile);
  const callModel = (activePrompt: BuiltPrompt, maxTokens: number) =>
    generateStructuredJson(
      providerConfig,
      activePrompt,
      {
        openRouterSchema: STYLE_STUDY_OPENROUTER_SCHEMA,
        geminiSchema: STYLE_STUDY_GEMINI_SCHEMA,
        maxTokens,
        temperature: 0.2,
      },
      fetchImpl
    );

  const first = await callModel(prompt, 3200);
  try {
    const profile = parseStyleStudyJson(first.text, previousProfile, selected.length, modelName);
    return {
      profile,
      analyzedSamples: selected.length,
      usage: first.usage,
    };
  } catch {
    const retryPrompt: BuiltPrompt = {
      systemPrompt: `${prompt.systemPrompt}\n\nATENÇÃO CRÍTICA: Sua resposta anterior falhou no parser JSON. Responda AGORA exclusivamente com um único objeto JSON válido começando com { e terminando com }, conciso, sem <think>, sem markdown e sem texto fora do JSON.`,
      userPrompt: prompt.userPrompt,
    };
    const second = await callModel(retryPrompt, 3500);
    const profile = parseStyleStudyJson(second.text, previousProfile, selected.length, modelName);
    return {
      profile,
      analyzedSamples: selected.length,
      usage: {
        promptTokens: (first.usage?.promptTokens ?? 0) + (second.usage?.promptTokens ?? 0) || undefined,
        completionTokens:
          (first.usage?.completionTokens ?? 0) + (second.usage?.completionTokens ?? 0) || undefined,
        totalTokens: (first.usage?.totalTokens ?? 0) + (second.usage?.totalTokens ?? 0) || undefined,
      },
    };
  }
}
