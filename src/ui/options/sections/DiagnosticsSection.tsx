import { ArrowUpRight, Play, RotateCcw, ScanSearch } from 'lucide-react';
import { useState } from 'react';
import type { DiagnosticsResponseData } from '../../../shared/messages';
import type {
  ExtensionStorageState,
  SelectorDiagnosticsResult,
  SelectorOverrides,
} from '../../../shared/types';
import {
  Badge,
  CardHeader,
  Collapsible,
  Field,
  Notice,
  SectionHeader,
  StatusDot,
  Toggle,
} from '../../components/Primitives';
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
  const [overridesOpen, setOverridesOpen] = useState(false);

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
    <section className="space-y-5">
      <SectionHeader title="Diagnóstico" />

      {/* Ações principais */}
      <div className="fb-card space-y-4 p-5">
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => void handleRunDiagnostics()}
            disabled={running}
            className="fb-btn-primary px-4 py-2 text-[13px]"
          >
            <ScanSearch className="h-4 w-4" />
            {running ? 'Analisando...' : 'Testar seletores'}
          </button>

          <button
            type="button"
            onClick={() => void handleForceScan()}
            disabled={forcing}
            className="fb-btn-secondary px-4 py-2 text-[13px]"
          >
            <Play className="h-3.5 w-3.5" />
            {forcing ? 'Disparando...' : 'Processar agora'}
          </button>

          <button
            type="button"
            onClick={() => sendRuntimeMessage({ type: 'OPEN_OR_FOCUS_MARKETPLACE' })}
            className="fb-btn-tint px-3.5 py-2 text-[13px]"
          >
            Abrir Inbox
            <ArrowUpRight className="h-4 w-4" />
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
          <div className="space-y-4 border-t border-fb-divider-subtle pt-4 text-[13px]">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="truncate font-mono text-[12px] text-fb-secondary-text">
                {diag.url}
              </span>
              <span className="inline-flex items-center gap-1.5 rounded-full border border-fb-divider-subtle bg-fb-surface-alt px-2.5 py-1 text-[12px] font-semibold text-fb-primary">
                <StatusDot tone={diag.isMarketplace ? 'success' : 'danger'} />
                {diag.isMarketplace
                  ? `Marketplace (${diag.marketplaceSignal})`
                  : 'Não identificado'}
              </span>
            </div>

            {diag.snapshotPreview && (
              <div className="space-y-2 rounded-lg border border-fb-divider-subtle bg-fb-surface-alt p-3.5">
                <div className="flex flex-wrap items-center justify-between gap-2 text-[12px]">
                  <span className="font-semibold text-fb-primary">
                    {diag.snapshotPreview.buyerName} · {diag.snapshotPreview.listingTitle}
                  </span>
                  <span className="font-mono text-[11px] text-fb-secondary-text tabular-nums">
                    {diag.snapshotPreview.messagesCount} msgs · última: {diag.snapshotPreview.lastMessageRole}
                  </span>
                </div>

                {diag.snapshotPreview.recentMessages &&
                  diag.snapshotPreview.recentMessages.length > 0 && (
                    <div className="space-y-1.5 border-t border-fb-divider-subtle pt-2">
                      {diag.snapshotPreview.recentMessages.map((m, i) => (
                        <div key={i} className="flex items-baseline gap-2 text-[12px]">
                          <Badge tone={m.role === 'buyer' ? 'neutral' : 'blue'} mono>
                            {m.role === 'buyer' ? 'COMP' : 'VOCÊ'}
                          </Badge>
                          <span className="min-w-0 flex-1 truncate text-fb-secondary-text">
                            {m.text}
                          </span>
                          {m.roleReason && (
                            <span className="shrink-0 font-mono text-[11px] text-fb-muted">
                              {m.roleReason}
                            </span>
                          )}
                        </div>
                      ))}
                    </div>
                  )}
              </div>
            )}

            <div className="divide-y divide-fb-divider-subtle rounded-lg border border-fb-divider-subtle bg-fb-surface-alt overflow-hidden">
              {diag.items.map((item) => (
                <div key={item.key} className="flex items-center justify-between gap-3 px-3.5 py-2.5">
                  <div className="flex items-center gap-2.5 min-w-0">
                    <StatusDot tone={item.found ? 'success' : 'danger'} />
                    <div className="min-w-0">
                      <div className="text-[13px] font-medium text-fb-primary">{item.label}</div>
                      {item.sample && (
                        <div className="truncate text-[11px] text-fb-secondary-text">
                          {item.sample}
                        </div>
                      )}
                    </div>
                  </div>
                  <Badge tone="neutral" mono>
                    {item.count}
                  </Badge>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>

      {/* Conversas com IA desligada ou pausada */}
      {pausedThreads.length > 0 && (
        <div className="fb-card space-y-3 p-5">
          <CardHeader title="Conversas com IA desligada ou pausada" />
          <div className="divide-y divide-fb-divider-subtle">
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
                  className="flex items-center justify-between gap-3 py-2.5 first:pt-0 last:pb-0 text-[13px]"
                >
                  <div className="min-w-0">
                    <div className="truncate font-semibold text-fb-primary">{displayName}</div>
                    <div className="text-[12px] text-fb-secondary-text tabular-nums">
                      {isManualOff
                        ? 'IA desligada manualmente'
                        : `Pausada automaticamente até ${new Date(ts.humanPausedUntil!).toLocaleString('pt-BR')}`}
                    </div>
                  </div>
                  <div className="flex shrink-0 items-center gap-2">
                    <Toggle
                      size="sm"
                      accent="blue"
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

      {/* Seletores CSS avançados */}
      <Collapsible
        title="Seletores CSS avançados"
        badge={
          overridesCount > 0 ? (
            <Badge tone="blue">
              {overridesCount} ativo{overridesCount > 1 ? 's' : ''}
            </Badge>
          ) : undefined
        }
        open={overridesOpen}
        onToggle={() => setOverridesOpen((v) => !v)}
      >
        <div className="flex items-center justify-between gap-3">
          <p className="text-[12px] text-fb-secondary-text">
            Preencha apenas se o Facebook alterar a estrutura da página.
          </p>
          <button
            type="button"
            onClick={() =>
              void mutate((draft) => {
                draft.selectorOverrides = {};
              })
            }
            className="fb-btn-secondary shrink-0 px-2.5 py-1 text-[12px]"
          >
            <RotateCcw className="h-3.5 w-3.5" />
            Restaurar
          </button>
        </div>

        <div className="grid gap-3 sm:grid-cols-2">
          {OVERRIDE_FIELDS.map((field) => (
            <Field key={field.key} label={field.label}>
              {(id) => (
                <input
                  id={id}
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
                  className="w-full px-3 py-2 font-mono text-[12px]"
                />
              )}
            </Field>
          ))}
        </div>
      </Collapsible>
    </section>
  );
}
