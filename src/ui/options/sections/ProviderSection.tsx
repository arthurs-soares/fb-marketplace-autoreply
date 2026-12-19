import { Check, Copy, ExternalLink, LogIn, PlugZap } from 'lucide-react';
import { useState } from 'react';
import { getGoogleOAuthRedirectUri } from '../../../core/auth/googleOAuth';
import type { ModelsResponseData } from '../../../shared/messages';
import type { ExtensionStorageState, ProviderId } from '../../../shared/types';
import { ModelSelector } from '../../components/ModelSelector';
import { Field, Notice, SegmentedControl, StatusDot } from '../../components/Primitives';
import { sendRuntimeMessage } from '../../hooks/useExtensionState';

interface ProviderSectionProps {
  state: ExtensionStorageState;
  mutate: (updater: (draft: ExtensionStorageState) => void) => Promise<ExtensionStorageState>;
}

export function ProviderSection({ state, mutate }: ProviderSectionProps) {
  const [connecting, setConnecting] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [testing, setTesting] = useState(false);
  const [statusMsg, setStatusMsg] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const [copiedUri, setCopiedUri] = useState(false);

  const active = state.provider.activeProvider;
  const googleRedirectUri = getGoogleOAuthRedirectUri();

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
    <section className="space-y-6">
      <header className="space-y-1">
        <h2 className="text-base font-semibold tracking-tight text-zinc-100">IA & Modelos</h2>
        <p className="text-xs text-zinc-500">
          Escolha o provedor, conecte sua conta ou chave e selecione o modelo desejado.
        </p>
      </header>

      {/* Provider cards */}
      <div className="grid gap-2.5 sm:grid-cols-2">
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
              onClick={() => void setActiveProvider(item.id)}
              className={`rounded-xl border p-3.5 text-left transition ${
                isActive
                  ? 'border-white/25 bg-[#16161a]'
                  : 'border-white/[0.08] bg-[#121215] hover:border-white/[0.15]'
              }`}
            >
              <div className="flex items-center justify-between gap-2">
                <span className="text-[13px] font-medium text-zinc-100">{item.title}</span>
                <StatusDot tone={isActive ? 'success' : 'neutral'} />
              </div>
              <p className="mt-1 text-[11px] text-zinc-500">{item.subtitle}</p>
            </button>
          );
        })}
      </div>

      {/* OPENROUTER */}
      {active === 'openrouter' && (
        <div className="space-y-4">
          <div className="space-y-4 rounded-xl border border-white/[0.08] bg-[#121215] p-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h3 className="text-[13px] font-medium text-zinc-100">Autenticação</h3>
                <p className="text-[11px] text-zinc-500">
                  Entre com Google via OAuth PKCE ou cole uma API Key.
                </p>
              </div>
              <button
                type="button"
                onClick={() => void handleOpenRouterOAuth()}
                disabled={connecting}
                className="inline-flex items-center gap-1.5 rounded-lg bg-zinc-100 px-3 py-1.5 text-xs font-medium text-[#0b0b0d] transition hover:bg-white disabled:opacity-40"
              >
                <LogIn className="h-3.5 w-3.5" />
                {connecting ? 'Conectando...' : 'Conectar com OpenRouter'}
              </button>
            </div>

            {state.provider.openrouter.apiKey && (
              <div className="flex items-center justify-between rounded-lg border border-white/[0.06] bg-[#0b0b0d] px-3 py-2 text-xs">
                <span className="inline-flex items-center gap-2 text-zinc-300">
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
                  className="text-[11px] text-zinc-500 transition hover:text-rose-300"
                >
                  Desconectar
                </button>
              </div>
            )}

            <div className="border-t border-white/[0.06] pt-3">
              <Field
                label="API Key manual"
                action={
                  <a
                    href="https://openrouter.ai/keys"
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1 text-[11px] text-zinc-500 transition hover:text-zinc-200"
                  >
                    openrouter.ai/keys
                    <ExternalLink className="h-2.5 w-2.5" />
                  </a>
                }
              >
                <input
                  type="password"
                  value={state.provider.openrouter.apiKey}
                  onChange={(e) => {
                    const value = e.target.value;
                    void mutate((draft) => {
                      draft.provider.openrouter.apiKey = value;
                      draft.provider.openrouter.authMethod = value.trim() ? 'api_key' : 'none';
                    });
                  }}
                  placeholder="sk-or-v1-..."
                  className="w-full px-3 py-2 font-mono text-xs"
                />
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
          <div className="space-y-4 rounded-xl border border-white/[0.08] bg-[#121215] p-4">
            <div className="max-w-xs">
              <SegmentedControl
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
                hint="Conecta diretamente em generativelanguage.googleapis.com."
                action={
                  <a
                    href="https://aistudio.google.com/apikey"
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1 text-[11px] text-zinc-500 transition hover:text-zinc-200"
                  >
                    Obter chave
                    <ExternalLink className="h-2.5 w-2.5" />
                  </a>
                }
              >
                <input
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
                  className="w-full px-3 py-2 font-mono text-xs"
                />
              </Field>
            ) : (
              <div className="space-y-3">
                <Field label="URI de redirecionamento autorizada">
                  <div className="flex items-center gap-2 rounded-lg border border-white/[0.08] bg-[#0b0b0d] px-3 py-1.5">
                    <code className="flex-1 truncate text-[11px] text-zinc-400">
                      {googleRedirectUri}
                    </code>
                    <button
                      type="button"
                      onClick={() => void copyRedirectUri()}
                      className="inline-flex shrink-0 items-center gap-1 rounded px-2 py-1 text-[11px] text-zinc-300 transition hover:bg-white/[0.06]"
                    >
                      {copiedUri ? <Check className="h-3 w-3" /> : <Copy className="h-3 w-3" />}
                      {copiedUri ? 'Copiado' : 'Copiar'}
                    </button>
                  </div>
                </Field>

                <div className="grid gap-3 sm:grid-cols-2">
                  <Field label="OAuth Client ID">
                    <input
                      type="text"
                      value={state.provider.gemini.oauthClientId}
                      onChange={(e) => {
                        const val = e.target.value;
                        void mutate((draft) => {
                          draft.provider.gemini.oauthClientId = val;
                        });
                      }}
                      placeholder="123456-xxx.apps.googleusercontent.com"
                      className="w-full px-3 py-2 font-mono text-xs"
                    />
                  </Field>
                  <Field label="Project ID (opcional)">
                    <input
                      type="text"
                      value={state.provider.gemini.oauthProjectId}
                      onChange={(e) => {
                        const val = e.target.value;
                        void mutate((draft) => {
                          draft.provider.gemini.oauthProjectId = val;
                        });
                      }}
                      placeholder="meu-projeto-gcp"
                      className="w-full px-3 py-2 font-mono text-xs"
                    />
                  </Field>
                </div>

                <div className="flex flex-wrap items-center gap-3 pt-1">
                  <button
                    type="button"
                    onClick={() => void handleGeminiOAuth()}
                    disabled={connecting}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-zinc-100 px-3.5 py-1.5 text-xs font-medium text-[#0b0b0d] transition hover:bg-white disabled:opacity-40"
                  >
                    <LogIn className="h-3.5 w-3.5" />
                    {connecting
                      ? 'Conectando...'
                      : geminiOauthValid
                        ? 'Reconectar'
                        : 'Entrar com Google'}
                  </button>

                  {geminiOauthValid && (
                    <span className="inline-flex items-center gap-2 text-xs text-zinc-400 tabular-nums">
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

      {/* Test connection */}
      <div className="flex flex-wrap items-center gap-3">
        <button
          type="button"
          onClick={() => void handleTestConnection()}
          disabled={testing}
          className="inline-flex items-center gap-1.5 rounded-lg border border-white/[0.1] bg-[#121215] px-3.5 py-2 text-xs font-medium text-zinc-200 transition hover:border-white/[0.2] hover:bg-[#18181c] disabled:opacity-40"
        >
          <PlugZap className="h-3.5 w-3.5 text-zinc-400" />
          {testing ? 'Testando...' : 'Testar conexão'}
        </button>

        {statusMsg && (
          <div className="flex-1 min-w-[200px]">
            <Notice
              tone={statusMsg.type === 'ok' ? 'success' : 'error'}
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
