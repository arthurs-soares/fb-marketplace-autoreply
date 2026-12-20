import { ArrowUpRight, ChevronDown, Play, RotateCcw, ScanSearch } from 'lucide-react';
import { useState } from 'react';
import type { DiagnosticsResponseData } from '../../../shared/messages';
import type {
  ExtensionStorageState,
  SelectorDiagnosticsResult,
  SelectorOverrides,
} from '../../../shared/types';
import { Field, Notice, StatusDot, Toggle } from '../../components/Primitives';
import { sendRuntimeMessage } from '../../hooks/useExtensionState';

interface DiagnosticsSectionProps {
  state: ExtensionStorageState;
  mutate: (updater: (draft: ExtensionStorageState) => void) => Promise<ExtensionStorageState>;
}

const OVERRIDE_FIELDS: Array<{ key: keyof SelectorOverrides; label: string; placeholder: string }> = [
  {
    key: 'composerInput',
    label: 'Caixa de digitação (Lexical)',
    placeholder: 'div[role="main"] div[contenteditable="true"][role="textbox"]',
  },
  {
    key: 'sendButton',
    label: 'Botão Enviar',
    placeholder: 'div[role="main"] [role="button"][aria-label*="Enviar" i]',
  },
  {
    key: 'threadListContainer',
    label: 'Lista de conversas',
    placeholder: 'div[role="navigation"]',
  },
  {
    key: 'threadItem',
    label: 'Item de conversa',
    placeholder: 'a[href*="/messages/t/"]',
  },
  {
    key: 'unreadBadge',
    label: 'Indicador de não lida',
    placeholder: '[aria-label*="não lida" i]',
  },
  {
    key: 'messageContainer',
    label: 'Container de mensagens',
    placeholder: 'div[role="main"] div[role="grid"]',
  },
  {
    key: 'listingHeader',
    label: 'Cabeçalho do anúncio',
    placeholder: 'div[role="main"] a[href*="/marketplace/item/"]',
  },
];

export function DiagnosticsSection({ state, mutate }: DiagnosticsSectionProps) {
  const [running, setRunning] = useState(false);
  const [forcing, setForcing] = useState(false);
  const [forceInfo, setForceInfo] = useState<string | null>(null);
  const [diag, setDiag] = useState<SelectorDiagnosticsResult | null>(null);
  const [error, setError] = useState<string | null>(null);

  const now = Date.now();
  const pausedThreads = Object.values(state.threadStates).filter(
    (t) => t.aiDisabled || (t.humanPausedUntil && t.humanPausedUntil > now)
  );

  const overridesCount = Object.keys(state.selectorOverrides).length;

  const handleRunDiagnostics = async () => {
    setRunning(true);
    setError(null);
    const resp = await sendRuntimeMessage<DiagnosticsResponseData>({
      type: 'RUN_DIAGNOSTICS_ACTIVE_TAB',
    });
    setRunning(false);
    if (resp.ok) {
      setDiag(resp.data.result);
    } else {
      setError(resp.error);
    }
  };

  const handleForceScan = async () => {
    setForcing(true);
    setForceInfo(null);
    setError(null);
    const resp = await sendRuntimeMessage({ type: 'FORCE_SCAN_ACTIVE_TAB' });
    setForcing(false);
    if (resp.ok) {
      setForceInfo('Leitura disparada. Acompanhe no Painel lateral → Logs.');
    } else {
      setError(resp.error);
    }
  };

  return (
    <section className="space-y-6">
      <header className="space-y-1">
        <h2 className="text-base font-semibold tracking-tight text-zinc-100">Diagnóstico</h2>
        <p className="text-xs text-zinc-500">
          Verifique a leitura da aba aberta do Facebook Marketplace.
        </p>
      </header>

      {/* Main actions */}
      <div className="space-y-4 rounded-xl border border-white/[0.08] bg-[#121215] p-5">
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => void handleRunDiagnostics()}
            disabled={running}
            className="inline-flex items-center gap-1.5 rounded-lg bg-zinc-100 px-3.5 py-2 text-xs font-medium text-[#0b0b0d] transition hover:bg-white disabled:opacity-40"
          >
            <ScanSearch className="h-3.5 w-3.5" />
            {running ? 'Analisando...' : 'Testar seletores'}
          </button>

          <button
            type="button"
            onClick={() => void handleForceScan()}
            disabled={forcing}
            className="inline-flex items-center gap-1.5 rounded-lg border border-white/[0.1] bg-[#18181c] px-3.5 py-2 text-xs font-medium text-zinc-200 transition hover:border-white/[0.2] disabled:opacity-40"
          >
            <Play className="h-3 w-3" />
            {forcing ? 'Disparando...' : 'Processar agora'}
          </button>

          <button
            type="button"
            onClick={() => sendRuntimeMessage({ type: 'OPEN_OR_FOCUS_MARKETPLACE' })}
            className="inline-flex items-center gap-1 rounded-lg px-2.5 py-2 text-xs text-zinc-400 transition hover:text-zinc-100"
          >
            Abrir Inbox
            <ArrowUpRight className="h-3.5 w-3.5" />
          </button>
        </div>

        {forceInfo && (
          <Notice tone="success" onDismiss={() => setForceInfo(null)}>
            {forceInfo}
          </Notice>
        )}
        {error && (
          <Notice tone="error" onDismiss={() => setError(null)}>
            {error}
          </Notice>
        )}

        {diag && (
          <div className="space-y-4 border-t border-white/[0.06] pt-4 text-xs">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="truncate font-mono text-[11px] text-zinc-500">{diag.url}</span>
              <span className="inline-flex items-center gap-1.5 text-[11px] font-medium text-zinc-300">
                <StatusDot tone={diag.isMarketplace ? 'success' : 'danger'} />
                {diag.isMarketplace
                  ? `Marketplace (${diag.marketplaceSignal})`
                  : 'Não identificado'}
              </span>
            </div>

            {diag.snapshotPreview && (
              <div className="space-y-2 rounded-lg border border-white/[0.06] bg-[#0b0b0d] p-3">
                <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
                  <span className="font-medium text-zinc-200">
                    {diag.snapshotPreview.buyerName} · {diag.snapshotPreview.listingTitle}
                  </span>
                  <span className="font-mono text-[10px] text-zinc-500 tabular-nums">
                    {diag.snapshotPreview.messagesCount} msgs · última: {diag.snapshotPreview.lastMessageRole}
                  </span>
                </div>

                {diag.snapshotPreview.recentMessages &&
                  diag.snapshotPreview.recentMessages.length > 0 && (
                    <div className="space-y-1 border-t border-white/[0.06] pt-2">
                      {diag.snapshotPreview.recentMessages.map((m, i) => (
                        <div key={i} className="flex items-baseline gap-2 text-[11px]">
                          <span
                            className={`shrink-0 font-mono text-[10px] ${
                              m.role === 'buyer' ? 'text-zinc-200' : 'text-emerald-400'
                            }`}
                          >
                            {m.role === 'buyer' ? 'COMP' : 'VOCÊ'}
                          </span>
                          <span className="min-w-0 flex-1 truncate text-zinc-400">{m.text}</span>
                          {m.roleReason && (
                            <span className="shrink-0 font-mono text-[10px] text-zinc-600">
                              {m.roleReason}
                            </span>
                          )}
                        </div>
                      ))}
                    </div>
                  )}
              </div>
            )}

            <div className="divide-y divide-white/[0.05] rounded-lg border border-white/[0.06] bg-[#0b0b0d]">
              {diag.items.map((item) => (
                <div key={item.key} className="flex items-center justify-between gap-3 px-3 py-2">
                  <div className="flex items-center gap-2.5 min-w-0">
                    <StatusDot tone={item.found ? 'success' : 'danger'} />
                    <div className="min-w-0">
                      <div className="text-xs text-zinc-200">{item.label}</div>
                      {item.sample && (
                        <div className="truncate text-[10px] text-zinc-500">{item.sample}</div>
                      )}
                    </div>
                  </div>
                  <span className="shrink-0 font-mono text-[11px] text-zinc-500 tabular-nums">
                    {item.count}
                  </span>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>

      {/* Paused or AI-disabled threads */}
      {pausedThreads.length > 0 && (
        <div className="space-y-3 rounded-xl border border-white/[0.08] bg-[#121215] p-5">
          <div className="space-y-0.5">
            <h3 className="text-[13px] font-medium text-zinc-100">
              Conversas com IA desligada ou pausada
            </h3>
            <p className="text-[11px] text-zinc-500">
              Você também pode ligar ou desligar direto no botão flutuante de cada conversa no Facebook.
            </p>
          </div>
          <div className="divide-y divide-white/[0.06]">
            {pausedThreads.map((ts) => {
              const displayName = ts.buyerName
                ? ts.listingTitle
                  ? `${ts.buyerName} · ${ts.listingTitle}`
                  : ts.buyerName
                : ts.threadId;
              const isManualOff = Boolean(ts.aiDisabled);
              return (
                <div
                  key={ts.threadId}
                  className="flex items-center justify-between gap-3 py-2.5 first:pt-0 last:pb-0 text-xs"
                >
                  <div className="min-w-0">
                    <div className="truncate font-medium text-zinc-200">{displayName}</div>
                    <div className="text-[11px] text-zinc-500 tabular-nums">
                      {isManualOff
                        ? 'IA desligada manualmente'
                        : `Pausada automaticamente até ${new Date(ts.humanPausedUntil!).toLocaleString('pt-BR')}`}
                    </div>
                  </div>
                  <div className="flex shrink-0 items-center gap-2">
                    <Toggle
                      size="sm"
                      accent="emerald"
                      checked={false}
                      onChange={(next) => {
                        if (next) {
                          void sendRuntimeMessage({
                            type: 'SET_THREAD_AI_ENABLED',
                            payload: {
                              threadId: ts.threadId,
                              enabled: true,
                              buyerName: ts.buyerName,
                              listingTitle: ts.listingTitle,
                              threadUrl: ts.threadUrl,
                            },
                          });
                        }
                      }}
                      ariaLabel={`Ligar respostas de IA para ${displayName}`}
                    />
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Collapsible Advanced CSS Overrides */}
      <details className="group rounded-xl border border-white/[0.08] bg-[#121215]">
        <summary className="flex cursor-pointer list-none items-center justify-between gap-2 px-5 py-3.5 text-[13px] font-medium text-zinc-300 transition hover:text-zinc-100">
          <span>
            Seletores CSS avançados
            {overridesCount > 0 && (
              <span className="ml-2 text-[11px] text-zinc-500 tabular-nums">
                ({overridesCount} ativo{overridesCount > 1 ? 's' : ''})
              </span>
            )}
          </span>
          <ChevronDown className="h-4 w-4 text-zinc-500 transition-transform group-open:rotate-180" />
        </summary>

        <div className="space-y-4 border-t border-white/[0.06] px-5 py-4">
          <div className="flex items-center justify-between gap-3">
            <p className="text-[11px] text-zinc-500">
              Preencha apenas se o Facebook alterar a estrutura da página.
            </p>
            <button
              type="button"
              onClick={() =>
                void mutate((draft) => {
                  draft.selectorOverrides = {};
                })
              }
              className="inline-flex shrink-0 items-center gap-1 text-[11px] text-zinc-400 transition hover:text-zinc-100"
            >
              <RotateCcw className="h-3 w-3" />
              Restaurar
            </button>
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            {OVERRIDE_FIELDS.map((field) => (
              <Field key={field.key} label={field.label}>
                <input
                  type="text"
                  value={state.selectorOverrides[field.key] ?? ''}
                  onChange={(e) => {
                    const val = e.target.value;
                    void mutate((draft) => {
                      if (val.trim()) {
                        draft.selectorOverrides[field.key] = val;
                      } else {
                        delete draft.selectorOverrides[field.key];
                      }
                    });
                  }}
                  placeholder={field.placeholder}
                  className="w-full px-3 py-1.5 font-mono text-[11px]"
                />
              </Field>
            ))}
          </div>
        </div>
      </details>
    </section>
  );
}
