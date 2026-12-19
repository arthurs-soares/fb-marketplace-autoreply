import type { AIReplyDecision, GeminiConfig, ModelInfo } from '../../shared/types';
import { parseDecisionJson } from './jsonParser';
import type { BuiltPrompt } from './promptBuilder';

const GEMINI_BASE = 'https://generativelanguage.googleapis.com/v1beta';

const GEMINI_RESPONSE_SCHEMA = {
  type: 'OBJECT',
  properties: {
    action: {
      type: 'STRING',
      enum: ['reply', 'escalate', 'ignore'],
    },
    confidence: {
      type: 'NUMBER',
    },
    intent: {
      type: 'STRING',
      enum: [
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
      ],
    },
    replyText: {
      type: 'STRING',
      nullable: true,
    },
    replyMessages: {
      type: 'ARRAY',
      items: { type: 'STRING' },
    },
    reason: {
      type: 'STRING',
    },
    missingInfo: {
      type: 'ARRAY',
      items: { type: 'STRING' },
    },
  },
  required: ['action', 'confidence', 'intent', 'reason'],
};

interface GeminiModelsPayload {
  models?: Array<{
    name?: string;
    displayName?: string;
    description?: string;
    inputTokenLimit?: number;
    supportedGenerationMethods?: string[];
  }>;
}

interface GeminiGeneratePayload {
  candidates?: Array<{
    content?: {
      parts?: Array<{ text?: string }>;
    };
  }>;
  usageMetadata?: {
    promptTokenCount?: number;
    candidatesTokenCount?: number;
    totalTokenCount?: number;
  };
}

function buildGeminiAuthHeaders(config: GeminiConfig, now = Date.now()): Record<string, string> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    Accept: 'application/json',
  };

  if (config.authMethod === 'google_oauth') {
    if (!config.oauthAccessToken?.trim()) {
      throw new Error('Conta Google não conectada para o Gemini. Clique em "Entrar com Google".');
    }
    if (config.oauthExpiresAt > 0 && now >= config.oauthExpiresAt) {
      throw new Error(
        'Sessão OAuth do Google expirou. Clique em "Reconectar com Google" nas Configurações.'
      );
    }
    headers.Authorization = `Bearer ${config.oauthAccessToken.trim()}`;
    if (config.oauthProjectId?.trim()) {
      headers['x-goog-user-project'] = config.oauthProjectId.trim();
    }
    return headers;
  }

  if (config.apiKey?.trim()) {
    headers['x-goog-api-key'] = config.apiKey.trim();
    return headers;
  }

  throw new Error(
    'Google Gemini não configurado. Entre com sua conta Google (OAuth) ou informe sua API Key do Gemini.'
  );
}

function normalizeModelId(modelId: string): string {
  return modelId.trim().replace(/^models\//, '');
}

export async function fetchGeminiModels(
  config: GeminiConfig,
  fetchImpl: typeof fetch = fetch,
  signal?: AbortSignal
): Promise<ModelInfo[]> {
  const headers = buildGeminiAuthHeaders(config);
  const res = await fetchImpl(`${GEMINI_BASE}/models?pageSize=100`, {
    method: 'GET',
    headers,
    signal,
  });

  if (!res.ok) {
    const text = await res.text().catch(() => '');
    const err = new Error(
      `Google Gemini /models retornou HTTP ${res.status}${text ? `: ${text.slice(0, 180)}` : ''}`
    ) as Error & { status?: number };
    err.status = res.status;
    throw err;
  }

  const payload = (await res.json()) as GeminiModelsPayload;
  const list = Array.isArray(payload.models) ? payload.models : [];

  const models: ModelInfo[] = list
    .filter(
      (m) =>
        typeof m.name === 'string' &&
        m.name.includes('gemini') &&
        Array.isArray(m.supportedGenerationMethods) &&
        m.supportedGenerationMethods.includes('generateContent')
    )
    .map((m) => {
      const id = normalizeModelId(m.name!);
      return {
        id,
        name: m.displayName || id,
        provider: 'gemini',
        contextLength: m.inputTokenLimit,
        isFree: false,
        description: m.description?.slice(0, 180),
      };
    });

  // Prioriza modelos Gemini mais novos (2.5 / 2.0 / flash / pro)
  models.sort((a, b) => {
    const score = (id: string): number => {
      if (id.includes('gemini-2.5-flash') && !id.includes('lite')) return 0;
      if (id.includes('gemini-2.5-pro')) return 1;
      if (id.includes('gemini-2.5')) return 2;
      if (id.includes('gemini-2.0-flash')) return 3;
      if (id.includes('gemini-2.0')) return 4;
      return 10;
    };
    const sa = score(a.id);
    const sb = score(b.id);
    if (sa !== sb) return sa - sb;
    return a.name.localeCompare(b.name);
  });

  return models;
}

function supportsZeroThinkingBudget(modelId: string): boolean {
  const lower = modelId.toLowerCase();
  // gemini-2.5-flash / flash-lite suportam thinkingBudget: 0 para resposta em ~0.8s
  return lower.includes('gemini-2.5-flash');
}

import type { RawJsonResult } from './openrouter';

async function postGeminiGenerate(
  config: GeminiConfig,
  prompt: BuiltPrompt,
  options: {
    includeResponseSchema: boolean;
    disableThinking: boolean;
    responseSchema?: Record<string, unknown>;
    maxOutputTokens: number;
    temperature: number;
  },
  fetchImpl: typeof fetch,
  signal?: AbortSignal
): Promise<Response> {
  const headers = buildGeminiAuthHeaders(config);
  const cleanModel = normalizeModelId(config.selectedModel);
  const url = `${GEMINI_BASE}/models/${encodeURIComponent(cleanModel)}:generateContent`;

  const generationConfig: Record<string, unknown> = {
    temperature: options.temperature,
    maxOutputTokens: options.maxOutputTokens,
    responseMimeType: 'application/json',
  };
  if (options.includeResponseSchema) {
    generationConfig.responseSchema = options.responseSchema ?? GEMINI_RESPONSE_SCHEMA;
  }
  if (options.disableThinking && supportsZeroThinkingBudget(cleanModel)) {
    generationConfig.thinkingConfig = { thinkingBudget: 0 };
  }

  const contents = [
    ...(prompt.history ?? [])
      .filter((t) => t.content.trim().length > 0)
      .map((t) => ({
        role: t.role === 'assistant' ? 'model' : 'user',
        parts: [{ text: t.content }],
      })),
    {
      role: 'user',
      parts: [{ text: prompt.userPrompt }],
    },
  ];

  return fetchImpl(url, {
    method: 'POST',
    headers,
    signal,
    body: JSON.stringify({
      systemInstruction: {
        parts: [{ text: prompt.systemPrompt }],
      },
      contents,
      generationConfig,
    }),
  });
}

export async function callGeminiJson(
  config: GeminiConfig,
  prompt: BuiltPrompt,
  options: {
    responseSchema?: Record<string, unknown>;
    maxOutputTokens?: number;
    temperature?: number;
  } = {},
  fetchImpl: typeof fetch = fetch,
  signal?: AbortSignal
): Promise<RawJsonResult> {
  if (!config.selectedModel?.trim()) {
    throw new Error('Nenhum modelo Google Gemini selecionado.');
  }

  const maxOutputTokens = options.maxOutputTokens ?? 700;
  const temperature = options.temperature ?? 0.2;

  let res = await postGeminiGenerate(
    config,
    prompt,
    {
      includeResponseSchema: true,
      disableThinking: true,
      responseSchema: options.responseSchema,
      maxOutputTokens,
      temperature,
    },
    fetchImpl,
    signal
  );

  if (res.status === 400) {
    const errBody = await res.text().catch(() => '');
    if (/thinking|responseSchema|schema|json/i.test(errBody)) {
      res = await postGeminiGenerate(
        config,
        prompt,
        {
          includeResponseSchema: false,
          disableThinking: false,
          responseSchema: options.responseSchema,
          maxOutputTokens,
          temperature,
        },
        fetchImpl,
        signal
      );
    } else {
      throw new Error(`Google Gemini HTTP 400: ${errBody.slice(0, 220)}`);
    }
  }

  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    const err = new Error(
      `Google Gemini HTTP ${res.status}${errText ? `: ${errText.slice(0, 220)}` : ''}`
    ) as Error & { status?: number };
    err.status = res.status;
    throw err;
  }

  const data = (await res.json()) as GeminiGeneratePayload;
  const rawText =
    data.candidates?.[0]?.content?.parts
      ?.map((p) => p.text ?? '')
      .join('\n')
      .trim() ?? '';

  return {
    text: rawText,
    usage: {
      promptTokens: data.usageMetadata?.promptTokenCount,
      completionTokens: data.usageMetadata?.candidatesTokenCount,
      totalTokens: data.usageMetadata?.totalTokenCount,
    },
  };
}

export async function callGeminiDecision(
  config: GeminiConfig,
  prompt: BuiltPrompt,
  fetchImpl: typeof fetch = fetch,
  signal?: AbortSignal
): Promise<AIReplyDecision> {
  const raw = await callGeminiJson(config, prompt, {}, fetchImpl, signal);
  const decision = parseDecisionJson(raw.text);
  decision.usage = raw.usage;
  return decision;
}
