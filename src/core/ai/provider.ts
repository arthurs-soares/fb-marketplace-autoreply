import type {
  AIReplyDecision,
  ModelInfo,
  ProviderConfig,
  ProviderId,
} from '../../shared/types';
import { callGeminiDecision, callGeminiJson, fetchGeminiModels } from './gemini';
import {
  callOpenRouterDecision,
  callOpenRouterJson,
  fetchOpenRouterModels,
  type RawJsonResult,
} from './openrouter';
import type { BuiltPrompt } from './promptBuilder';

const REQUEST_TIMEOUT_MS = 25_000;
const RETRYABLE_STATUSES = new Set([429, 500, 502, 503, 504]);

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function withTimeoutAndRetry<T>(
  operation: (signal: AbortSignal) => Promise<T>,
  maxRetries = 2
): Promise<T> {
  let lastError: unknown;

  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);

    try {
      const result = await operation(controller.signal);
      clearTimeout(timer);
      return result;
    } catch (err) {
      clearTimeout(timer);
      lastError = err;

      const status = (err as { status?: number })?.status;
      const isAbort = err instanceof DOMException && err.name === 'AbortError';
      const isRetryable = isAbort || (status !== undefined && RETRYABLE_STATUSES.has(status));

      if (!isRetryable || attempt === maxRetries) {
        if (isAbort) {
          throw new Error('Tempo limite (25s) excedido ao consultar o provedor de IA.');
        }
        throw err;
      }

      const backoffMs = 800 * Math.pow(2, attempt) + Math.floor(Math.random() * 250);
      await sleep(backoffMs);
    }
  }

  throw lastError;
}

export function getActiveModelName(providerConfig: ProviderConfig, provider?: ProviderId): string {
  const target = provider ?? providerConfig.activeProvider;
  return target === 'openrouter'
    ? providerConfig.openrouter.selectedModel
    : providerConfig.gemini.selectedModel;
}

export function isProviderConfigured(providerConfig: ProviderConfig, provider?: ProviderId): boolean {
  const target = provider ?? providerConfig.activeProvider;
  if (target === 'openrouter') {
    return Boolean(providerConfig.openrouter.apiKey.trim());
  }
  if (providerConfig.gemini.authMethod === 'google_oauth') {
    return (
      Boolean(providerConfig.gemini.oauthAccessToken.trim()) &&
      (providerConfig.gemini.oauthExpiresAt === 0 ||
        Date.now() < providerConfig.gemini.oauthExpiresAt)
    );
  }
  return Boolean(providerConfig.gemini.apiKey.trim());
}

export async function listProviderModels(
  providerConfig: ProviderConfig,
  provider: ProviderId,
  fetchImpl: typeof fetch = fetch
): Promise<ModelInfo[]> {
  return withTimeoutAndRetry(
    (signal) =>
      provider === 'openrouter'
        ? fetchOpenRouterModels(providerConfig.openrouter.apiKey, fetchImpl, signal)
        : fetchGeminiModels(providerConfig.gemini, fetchImpl, signal),
    1
  );
}

function isJsonFormatFailure(decision: AIReplyDecision): boolean {
  return (
    decision.action === 'escalate' &&
    decision.confidence === 0 &&
    /JSON|vazia/i.test(decision.reason)
  );
}

export async function generateAIReplyDecision(
  providerConfig: ProviderConfig,
  prompt: BuiltPrompt,
  fetchImpl: typeof fetch = fetch
): Promise<AIReplyDecision> {
  const invoke = (activePrompt: BuiltPrompt) =>
    withTimeoutAndRetry(
      (signal) =>
        providerConfig.activeProvider === 'openrouter'
          ? callOpenRouterDecision(providerConfig.openrouter, activePrompt, fetchImpl, signal)
          : callGeminiDecision(providerConfig.gemini, activePrompt, fetchImpl, signal),
      2
    );

  const first = await invoke(prompt);
  if (!isJsonFormatFailure(first)) {
    return first;
  }

  // 1 retry rápido reforçando JSON compacto em linha única quando o modelo responde fora do schema
  const strictPrompt: BuiltPrompt = {
    systemPrompt: `${prompt.systemPrompt}\n\nIMPORTANTE: Sua resposta anterior falhou no parser JSON. Responda AGORA exclusivamente com um único objeto JSON válido em uma linha, começando com { e terminando com }, sem explicações nem markdown.`,
    userPrompt: prompt.userPrompt,
  };
  try {
    const second = await invoke(strictPrompt);
    if (!isJsonFormatFailure(second) || second.replyText) {
      return second;
    }
  } catch {
    // Mantém o primeiro resultado com rascunho se o retry falhar
  }
  return first;
}

export async function generateStructuredJson(
  providerConfig: ProviderConfig,
  prompt: BuiltPrompt,
  options: {
    openRouterSchema?: Record<string, unknown>;
    geminiSchema?: Record<string, unknown>;
    maxTokens?: number;
    temperature?: number;
  } = {},
  fetchImpl: typeof fetch = fetch
): Promise<RawJsonResult> {
  return withTimeoutAndRetry(
    (signal) =>
      providerConfig.activeProvider === 'openrouter'
        ? callOpenRouterJson(
            providerConfig.openrouter,
            prompt,
            {
              jsonSchema: options.openRouterSchema,
              maxTokens: options.maxTokens,
              temperature: options.temperature,
            },
            fetchImpl,
            signal
          )
        : callGeminiJson(
            providerConfig.gemini,
            prompt,
            {
              responseSchema: options.geminiSchema,
              maxOutputTokens: options.maxTokens,
              temperature: options.temperature,
            },
            fetchImpl,
            signal
          ),
    2
  );
}

export async function testProviderConnection(
  providerConfig: ProviderConfig,
  provider: ProviderId,
  fetchImpl: typeof fetch = fetch
): Promise<{ latencyMs: number; model: string; decision: AIReplyDecision }> {
  const started = performance.now();
  const prompt: BuiltPrompt = {
    systemPrompt:
      'Responda exclusivamente em JSON válido: {"action":"reply","confidence":0.99,"intent":"availability","replyText":"Olá! Sim, ainda está disponível.","reason":"Teste de conexão bem-sucedido.","missingInfo":[]}',
    userPrompt: 'Comprador perguntou: Oi, ainda está disponível?',
  };

  const tempConfig: ProviderConfig = {
    ...providerConfig,
    activeProvider: provider,
  };

  const decision = await generateAIReplyDecision(tempConfig, prompt, fetchImpl);
  const latencyMs = Math.round(performance.now() - started);
  return {
    latencyMs,
    model: getActiveModelName(providerConfig, provider),
    decision,
  };
}
