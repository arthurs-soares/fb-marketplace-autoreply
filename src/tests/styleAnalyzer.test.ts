import { describe, expect, it, vi } from 'vitest';
import {
  AUTO_STUDY_COOLDOWN_MS,
  shouldTriggerAutoStyleStudy,
} from '../background/stylePipeline';
import {
  buildStyleStudyPrompt,
  parseStyleStudyJson,
  studySellerStyleWithAI,
} from '../core/ai/styleAnalyzer';
import {
  createDefaultState,
  DEFAULT_PROVIDER_CONFIG,
  DEFAULT_SELLER_PROFILE,
} from '../shared/defaults';
import type { SellerStyleProfile, SellerStyleSample } from '../shared/types';

const sampleList: SellerStyleSample[] = [
  {
    id: 's1',
    threadId: 't1',
    source: 'review_edit',
    buyerMessage: 'Oi, aceita 180?',
    originalAiDraft: 'Olá! Infelizmente não consigo aceitar esse valor.',
    sellerReply: 'opa, 180 fica apertado, consigo fechar em 210 no pix',
    capturedAt: 2000,
  },
  {
    id: 's2',
    threadId: 't2',
    source: 'passive_chat',
    buyerMessage: 'Ainda disponível?',
    sellerReply: 'opa, tá disponível sim!',
    capturedAt: 1500,
  },
  {
    id: 's3',
    threadId: 't3',
    source: 'inbox_scan',
    buyerMessage: 'Qual bairro?',
    sellerReply: 'tô aqui perto do metrô, qualquer coisa combinamos certinho',
    wasMultiBubble: true,
    capturedAt: 1000,
  },
];

const validStyleJson = {
  summary: 'Vendedor informal, direto e simpático, escreve em minúsculas com saudações leves.',
  greetings: ['opa', 'fala!'],
  closings: ['qualquer coisa só chamar'],
  vocabularyAndSlang: ['tá', 'vc', 'pix', 'certinho'],
  avoidPhrases: ['Prezado', 'Fico à disposição', 'Infelizmente'],
  writingMechanics: {
    avgLength: 'short',
    capitalization: 'relaxed_lowercase',
    punctuationStyle: 'raramente usa ponto final, usa ! em confirmações',
    emojiUsage: 'none',
    favoriteEmojis: [],
    usesShortBursts: true,
  },
  situationalPatterns: {
    availability: 'Confirma rápido começando com "opa, tá disponível sim!"',
    negotiation: 'Recusa desconto com leveza usando "fica apertado" e já propõe contraproposta.',
    pickupAndLocation: 'Passa a referência de forma direta.',
    delivery: '',
    scheduling: 'Combina de forma flexível com "qualquer coisa combinamos certinho".',
  },
  styleGuidelines: [
    'Comece respostas com "opa" quando soar natural',
    'Escreva em frases curtas e diretas sem formalidade excessiva',
  ],
  fewShotExamples: [
    {
      situation: 'disponibilidade',
      buyerMessage: 'Ainda disponível?',
      sellerReply: 'opa, tá disponível sim!',
    },
  ],
};

describe('styleAnalyzer', () => {
  it('monta prompt destacando correções manuais da Revisão e notas fixas do vendedor', () => {
    const prevProfile: SellerStyleProfile = {
      ...validStyleJson,
      writingMechanics: {
        ...validStyleJson.writingMechanics,
        avgLength: 'short',
        capitalization: 'relaxed_lowercase',
        emojiUsage: 'none',
      },
      fewShotExamples: [],
      customNotes: 'Nunca chamar o cliente de senhor.',
      analyzedSampleCount: 3,
    };

    const prompt = buildStyleStudyPrompt(sampleList, DEFAULT_SELLER_PROFILE, prevProfile);
    expect(prompt.userPrompt).toContain('CORREÇÕES MANUAIS DO VENDEDOR SOBRE A IA');
    expect(prompt.userPrompt).toContain('IA havia sugerido:');
    expect(prompt.userPrompt).toContain('Nunca chamar o cliente de senhor.');
    expect(prompt.userPrompt).toContain('[várias msgs curtas seguidas]');
  });

  it('parseia JSON com <think>, fences e vírgulas extras preservando customNotes anteriores', () => {
    const raw = `<think>analisando estilo...</think>\n\`\`\`json\n${JSON.stringify(
      validStyleJson
    ).replace('"usesShortBursts":true}', '"usesShortBursts":true,}')}\n\`\`\``;

    const prevProfile: SellerStyleProfile = {
      ...validStyleJson,
      writingMechanics: {
        ...validStyleJson.writingMechanics,
        avgLength: 'short',
        capitalization: 'relaxed_lowercase',
        emojiUsage: 'none',
      },
      fewShotExamples: [],
      customNotes: 'Minha nota fixa preservada.',
      analyzedSampleCount: 2,
    };

    const parsed = parseStyleStudyJson(raw, prevProfile, 3, 'gemini-2.5-flash');
    expect(parsed.summary).toContain('informal');
    expect(parsed.greetings).toEqual(['opa', 'fala!']);
    expect(parsed.writingMechanics.capitalization).toBe('relaxed_lowercase');
    expect(parsed.fewShotExamples).toHaveLength(1);
    expect(parsed.customNotes).toBe('Minha nota fixa preservada.');
    expect(parsed.analyzedSampleCount).toBe(3);
    expect(parsed.lastStudiedModel).toBe('gemini-2.5-flash');
  });

  it('executa studySellerStyleWithAI no Gemini e faz retry automático no OpenRouter em resposta inválida', async () => {
    const mockFetch = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            choices: [{ message: { content: 'Aqui está o resumo fora do JSON...' } }],
          }),
          { status: 200 }
        )
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            choices: [{ message: { content: JSON.stringify(validStyleJson) } }],
            usage: { prompt_tokens: 300, completion_tokens: 180, total_tokens: 480 },
          }),
          { status: 200 }
        )
      );

    const cfg = structuredClone(DEFAULT_PROVIDER_CONFIG);
    cfg.activeProvider = 'openrouter';
    cfg.openrouter.apiKey = 'sk-or-test';
    cfg.openrouter.authMethod = 'api_key';
    cfg.openrouter.selectedModel = 'google/gemini-2.5-flash';

    const result = await studySellerStyleWithAI(
      cfg,
      sampleList,
      DEFAULT_SELLER_PROFILE,
      null,
      cfg.openrouter.selectedModel,
      mockFetch as unknown as typeof fetch
    );

    expect(mockFetch).toHaveBeenCalledTimes(2);
    expect(result.analyzedSamples).toBe(3);
    expect(result.profile.vocabularyAndSlang).toContain('tá');
    expect(result.usage?.totalTokens).toBe(480);
  });
});

describe('shouldTriggerAutoStyleStudy', () => {
  it('dispara primeiro estudo ao atingir minSamplesForFirstStudy e re-estudo após lote + cooldown', () => {
    const state = createDefaultState();
    state.provider.activeProvider = 'gemini';
    state.provider.gemini.apiKey = 'AIzaTest';
    state.styleLearning.minSamplesForFirstStudy = 3;
    state.styleLearning.reStudyEveryNSamples = 4;

    // 2 amostras -> ainda não dispara
    state.styleLearning.samples = sampleList.slice(0, 2);
    expect(shouldTriggerAutoStyleStudy(state, 100_000, false)).toBe(false);

    // 3 amostras -> dispara 1º estudo
    state.styleLearning.samples = sampleList;
    expect(shouldTriggerAutoStyleStudy(state, 100_000, false)).toBe(true);

    // Durante scan ativo -> não dispara ainda
    state.styleLearning.scanStatus.running = true;
    expect(shouldTriggerAutoStyleStudy(state, 100_000, false)).toBe(false);
    state.styleLearning.scanStatus.running = false;

    // Após já ter perfil estudado, exige novas amostras + cooldown de 15 min
    state.styleLearning.profile = parseStyleStudyJson(JSON.stringify(validStyleJson), null, 3);
    state.styleLearning.lastAutoStudyAttemptAt = 100_000;
    state.styleLearning.newSamplesSinceLastStudy = 3;
    expect(shouldTriggerAutoStyleStudy(state, 100_000 + AUTO_STUDY_COOLDOWN_MS + 1000, false)).toBe(
      false
    );

    state.styleLearning.newSamplesSinceLastStudy = 4;
    // Ainda dentro do cooldown -> false
    expect(shouldTriggerAutoStyleStudy(state, 100_000 + 60_000, false)).toBe(false);
    // Passou cooldown -> true
    expect(shouldTriggerAutoStyleStudy(state, 100_000 + AUTO_STUDY_COOLDOWN_MS + 1000, false)).toBe(
      true
    );

    // Desativado -> false
    state.styleLearning.autoStudyEnabled = false;
    expect(shouldTriggerAutoStyleStudy(state, 100_000 + AUTO_STUDY_COOLDOWN_MS + 1000, false)).toBe(
      false
    );
  });
});
