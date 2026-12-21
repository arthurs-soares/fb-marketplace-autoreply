import { describe, expect, it, vi } from 'vitest';
import {
  applyCoachOperations,
  buildCoachPrompt,
  parseCoachResponseJson,
  revertCoachUndoSnapshot,
  runCoachChatTurn,
} from '../core/ai/coachAgent';
import { hasMeaningfulStyleProfile } from '../core/ai/styleAnalyzer';
import { createDefaultState } from '../shared/defaults';
import type { ExtensionStorageState, ProductItem, SellerStyleProfile } from '../shared/types';

function makeSampleProduct(overrides: Partial<ProductItem> = {}): ProductItem {
  return {
    id: 'prod-1',
    title: 'iPhone 13 128GB Azul',
    listingUrlOrId: '123456',
    matchKeywords: ['iphone 13', 'iphone'],
    status: 'available',
    listedPrice: 2300,
    minPrice: 2100,
    minPricePolicy: 'never_reveal_auto',
    description: 'Aparelho impecável, saúde da bateria 89%.',
    pickupOverride: '',
    deliveryOverride: '',
    faqs: [
      {
        id: 'faq-1',
        question: 'Tem caixa?',
        answer: 'Sim, acompanha caixa original.',
      },
    ],
    pdfDocuments: [
      {
        id: 'pdf-1',
        fileName: 'ficha.pdf',
        pageCount: 1,
        extractedText: 'Documento PDF original preservado',
        importedAt: 1000,
      },
    ],
    updatedAt: 1000,
    ...overrides,
  };
}

describe('coachAgent', () => {
  it('monta prompt com contexto completo, atividade recente e histórico multi-turno', () => {
    const state = createDefaultState();
    state.products = [makeSampleProduct()];
    state.activityLogs.push({
      id: 'log-1',
      timestamp: 5000,
      level: 'success',
      type: 'auto_replied',
      buyerName: 'João',
      listingTitle: 'iPhone 13 128GB Azul',
      summary: 'Respondido automaticamente',
      detail: 'Comprador: "Oi" → Resposta: "Prezado João, fico à disposição."',
    });
    state.coachChat.messages = [
      {
        id: 'm1',
        role: 'user',
        content: 'Oi, tudo bem?',
        createdAt: 1000,
      },
      {
        id: 'm2',
        role: 'assistant',
        content: 'Tudo ótimo! Posso ajudar a ajustar o atendimento.',
        createdAt: 1001,
      },
    ];

    const prompt = buildCoachPrompt(state, 'Para de falar Prezado e responde mais curto');
    expect(prompt.systemPrompt).toContain('iPhone 13 128GB Azul');
    expect(prompt.systemPrompt).toContain('Prezado João, fico à disposição');
    expect(prompt.history).toHaveLength(2);
    expect(prompt.history?.[0]).toEqual({ role: 'user', content: 'Oi, tudo bem?' });
    expect(prompt.history?.[1].role).toBe('assistant');
    expect(prompt.userPrompt).toBe('Para de falar Prezado e responde mais curto');
  });

  it('parseia JSON com <think>, fences e fallback controlado para texto puro', () => {
    const rawWithThink = `<think>pensando...</think>\n\`\`\`json\n{
      "reply": "Pronto! Removi expressões formais.",
      "operations": [
        {
          "op": "style_update_list",
          "targetField": "avoidPhrases",
          "mode": "add",
          "stringList": ["Prezado", "Fico à disposição"],
        }
      ],
    }\n\`\`\``;

    const parsed = parseCoachResponseJson(rawWithThink);
    expect(parsed.reply).toBe('Pronto! Removi expressões formais.');
    expect(parsed.operations).toHaveLength(1);
    expect(parsed.operations[0].op).toBe('style_update_list');
    expect(parsed.operations[0].stringList).toEqual(['Prezado', 'Fico à disposição']);

    expect(() =>
      parseCoachResponseJson('Resposta sem JSON estruturado.', { allowPlainTextFallback: false })
    ).toThrow();

    const fallback = parseCoachResponseJson('Hoje estou configurado com tom amigável.', {
      allowPlainTextFallback: true,
    });
    expect(fallback.reply).toBe('Hoje estou configurado com tom amigável.');
    expect(fallback.operations).toEqual([]);
  });

  it('inicializa perfil de estilo quando null e aplica operações nos 4 domínios com clamping e Undo', () => {
    const state: ExtensionStorageState = createDefaultState();
    state.styleLearning.applyToReplies = false;
    state.styleLearning.profile = null;
    state.products = [makeSampleProduct()];
    const originalApiKey = 'sk-secret-keep';
    state.provider.openrouter.apiKey = originalApiKey;

    const result = applyCoachOperations(state, [
      {
        op: 'style_update_list',
        targetField: 'avoidPhrases',
        mode: 'add',
        stringList: ['Prezado', 'Fico à disposição'],
      },
      {
        op: 'style_update_list',
        targetField: 'greetings',
        mode: 'add',
        stringValue: 'opa',
      },
      {
        op: 'style_set_mechanics',
        targetField: 'capitalization',
        mode: 'replace',
        stringValue: 'relaxed_lowercase',
      },
      {
        op: 'style_set_setting',
        targetField: 'splitMessagesMode',
        mode: 'replace',
        stringValue: 'always',
      },
      {
        op: 'style_update_custom_notes',
        targetField: 'customNotes',
        mode: 'append',
        stringValue: 'Nunca usar linguagem formal; sempre começar com opa.',
      },
      {
        op: 'profile_set_field',
        targetField: 'whatsappNumber',
        mode: 'replace',
        stringValue: '(11) 98888-7777',
      },
      {
        op: 'profile_set_field',
        targetField: 'generalRules',
        mode: 'append',
        stringValue: 'Não aceito trocas.',
      },
      {
        op: 'rules_set_field',
        targetField: 'confidenceThreshold',
        mode: 'replace',
        numberValue: 99, // deve sofrer clamp para 0.95 (99 -> 0.99 -> 0.95)
      },
      {
        op: 'rules_set_field',
        targetField: 'activeHoursStart',
        mode: 'replace',
        stringValue: '09:30',
      },
      {
        op: 'product_upsert_faq',
        targetField: 'faqs',
        mode: 'add',
        productRef: 'iPhone 13',
        faqQuestion: 'Acompanha capinha?',
        faqAnswer: 'Sim, vai com 1 capinha transparente.',
      },
      {
        // Operação inexistente deve ser ignorada com segurança
        op: 'invalid_op' as never,
        targetField: 'apiKey',
        mode: 'replace',
        stringValue: 'hacked',
      },
    ]);

    expect(state.provider.openrouter.apiKey).toBe(originalApiKey);
    expect(state.styleLearning.applyToReplies).toBe(true);
    expect(state.styleLearning.splitMessagesMode).toBe('always');
    const updatedProfile = (state as ExtensionStorageState).styleLearning.profile as SellerStyleProfile | null;
    expect(updatedProfile).not.toBeNull();
    expect(hasMeaningfulStyleProfile(updatedProfile)).toBe(true);
    expect(updatedProfile?.avoidPhrases).toEqual(['Prezado', 'Fico à disposição']);
    expect(updatedProfile?.greetings).toEqual(['opa']);
    expect(updatedProfile?.writingMechanics.capitalization).toBe('relaxed_lowercase');
    expect(updatedProfile?.customNotes).toContain('Nunca usar linguagem formal');
    expect(state.sellerProfile.whatsappNumber).toBe('(11) 98888-7777');
    expect(state.sellerProfile.allowWhatsappInChat).toBe(true);
    expect(state.sellerProfile.generalRules).toContain('Não aceito trocas.');
    expect(state.rules.confidenceThreshold).toBe(0.95);
    expect(state.rules.activeHoursStart).toBe('09:30');
    expect(state.products[0].faqs).toHaveLength(2);
    expect(result.appliedChanges.length).toBeGreaterThanOrEqual(8);
    expect(result.undoSnapshot).not.toBeNull();

    // Testar Undo completo preservando pdfDocuments
    const reverted = revertCoachUndoSnapshot(state, result.undoSnapshot!);
    expect(reverted).toBe(true);
    expect(state.styleLearning.profile).toBeNull();
    expect(state.styleLearning.applyToReplies).toBe(false);
    expect(state.styleLearning.splitMessagesMode).toBe('auto_by_style');
    expect(state.rules.confidenceThreshold).toBe(0.78);
    expect(state.rules.activeHoursStart).toBe('08:00');
    expect(state.products[0].faqs).toHaveLength(1);
    expect(state.products[0].pdfDocuments?.[0].extractedText).toBe('Documento PDF original preservado');
  });

  it('executa runCoachChatTurn no OpenRouter com histórico e retry em resposta malformada', async () => {
    const state = createDefaultState();
    state.provider.activeProvider = 'openrouter';
    state.provider.openrouter.apiKey = 'sk-or-test';
    state.provider.openrouter.selectedModel = 'google/gemini-2.5-flash';
    state.coachChat.messages = [
      { id: 'u1', role: 'user', content: 'Oi', createdAt: 1 },
      { id: 'a1', role: 'assistant', content: 'Olá! Como posso ajustar?', createdAt: 2 },
    ];

    const mockFetch = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ choices: [{ message: { content: '{broken' } }] }), {
          status: 200,
        })
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            choices: [
              {
                message: {
                  content: JSON.stringify({
                    reply: 'Ajustado! Agora respondo mais curto.',
                    operations: [
                      {
                        op: 'style_set_mechanics',
                        targetField: 'avgLength',
                        mode: 'replace',
                        stringValue: 'very_short',
                        booleanValue: null,
                        numberValue: null,
                        stringList: [],
                        productRef: '',
                        faqQuestion: '',
                        faqAnswer: '',
                        exampleSituation: '',
                        exampleBuyer: '',
                        exampleSeller: '',
                      },
                    ],
                  }),
                },
              },
            ],
            usage: { prompt_tokens: 100, completion_tokens: 50, total_tokens: 150 },
          }),
          { status: 200 }
        )
      );

    const turn = await runCoachChatTurn(
      state,
      'Fala bem curtinho',
      mockFetch as unknown as typeof fetch
    );

    expect(mockFetch).toHaveBeenCalledTimes(2);
    const firstBody = JSON.parse(String(mockFetch.mock.calls[0][1]?.body));
    expect(firstBody.messages).toHaveLength(4); // system + 2 history + current user
    expect(firstBody.messages[1]).toEqual({ role: 'user', content: 'Oi' });
    expect(firstBody.messages[2]).toEqual({ role: 'assistant', content: 'Olá! Como posso ajustar?' });
    expect(turn.reply).toBe('Ajustado! Agora respondo mais curto.');
    expect(turn.operations).toHaveLength(1);
    expect(turn.usage?.totalTokens).toBe(150);
  });

  it('executa runCoachChatTurn no Google Gemini enviando contents multi-turno', async () => {
    const state = createDefaultState();
    state.provider.activeProvider = 'gemini';
    state.provider.gemini.authMethod = 'api_key';
    state.provider.gemini.apiKey = 'AIzaTest';
    state.provider.gemini.selectedModel = 'gemini-2.5-flash';
    state.coachChat.messages = [
      { id: 'u1', role: 'user', content: 'Resumo?', createdAt: 1 },
      { id: 'a1', role: 'assistant', content: 'Tom amigável ativo.', createdAt: 2 },
    ];

    const mockFetch = vi.fn().mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          candidates: [
            {
              content: {
                parts: [
                  {
                    text: JSON.stringify({
                      reply: 'Perfeito, deixei as bolhas sempre separadas.',
                      operations: [
                        {
                          op: 'style_set_setting',
                          targetField: 'splitMessagesMode',
                          mode: 'replace',
                          stringValue: 'always',
                        },
                      ],
                    }),
                  },
                ],
              },
            },
          ],
          usageMetadata: { totalTokenCount: 210 },
        }),
        { status: 200 }
      )
    );

    const turn = await runCoachChatTurn(
      state,
      'Sempre separa em bolhas',
      mockFetch as unknown as typeof fetch
    );

    expect(mockFetch).toHaveBeenCalledTimes(1);
    const body = JSON.parse(String(mockFetch.mock.calls[0][1]?.body));
    expect(body.contents).toHaveLength(3);
    expect(body.contents[0]).toEqual({ role: 'user', parts: [{ text: 'Resumo?' }] });
    expect(body.contents[1]).toEqual({ role: 'model', parts: [{ text: 'Tom amigável ativo.' }] });
    expect(body.contents[2]).toEqual({
      role: 'user',
      parts: [{ text: 'Sempre separa em bolhas' }],
    });
    expect(turn.operations).toHaveLength(1);
    expect(turn.usage?.totalTokens).toBe(210);
  });

  it('ajusta maxTypingDelayMs para cima quando minTypingDelayMs ultrapassa o máximo atual', () => {
    const state = createDefaultState();
    state.rules.minTypingDelayMs = 600;
    state.rules.maxTypingDelayMs = 1400;

    applyCoachOperations(state, [
      {
        op: 'rules_set_field',
        targetField: 'minTypingDelayMs',
        mode: 'replace',
        numberValue: 3000,
      },
    ]);

    expect(state.rules.minTypingDelayMs).toBe(3000);
    expect(state.rules.maxTypingDelayMs).toBe(3000);
  });

  it('aplica operações de Entrega & GPS pelo Chat IA e reverte com Undo', () => {
    const state = createDefaultState();
    expect(state.deliveryGps.enabled).toBe(false);

    const result = applyCoachOperations(state, [
      {
        op: 'delivery_set_origin',
        targetField: 'origin',
        mode: 'replace',
        originSpec: {
          publicLabel: 'Pinheiros, São Paulo - SP',
          queryText: 'Pinheiros, São Paulo - SP',
          city: 'São Paulo',
          state: 'SP',
        },
      },
      {
        op: 'delivery_set_ride_estimate',
        targetField: 'rideEstimate',
        mode: 'replace',
        rideEstimateSpec: {
          enabled: true,
          baseFareBrl: 8,
          perKmBrl: 2.5,
          minFareBrl: 12,
          serviceLabel: 'Uber Flash',
        },
      },
      {
        op: 'delivery_replace_tiers',
        targetField: 'tiers',
        mode: 'replace',
        tiersSpec: [
          {
            label: 'Grátis perto',
            minKm: 0,
            maxKm: 7,
            policyType: 'free',
          },
          {
            label: 'Divide 50% Uber Flash',
            minKm: 7,
            maxKm: 15,
            policyType: 'split_ride',
            sellerSharePercent: 50,
            quoteBehavior: 'show_estimate',
          },
        ],
      },
      {
        op: 'delivery_upsert_place_rule',
        targetField: 'placeRules',
        mode: 'add',
        placeRuleSpec: {
          kind: 'blocked',
          placeName: 'Guarulhos',
          aliases: ['gru'],
          policyType: 'no_delivery',
        },
      },
    ]);

    expect(state.deliveryGps.enabled).toBe(true);
    expect(state.deliveryGps.origin.publicLabel).toBe('Pinheiros, São Paulo - SP');
    expect(state.deliveryGps.rideEstimate.enabled).toBe(true);
    expect(state.deliveryGps.rideEstimate.perKmBrl).toBe(2.5);
    expect(state.deliveryGps.tiers).toHaveLength(2);
    expect(state.deliveryGps.tiers[1].sellerSharePercent).toBe(50);
    expect(state.deliveryGps.placeRules[0].placeName).toBe('Guarulhos');
    expect(result.undoSnapshot?.deliveryGps).toBeDefined();

    const reverted = revertCoachUndoSnapshot(state, result.undoSnapshot!);
    expect(reverted).toBe(true);
    expect(state.deliveryGps.enabled).toBe(false);
    expect(state.deliveryGps.origin.publicLabel).toBe('');
    expect(state.deliveryGps.placeRules).toHaveLength(0);
  });
});
