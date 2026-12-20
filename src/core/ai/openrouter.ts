import type { AIReplyDecision, ModelInfo, OpenRouterConfig } from '../../shared/types';
import { parseDecisionJson } from './jsonParser';
import type { BuiltPrompt } from './promptBuilder';
import { createHttpError, type RawJsonResult } from './provider';

const OPENROUTER_BASE = 'https://openrouter.ai/api/v1';

const OPENROUTER_JSON_SCHEMA = {
  name: 'marketplace_reply_decision',
  strict: true,
  schema: {
    type: 'object',
    additionalProperties: false,
    properties: {
      action: { type: 'string', enum: ['reply', 'escalate', 'ignore'] },
      confidence: { type: 'number', minimum: 0, maximum: 1 },
      intent: {
        type: 'string',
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
      replyMessages: {
        type: 'array',
        items: { type: 'string' },
      },
      reason: { type: 'string' },
      missingInfo: {
        type: 'array',
        items: { type: 'string' },
      },
    },
    required: ['action', 'confidence', 'intent', 'replyMessages', 'reason', 'missingInfo'],
  },
};

interface OpenRouterModelsPayload {
  data?: Array<{
    id: string;
    name?: string;
    context_length?: number;
    description?: string;
    pricing?: {
      prompt?: string;
      completion?: string;
    };
  }>;
}

interface OpenRouterChatPayload {
  choices?: Array<{
    finish_reason?: string | null;
    message?: {
      content?: string | Array<{ type?: string; text?: string }>;
      reasoning?: string | null;
    };
  }>;
  usage?: {
    prompt_tokens?: number;
    completion_tokens?: number;
    total_tokens?: number;
  };
  error?: {
    message?: string;
    code?: number;
  };
}

export function normalizeOpenRouterApiKey(raw?: string): string {
  if (!raw) return '';
  let key = raw.replace(/[\u200B-\u200D\uFEFF]/g, '').trim();
  key = key.replace(/^['"]+|['"]+$/g, '').trim();
  key = key.replace(/^OPENROUTER_API_KEY\s*=\s*/i, '').trim();
  key = key.replace(/^Authorization:\s*/i, '').trim();
  key = key.replace(/^(?:Bearer\s+)+/i, '').trim();
  key = key.replace(/^['"]+|['"]+$/g, '').trim();
  return key;
}

function getHeaders(apiKey?: string): Record<string, string> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    Accept: 'application/json',
    'HTTP-Referer': 'https://github.com/fb-marketplace-autoreply',
    'X-Title': 'Marketplace AutoReply AI',
  };
  const normalized = normalizeOpenRouterApiKey(apiKey);
  if (normalized) {
    headers.Authorization = `Bearer ${normalized}`;
  }
  return headers;
}

function parsePricePerMillion(raw?: string): number | undefined {
  if (!raw) return undefined;
  const n = Number(raw);
  if (!Number.isFinite(n) || n < 0) return undefined;
  return Number((n * 1_000_000).toFixed(4));
}

function extractMessageContent(
  content: string | Array<{ type?: string; text?: string }> | undefined
): string {
  if (typeof content === 'string') return content;
  if (Array.isArray(content)) {
    return content
      .map((part) => (typeof part.text === 'string' ? part.text : ''))
      .join('\n')
      .trim();
  }
  return '';
}

export async function fetchOpenRouterModels(
  apiKey: string,
  fetchImpl: typeof fetch = fetch,
  signal?: AbortSignal
): Promise<ModelInfo[]> {
  const res = await fetchImpl(`${OPENROUTER_BASE}/models`, {
    method: 'GET',
    headers: getHeaders(apiKey),
    signal,
  });

  if (!res.ok) {
    const text = await res.text().catch(() => '');
    throw createHttpError(
      `OpenRouter /models retornou HTTP ${res.status}${text ? `: ${text.slice(0, 160)}` : ''}`,
      res.status
    );
  }

  const payload = (await res.json()) as OpenRouterModelsPayload;
  const list = Array.isArray(payload.data) ? payload.data : [];

  const models: ModelInfo[] = list
    .filter((m) => typeof m.id === 'string' && m.id.length > 0)
    .map((m) => {
      const promptPrice = parsePricePerMillion(m.pricing?.prompt);
      const completionPrice = parsePricePerMillion(m.pricing?.completion);
      const isFree =
        m.id.endsWith(':free') || (promptPrice === 0 && completionPrice === 0);
      return {
        id: m.id,
        name: m.name || m.id,
        provider: 'openrouter',
        contextLength: m.context_length,
        promptPricePerMillion: promptPrice,
        completionPricePerMillion: completionPrice,
        isFree,
        description: m.description?.slice(0, 180),
      };
    });

  // Ordena priorizando modelos populares/Gemini/gratuitos primeiro, depois alfabético
  const priorityPrefixes = ['google/gemini-2.5', 'google/gemini-2.0', 'openai/gpt-4o', 'anthropic/claude'];
  models.sort((a, b) => {
    const pa = priorityPrefixes.findIndex((p) => a.id.startsWith(p));
    const pb = priorityPrefixes.findIndex((p) => b.id.startsWith(p));
    if (pa !== -1 || pb !== -1) {
      if (pa === -1) return 1;
      if (pb === -1) return -1;
      if (pa !== pb) return pa - pb;
    }
    return a.name.localeCompare(b.name);
  });

  return models;
}

function shouldDisableOpenRouterReasoning(modelId: string): boolean {
  const lower = modelId.toLowerCase();
  return (
    lower.includes('gemini-2.5-flash') ||
    lower.includes('deepseek') ||
    lower.includes('thinking') ||
    lower.includes('qwen3')
  );
}

async function postOpenRouterChat(
  config: OpenRouterConfig,
  prompt: BuiltPrompt,
  options: {
    responseFormatMode: 'json_schema' | 'json_object' | 'none';
    disableReasoning: boolean;
    jsonSchema?: Record<string, unknown>;
    maxTokens: number;
    temperature: number;
  },
  fetchImpl: typeof fetch,
  signal?: AbortSignal
): Promise<Response> {
  const messages: Array<{ role: 'system' | 'user' | 'assistant'; content: string }> = [
    { role: 'system', content: prompt.systemPrompt },
    ...(prompt.history ?? [])
      .filter((t) => t.content.trim().length > 0)
      .map((t) => ({ role: t.role, content: t.content })),
    { role: 'user', content: prompt.userPrompt },
  ];

  const body: Record<string, unknown> = {
    model: config.selectedModel,
    temperature: options.temperature,
    max_tokens: options.maxTokens,
    messages,
  };

  if (options.responseFormatMode === 'json_schema') {
    body.response_format = {
      type: 'json_schema',
      json_schema: options.jsonSchema ?? OPENROUTER_JSON_SCHEMA,
    };
  } else if (options.responseFormatMode === 'json_object') {
    body.response_format = { type: 'json_object' };
  }
  if (options.disableReasoning && shouldDisableOpenRouterReasoning(config.selectedModel)) {
    body.reasoning = { effort: 'none', exclude: true };
  }

  return fetchImpl(`${OPENROUTER_BASE}/chat/completions`, {
    method: 'POST',
    headers: getHeaders(config.apiKey),
    body: JSON.stringify(body),
    signal,
  });
}

export async function callOpenRouterJson(
  config: OpenRouterConfig,
  prompt: BuiltPrompt,
  options: {
    jsonSchema?: Record<string, unknown>;
    maxTokens?: number;
    temperature?: number;
  } = {},
  fetchImpl: typeof fetch = fetch,
  signal?: AbortSignal
): Promise<RawJsonResult> {
  if (!normalizeOpenRouterApiKey(config.apiKey)) {
    throw new Error('OpenRouter não conectado. Clique em "Conectar com OpenRouter" ou informe sua API Key.');
  }
  if (!config.selectedModel?.trim()) {
    throw new Error('Nenhum modelo selecionado no OpenRouter.');
  }

  const maxTokens = options.maxTokens ?? 600;
  const temperature = options.temperature ?? 0.2;

  let res = await postOpenRouterChat(
    config,
    prompt,
    {
      responseFormatMode: 'json_schema',
      disableReasoning: true,
      jsonSchema: options.jsonSchema,
      maxTokens,
      temperature,
    },
    fetchImpl,
    signal
  );

  // Alguns modelos não aceitam json_schema ou reasoning -> tenta json_object sem reasoning primeiro
  if (res.status === 400) {
    const errBody = await res.text().catch(() => '');
    const maybeSchemaUnsupported =
      /response_format|json_schema|structured|reasoning|unsupported|invalid/i.test(errBody);
    if (maybeSchemaUnsupported) {
      res = await postOpenRouterChat(
        config,
        prompt,
        {
          responseFormatMode: 'json_object',
          disableReasoning: false,
          jsonSchema: options.jsonSchema,
          maxTokens,
          temperature,
        },
        fetchImpl,
        signal
      );

      if (res.status === 400) {
        const secondErr = await res.text().catch(() => '');
        if (/response_format|json_object|unsupported|invalid/i.test(secondErr)) {
          res = await postOpenRouterChat(
            config,
            prompt,
            {
              responseFormatMode: 'none',
              disableReasoning: false,
              jsonSchema: options.jsonSchema,
              maxTokens,
              temperature,
            },
            fetchImpl,
            signal
          );
        } else {
          throw new Error(`OpenRouter HTTP 400: ${secondErr.slice(0, 220)}`);
        }
      }
    } else {
      throw new Error(`OpenRouter HTTP 400: ${errBody.slice(0, 220)}`);
    }
  }

  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    const hint =
      res.status === 401 && /missing authentication header/i.test(errText)
        ? ' Verifique se a chave começa com "sk-or-v1-..." e foi colada sem aspas, "Bearer " ou texto extra.'
        : '';
    throw createHttpError(
      `OpenRouter HTTP ${res.status}${errText ? `: ${errText.slice(0, 220)}` : ''}${hint}`,
      res.status
    );
  }

  const data = (await res.json()) as OpenRouterChatPayload;
  const choice = data.choices?.[0];
  let text = extractMessageContent(choice?.message?.content);
  // Alguns modelos (ex.: DeepSeek / thinking) às vezes colocam apenas o texto útil sem content
  if (!text && typeof choice?.message?.reasoning === 'string') {
    text = choice.message.reasoning.trim();
  }
  return {
    text,
    finishReason: choice?.finish_reason ?? null,
    usage: {
      promptTokens: data.usage?.prompt_tokens,
      completionTokens: data.usage?.completion_tokens,
      totalTokens: data.usage?.total_tokens,
    },
  };
}

export async function callOpenRouterDecision(
  config: OpenRouterConfig,
  prompt: BuiltPrompt,
  fetchImpl: typeof fetch = fetch,
  signal?: AbortSignal
): Promise<AIReplyDecision> {
  const raw = await callOpenRouterJson(config, prompt, {}, fetchImpl, signal);
  const decision = parseDecisionJson(raw.text);
  decision.usage = raw.usage;
  return decision;
}
