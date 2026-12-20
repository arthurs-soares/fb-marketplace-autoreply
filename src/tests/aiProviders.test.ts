import { describe, expect, it, vi } from 'vitest';
import { callGeminiDecision, fetchGeminiModels } from '../core/ai/gemini';
import {
  callOpenRouterDecision,
  fetchOpenRouterModels,
  normalizeOpenRouterApiKey,
} from '../core/ai/openrouter';
import { generateAIReplyDecision, listProviderModels } from '../core/ai/provider';
import type { BuiltPrompt } from '../core/ai/promptBuilder';
import { DEFAULT_PROVIDER_CONFIG } from '../shared/defaults';
import type { GeminiConfig, OpenRouterConfig } from '../shared/types';

const samplePrompt: BuiltPrompt = {
  systemPrompt: 'Responda em JSON.',
  userPrompt: 'Ainda está disponível?',
};

describe('OpenRouter & Google Gemini API providers', () => {
  it('OpenRouter: lista modelos, identifica modelos grátis e faz fallback se json_schema falhar com 400', async () => {
    const modelsFetch = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          data: [
            {
              id: 'meta-llama/llama-3.3-70b-instruct:free',
              name: 'Llama 3.3 70B Free',
              context_length: 131072,
              pricing: { prompt: '0', completion: '0' },
            },
            {
              id: 'google/gemini-2.5-flash',
              name: 'Gemini 2.5 Flash',
              context_length: 1000000,
              pricing: { prompt: '0.00000015', completion: '0.0000006' },
            },
          ],
        }),
        { status: 200 }
      )
    );

    const models = await fetchOpenRouterModels('sk-or-test', modelsFetch as unknown as typeof fetch);
    expect(models).toHaveLength(2);
    expect(models[0].id).toBe('google/gemini-2.5-flash');
    expect(models[1].isFree).toBe(true);

    const chatFetch = vi
      .fn()
      .mockResolvedValueOnce(
        new Response('response_format json_schema unsupported for model', { status: 400 })
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            choices: [
              {
                message: {
                  content:
                    '{"action":"reply","confidence":0.95,"intent":"availability","replyText":"Sim, disponível!","reason":"ok"}',
                },
              },
            ],
            usage: { prompt_tokens: 100, completion_tokens: 30, total_tokens: 130 },
          }),
          { status: 200 }
        )
      );

    const cfg: OpenRouterConfig = {
      apiKey: 'sk-or-test',
      authMethod: 'api_key',
      selectedModel: 'meta-llama/llama-3.3-70b-instruct:free',
    };

    const decision = await callOpenRouterDecision(cfg, samplePrompt, chatFetch as unknown as typeof fetch);
    expect(chatFetch).toHaveBeenCalledTimes(2);
    expect(decision.action).toBe('reply');
    expect(decision.usage?.totalTokens).toBe(130);
  });

  it('Google Gemini API Direta: envia x-goog-api-key ou Bearer OAuth e parseia resposta', async () => {
    const mockFetch = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          models: [
            {
              name: 'models/gemini-2.5-flash',
              displayName: 'Gemini 2.5 Flash',
              inputTokenLimit: 1048576,
              supportedGenerationMethods: ['generateContent'],
            },
            {
              name: 'models/embedding-001',
              displayName: 'Embedding',
              supportedGenerationMethods: ['embedContent'],
            },
          ],
        }),
        { status: 200 }
      )
    );

    const oauthCfg: GeminiConfig = {
      authMethod: 'google_oauth',
      apiKey: '',
      oauthClientId: 'cid',
      oauthProjectId: 'meu-proj',
      oauthAccessToken: 'ya29.token',
      oauthExpiresAt: Date.now() + 600_000,
      selectedModel: 'gemini-2.5-flash',
    };

    const models = await fetchGeminiModels(oauthCfg, mockFetch as unknown as typeof fetch);
    expect(models).toHaveLength(1);
    expect(models[0].id).toBe('gemini-2.5-flash');
    expect(mockFetch).toHaveBeenCalledWith(
      expect.stringContaining('/v1beta/models'),
      expect.objectContaining({
        headers: expect.objectContaining({
          Authorization: 'Bearer ya29.token',
          'x-goog-user-project': 'meu-proj',
        }),
      })
    );

    const genFetch = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          candidates: [
            {
              content: {
                parts: [
                  {
                    text: '{"action":"reply","confidence":0.91,"intent":"availability","replyText":"Olá! Ainda disponível sim.","reason":"ok","missingInfo":[]}',
                  },
                ],
              },
            },
          ],
          usageMetadata: { promptTokenCount: 80, candidatesTokenCount: 25, totalTokenCount: 105 },
        }),
        { status: 200 }
      )
    );

    const apiKeyCfg: GeminiConfig = {
      ...oauthCfg,
      authMethod: 'api_key',
      apiKey: 'AIzaTestKey',
    };

    const dec = await callGeminiDecision(apiKeyCfg, samplePrompt, genFetch as unknown as typeof fetch);
    expect(dec.action).toBe('reply');
    expect(dec.usage?.totalTokens).toBe(105);
    expect(genFetch).toHaveBeenCalledWith(
      expect.stringContaining('models/gemini-2.5-flash:generateContent'),
      expect.objectContaining({
        headers: expect.objectContaining({
          'x-goog-api-key': 'AIzaTestKey',
        }),
      })
    );
    const sentBody = JSON.parse(String(genFetch.mock.calls[0][1]?.body ?? '{}'));
    expect(sentBody.generationConfig?.thinkingConfig).toEqual({ thinkingBudget: 0 });
  });

  it('Google Gemini OAuth rejeita token expirado com mensagem clara', async () => {
    const expiredCfg: GeminiConfig = {
      authMethod: 'google_oauth',
      apiKey: '',
      oauthClientId: 'cid',
      oauthProjectId: '',
      oauthAccessToken: 'ya29.old',
      oauthExpiresAt: Date.now() - 10_000,
      selectedModel: 'gemini-2.5-flash',
    };

    await expect(callGeminiDecision(expiredCfg, samplePrompt)).rejects.toThrow(/expirou/i);
  });

  it('generateAIReplyDecision faz 1 retry automático quando a 1ª resposta foge do JSON', async () => {
    const retryFetch = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            candidates: [{ content: { parts: [{ text: 'Sim, ainda está disponível!' }] } }],
          }),
          { status: 200 }
        )
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            candidates: [
              {
                content: {
                  parts: [
                    {
                      text: '{"action":"reply","confidence":0.94,"intent":"availability","replyText":"Olá! Sim, ainda está disponível.","reason":"Pergunta de disponibilidade.","missingInfo":[]}',
                    },
                  ],
                },
              },
            ],
          }),
          { status: 200 }
        )
      );

    const cfg = structuredClone(DEFAULT_PROVIDER_CONFIG);
    cfg.activeProvider = 'gemini';
    cfg.gemini.authMethod = 'api_key';
    cfg.gemini.apiKey = 'AIzaTest';
    cfg.gemini.selectedModel = 'gemini-2.5-flash';

    const dec = await generateAIReplyDecision(
      cfg,
      samplePrompt,
      retryFetch as unknown as typeof fetch
    );
    expect(retryFetch).toHaveBeenCalledTimes(2);
    expect(dec.action).toBe('reply');
    expect(dec.confidence).toBe(0.94);
    expect(dec.replyText).toBe('Olá! Sim, ainda está disponível.');
  });

  it('listProviderModels faz retry no OpenRouter quando /models retorna 503', async () => {
    const modelsFetch = vi
      .fn()
      .mockResolvedValueOnce(new Response('Service Unavailable', { status: 503 }))
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            data: [
              {
                id: 'google/gemini-2.5-flash',
                name: 'Gemini 2.5 Flash',
                pricing: { prompt: '0.00000015', completion: '0.0000006' },
              },
            ],
          }),
          { status: 200 }
        )
      );

    const cfg = structuredClone(DEFAULT_PROVIDER_CONFIG);
    cfg.openrouter.apiKey = 'sk-or-test';

    const models = await listProviderModels(
      cfg,
      'openrouter',
      modelsFetch as unknown as typeof fetch
    );
    expect(modelsFetch).toHaveBeenCalledTimes(2);
    expect(models).toHaveLength(1);
    expect(models[0].id).toBe('google/gemini-2.5-flash');
  });

  it('OpenRouter: normaliza chave colada com prefixo/aspas/caracteres invisíveis e orienta no HTTP 401', async () => {
    expect(normalizeOpenRouterApiKey('  "Bearer sk-or-v1-abc123"  ')).toBe('sk-or-v1-abc123');
    expect(normalizeOpenRouterApiKey("OPENROUTER_API_KEY='sk-or-v1-xyz'")).toBe('sk-or-v1-xyz');
    expect(normalizeOpenRouterApiKey('\u200BAuthorization: Bearer Bearer sk-or-v1-clean\uFEFF')).toBe(
      'sk-or-v1-clean'
    );
    expect(normalizeOpenRouterApiKey('  ""  ')).toBe('');

    const okFetch = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          choices: [
            {
              message: {
                content:
                  '{"action":"reply","confidence":0.95,"intent":"availability","replyText":"Sim!","reason":"ok"}',
              },
            },
          ],
        }),
        { status: 200 }
      )
    );

    await callOpenRouterDecision(
      {
        apiKey: 'Bearer "sk-or-v1-abc123"',
        authMethod: 'api_key',
        selectedModel: 'google/gemini-2.5-flash',
      },
      samplePrompt,
      okFetch as unknown as typeof fetch
    );
    expect(okFetch).toHaveBeenCalledWith(
      expect.stringContaining('/chat/completions'),
      expect.objectContaining({
        headers: expect.objectContaining({
          Authorization: 'Bearer sk-or-v1-abc123',
        }),
      })
    );

    const errFetch = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({ error: { message: 'Missing Authentication header', code: 401 } }),
        { status: 401 }
      )
    );

    await expect(
      callOpenRouterDecision(
        {
          apiKey: 'chave-invalida',
          authMethod: 'api_key',
          selectedModel: 'google/gemini-2.5-flash',
        },
        samplePrompt,
        errFetch as unknown as typeof fetch
      )
    ).rejects.toThrow(/sk-or-v1-/);
  });
});
