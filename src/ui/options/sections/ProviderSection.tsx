import { Check, Copy, ExternalLink, Eye, EyeOff, LogIn, PlugZap } from 'lucide-react';
import { useState } from 'react';
import { normalizeOpenRouterApiKey } from '../../../core/ai/openrouter';
import { getGoogleOAuthRedirectUri } from '../../../core/auth/googleOAuth';
import type { ModelsResponseData } from '../../../shared/messages';
import type { ExtensionStorageState, ProviderId } from '../../../shared/types';
import { ModelSelector } from '../../components/ModelSelector';
import {
  CardHeader,
  Field,
  Notice,
  SectionHeader,
  SegmentedControl,
  StatusDot,
} from '../../components/Primitives';
import { sendRuntimeMessage } from '../../hooks/useExtensionState';

interface ProviderSectionProps {
  state: ExtensionStorageState;
  mutate: (updater: (draft: ExtensionStorageState) => void) => Promise<ExtensionStorageState>;
  hasUnsavedChanges?: boolean;
}

export function ProviderSection({ state, mutate, hasUnsavedChanges = false }: ProviderSectionProps) {
  const [connecting, setConnecting] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [testing, setTesting] = useState(false);
  const [statusMsg, setStatusMsg] = useState<{ type: 'ok' | 'warning' | 'err'; text: string } | null>(null);
  const [copiedUri, setCopiedUri] = useState(false);
  const [showOpenRouterKey, setShowOpenRouterKey] = useState(false);

  const active = state.provider.activeProvider;
  const googleRedirectUri = getGoogleOAuthRedirectUri();
  const normalizedOpenRouterKey = normalizeOpenRouterApiKey(state.provider.openrouter.apiKey);
  const hasInvalidOpenRouterKeyFormat =
    Boolean(normalizedOpenRouterKey) && !normalizedOpenRouterKey.startsWith('sk-or-');

  const setActiveProvider = async (provider: ProviderId) => {
    await mutate((draft) => {
      draft.provider.activeProvider = provider;
    });
    setStatusMsg(null);
  };

  const handleOpenRouterOAuth = async () => {
    setConnecting(true);
    setStatusMsg(null);
    const resp = await sendRuntimeMessage({ type: 'OPENROUTER_START_OAUTH' });
    setConnecting(false);
    if (resp.ok) {
      setStatusMsg({ type: 'ok', text: 'OpenRouter conectado. Lista de modelos atualizada.' });
    } else {
      setStatusMsg({ type: 'err', text: resp.error });
    }
  };

  const handleGeminiOAuth = async () => {
    const clientId = state.provider.gemini.oauthClientId.trim();
    if (!clientId) {
      setStatusMsg({
        type: 'err',
        text: 'Informe o Google OAuth Client ID antes de entrar com Google.',
      });
      return;
    }
    setConnecting(true);
    setStatusMsg(null);
    const resp = await sendRuntimeMessage({
      type: 'GEMINI_START_OAUTH',
      payload: {
        clientId,
        projectId: state.provider.gemini.oauthProjectId,
      },
    });
    setConnecting(false);
    if (resp.ok) {
      setStatusMsg({ type: 'ok', text: 'Conta Google conectada à API Gemini.' });
    } else {
      setStatusMsg({ type: 'err', text: resp.error });
    }
  };

  const handleRefreshModels = async (provider: ProviderId) => {
    setRefreshing(true);
    setStatusMsg(null);
    const resp = await sendRuntimeMessage<ModelsResponseData>({
      type: 'REFRESH_MODELS',
      payload: { provider, force: true },
    });
    setRefreshing(false);
    if (resp.ok) {
      setStatusMsg({ type: 'ok', text: `${resp.data.models.length} modelos carregados.` });
    } else {
      setStatusMsg({ type: 'err', text: resp.error });
    }
  };

  const handleTestConnection = async () => {
    if (hasUnsavedChanges) {
      setStatusMsg({
        type: 'warning',
        text: 'Salve as alterações no topo antes de testar a conexão.',
      });
      return;
    }
    setTesting(true);
    setStatusMsg(null);
    const resp = await sendRuntimeMessage<{
      latencyMs: number;
      model: string;
      decision: { replyText: string | null };
    }>({
      type: 'TEST_AI_CONNECTION',
      payload: { provider: active },
    });
    setTesting(false);
    if (resp.ok) {
      setStatusMsg({
        type: 'ok',
        text: `${resp.data.model} respondeu em ${resp.data.latencyMs}ms.`,
      });
    } else {
      setStatusMsg({ type: 'err', text: resp.error });
    }
  };

  const copyRedirectUri = async () => {
    await navigator.clipboard.writeText(googleRedirectUri);
    setCopiedUri(true);
    setTimeout(() => setCopiedUri(false), 1800);
  };

  const geminiOauthValid =
    state.provider.gemini.authMethod === 'google_oauth' &&
    Boolean(state.provider.gemini.oauthAccessToken) &&
    (state.provider.gemini.oauthExpiresAt === 0 ||
      Date.now() < state.provider.gemini.oauthExpiresAt);

  return (
    <section className="space-y-5">
      <SectionHeader title="IA & Modelos" />

      {/* Cards de seleção de provedor */}
      <div className="grid gap-3 sm:grid-cols-2">
        {(
          [
            {
              id: 'openrouter',
              title: 'OpenRouter',
              subtitle: 'Login Google em 1 clique · inclui modelos grátis',
            },
            {
              id: 'gemini',
              title: 'Google Gemini',
              subtitle: 'API oficial direta · Gemini 2.5 Flash e Pro',
            },
          ] as Array<{ id: ProviderId; title: string; subtitle: string }>
        ).map((item) => {
          const isActive = active === item.id;
          return (
            <button
              key={item.id}
              type="button"
              aria-pressed={isActive}
              onClick={() => void setActiveProvider(item.id)}
              className={`rounded-lg border p-4 text-left shadow-fb-card transition ${
                isActive
                  ? 'border-fb-blue bg-fb-active ring-1 ring-fb-blue/30'
                  : 'border-fb-divider-subtle bg-fb-surface hover:bg-fb-hover'
              }`}
            >
              <div className="flex items-center justify-between gap-2">
                <span
                  className={`text-[15px] font-bold ${
                    isActive ? 'text-fb-blue-text' : 'text-fb-primary'
                  }`}
                >
                  {item.title}
                </span>
                <StatusDot tone={isActive ? 'success' : 'neutral'} />
              </div>
              <p className="mt-1 text-[12px] text-fb-secondary-text">{item.subtitle}</p>
            </button>
          );
        })}
      </div>

      {/* OPENROUTER */}
      {active === 'openrouter' && (
        <div className="space-y-4">
          <div className="fb-card space-y-4 p-5">
            <CardHeader
              title="Autenticação"
              actions={
                <button
                  type="button"
                  onClick={() => void handleOpenRouterOAuth()}
                  disabled={connecting}
                  className="fb-btn-primary px-3.5 py-2 text-[13px]"
                >
                  <LogIn className="h-4 w-4" />
                  {connecting ? 'Conectando...' : 'Conectar com OpenRouter'}
                </button>
              }
            />

            {normalizedOpenRouterKey && (
              <div className="flex items-center justify-between rounded-lg border border-fb-divider-subtle bg-fb-surface-alt px-3.5 py-2.5 text-[13px]">
                <span className="inline-flex items-center gap-2 font-medium text-fb-primary">
                  <StatusDot tone="success" />
                  Conectado (
                  {state.provider.openrouter.authMethod === 'oauth_pkce' ? 'OAuth' : 'API Key'})
                </span>
                <button
                  type="button"
                  onClick={() =>
                    void mutate((draft) => {
                      draft.provider.openrouter.apiKey = '';
                      draft.provider.openrouter.authMethod = 'none';
                    })
                  }
                  className="rounded-md px-2 py-1 text-[12px] font-semibold text-fb-red-text transition hover:bg-fb-red-soft"
                >
                  Desconectar
                </button>
              </div>
            )}

            <div className="border-t border-fb-divider-subtle pt-4">
              <Field
                label="API Key manual"
                hint={
                  hasInvalidOpenRouterKeyFormat
                    ? 'A chave do OpenRouter normalmente começa com "sk-or-v1-...". Confira o valor colado sem aspas ou texto extra.'
                    : undefined
                }
                action={
                  <a
                    href="https://openrouter.ai/keys"
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1 text-[12px] font-semibold text-fb-blue-text hover:underline"
                  >
                    openrouter.ai/keys
                    <ExternalLink className="h-3 w-3" />
                  </a>
                }
              >
                {(id) => (
                  <div className="flex items-center gap-2">
                    <input
                      id={id}
                      type={showOpenRouterKey ? 'text' : 'password'}
                      value={state.provider.openrouter.apiKey}
                      onChange={(e) => {
                        const value = e.target.value;
                        void mutate((draft) => {
                          draft.provider.openrouter.apiKey = value;
                          draft.provider.openrouter.authMethod = normalizeOpenRouterApiKey(value)
                            ? 'api_key'
                            : 'none';
                        });
                      }}
                      placeholder="sk-or-v1-..."
                      className="w-full px-3 py-2 font-mono text-[13px]"
                    />
                    <button
                      type="button"
                      onClick={() => setShowOpenRouterKey((v) => !v)}
                      title={showOpenRouterKey ? 'Ocultar chave' : 'Mostrar chave'}
                      aria-label={
                        showOpenRouterKey
                          ? 'Ocultar API Key do OpenRouter'
                          : 'Mostrar API Key do OpenRouter'
                      }
                      className="fb-icon-circle h-9 w-9 shrink-0"
                    >
                      {showOpenRouterKey ? (
                        <EyeOff className="h-4 w-4" />
                      ) : (
                        <Eye className="h-4 w-4" />
                      )}
                    </button>
                  </div>
                )}
              </Field>
            </div>
          </div>

          <ModelSelector
            provider="openrouter"
            models={state.provider.cachedModels.openrouter.models}
            selectedModel={state.provider.openrouter.selectedModel}
            onSelect={(modelId) =>
              void mutate((draft) => {
                draft.provider.openrouter.selectedModel = modelId;
              })
            }
            onRefresh={() => void handleRefreshModels('openrouter')}
            refreshing={refreshing}
          />
        </div>
      )}

      {/* GEMINI */}
      {active === 'gemini' && (
        <div className="space-y-4">
          <div className="fb-card space-y-4 p-5">
            <div className="max-w-xs">
              <SegmentedControl
                ariaLabel="Método de autenticação Gemini"
                size="sm"
                value={
                  state.provider.gemini.authMethod === 'google_oauth'
                    ? 'google_oauth'
                    : 'api_key'
                }
                onChange={(mode) =>
                  void mutate((draft) => {
                    draft.provider.gemini.authMethod = mode;
                  })
                }
                options={[
                  { value: 'api_key', label: 'API Key' },
                  { value: 'google_oauth', label: 'Conta Google (OAuth)' },
                ]}
              />
            </div>

            {state.provider.gemini.authMethod !== 'google_oauth' ? (
              <Field
                label="Chave da API Gemini"
                action={
                  <a
                    href="https://aistudio.google.com/apikey"
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1 text-[12px] font-semibold text-fb-blue-text hover:underline"
                  >
                    Obter chave
                    <ExternalLink className="h-3 w-3" />
                  </a>
                }
              >
                {(id) => (
                  <input
                    id={id}
                    type="password"
                    value={state.provider.gemini.apiKey}
                    onChange={(e) => {
                      const value = e.target.value;
                      void mutate((draft) => {
                        draft.provider.gemini.apiKey = value;
                        draft.provider.gemini.authMethod = value.trim() ? 'api_key' : 'none';
                      });
                    }}
                    placeholder="AIzaSy..."
                    className="w-full px-3 py-2 font-mono text-[13px]"
                  />
                )}
              </Field>
            ) : (
              <div className="space-y-3.5">
                <div className="space-y-1.5">
                  <span className="block text-[13px] font-semibold text-fb-primary">
                    URI de redirecionamento autorizada
                  </span>
                  <div className="flex items-center gap-2 rounded-lg border border-fb-divider-subtle bg-fb-surface-alt px-3 py-2">
                    <code className="flex-1 truncate text-[12px] text-fb-secondary-text">
                      {googleRedirectUri}
                    </code>
                    <button
                      type="button"
                      onClick={() => void copyRedirectUri()}
                      className="fb-btn-secondary shrink-0 px-2.5 py-1 text-[12px]"
                    >
                      {copiedUri ? <Check className="h-3.5 w-3.5 text-fb-green" /> : <Copy className="h-3.5 w-3.5" />}
                      {copiedUri ? 'Copiado' : 'Copiar'}
                    </button>
                  </div>
                </div>

                <div className="grid gap-3 sm:grid-cols-2">
                  <Field label="OAuth Client ID">
                    {(id) => (
                      <input
                        id={id}
                        type="text"
                        value={state.provider.gemini.oauthClientId}
                        onChange={(e) => {
                          const val = e.target.value;
                          void mutate((draft) => {
                            draft.provider.gemini.oauthClientId = val;
                          });
                        }}
                        placeholder="123456-xxx.apps.googleusercontent.com"
                        className="w-full px-3 py-2 font-mono text-[13px]"
                      />
                    )}
                  </Field>
                  <Field label="Project ID (opcional)">
                    {(id) => (
                      <input
                        id={id}
                        type="text"
                        value={state.provider.gemini.oauthProjectId}
                        onChange={(e) => {
                          const val = e.target.value;
                          void mutate((draft) => {
                            draft.provider.gemini.oauthProjectId = val;
                          });
                        }}
                        placeholder="meu-projeto-gcp"
                        className="w-full px-3 py-2 font-mono text-[13px]"
                      />
                    )}
                  </Field>
                </div>

                <div className="flex flex-wrap items-center gap-3 pt-1">
                  <button
                    type="button"
                    onClick={() => void handleGeminiOAuth()}
                    disabled={connecting}
                    className="fb-btn-primary px-4 py-2 text-[13px]"
                  >
                    <LogIn className="h-4 w-4" />
                    {connecting
                      ? 'Conectando...'
                      : geminiOauthValid
                        ? 'Reconectar'
                        : 'Entrar com Google'}
                  </button>

                  {geminiOauthValid && (
                    <span className="inline-flex items-center gap-2 text-[12px] font-medium text-fb-secondary-text tabular-nums">
                      <StatusDot tone="success" />
                      Ativo até{' '}
                      {new Date(state.provider.gemini.oauthExpiresAt).toLocaleTimeString('pt-BR', {
                        hour: '2-digit',
                        minute: '2-digit',
                      })}
                    </span>
                  )}
                </div>
              </div>
            )}
          </div>

          <ModelSelector
            provider="gemini"
            models={state.provider.cachedModels.gemini.models}
            selectedModel={state.provider.gemini.selectedModel}
            onSelect={(modelId) =>
              void mutate((draft) => {
                draft.provider.gemini.selectedModel = modelId;
              })
            }
            onRefresh={() => void handleRefreshModels('gemini')}
            refreshing={refreshing}
          />
        </div>
      )}

      {/* Testar conexão */}
      <div className="flex flex-wrap items-center gap-3">
        <button
          type="button"
          onClick={() => void handleTestConnection()}
          disabled={testing}
          className="fb-btn-secondary px-4 py-2 text-[13px]"
        >
          <PlugZap className="h-4 w-4 text-fb-blue" />
          {testing ? 'Testando...' : 'Testar conexão'}
        </button>

        {statusMsg && (
          <div className="flex-1 min-w-[220px]">
            <Notice
              tone={
                statusMsg.type === 'ok'
                  ? 'success'
                  : statusMsg.type === 'warning'
                    ? 'warning'
                    : 'error'
              }
              onDismiss={() => setStatusMsg(null)}
            >
              {statusMsg.text}
            </Notice>
          </div>
        )}
      </div>
    </section>
  );
}
