import {
  ArrowUpRight,
  Inbox,
  MessageSquareCheck,
  PanelRight,
  Settings,
  Sparkles,
  Store,
} from 'lucide-react';
import { useState } from 'react';
import { getActiveModelName, isProviderConfigured } from '../../core/ai/provider';
import { appendLog } from '../../shared/storage';
import {
  Badge,
  FacebookBrandMark,
  Notice,
  SegmentedControl,
  Skeleton,
  StatusDot,
  Toggle,
} from '../components/Primitives';
import { sendRuntimeMessage, useExtensionState } from '../hooks/useExtensionState';
import { useSidePanelOpener } from '../utils/sidePanel';

export function PopupApp() {
  const { state, loading, mutate } = useExtensionState();
  const openSidePanel = useSidePanelOpener();
  const [panelError, setPanelError] = useState<string | null>(null);

  const handleOpenSidePanel = () => {
    setPanelError(null);
    void openSidePanel({ closePopup: true }).then((res) => {
      if (!res.ok) setPanelError(res.error);
    });
  };

  const pendingReviews = state.reviewQueue.filter((i) => i.status === 'pending').length;
  const aiReady = isProviderConfigured(state.provider);
  const activeModel = getActiveModelName(state.provider);
  const providerLabel =
    state.provider.activeProvider === 'openrouter' ? 'OpenRouter' : 'Gemini';

  const setEnabled = async (next: boolean) => {
    await mutate((draft) => {
      draft.rules.enabled = next;
      appendLog(draft, {
        level: 'info',
        type: 'system',
        summary: next
          ? `Automação ATIVADA (${draft.rules.mode === 'draft_only' ? 'Modo Rascunho' : 'Auto + Triagem'}).`
          : 'Automação PAUSADA pelo usuário.',
      });
    });
  };

  const setMode = async (mode: 'draft_only' | 'auto_with_triage') => {
    await mutate((draft) => {
      draft.rules.mode = mode;
      appendLog(draft, {
        level: 'info',
        type: 'system',
        summary:
          mode === 'draft_only'
            ? 'Modo alterado para Rascunho (sem envio automático).'
            : 'Modo alterado para Auto + Triagem (envio automático ativado).',
      });
    });
  };

  if (loading) {
    return (
      <div
        role="status"
        aria-label="Carregando extensão"
        className="w-[360px] bg-fb-bg text-fb-primary"
      >
        <div className="flex items-center justify-between gap-3 bg-fb-surface px-4 py-3 shadow-fb-topbar">
          <div className="flex items-center gap-2.5">
            <Skeleton className="h-9 w-9 rounded-lg" />
            <div className="space-y-1.5">
              <Skeleton className="h-3.5 w-36" />
              <Skeleton className="h-2.5 w-24" />
            </div>
          </div>
          <Skeleton className="h-6 w-11 rounded-full" />
        </div>
        <div className="space-y-3 p-3.5">
          <div className="fb-card p-2">
            <Skeleton className="h-8 w-full rounded-md" />
          </div>
          <div className="fb-card space-y-3 p-3.5">
            <div className="flex items-center gap-2.5">
              <Skeleton className="h-9 w-9 rounded-full" />
              <div className="flex-1 space-y-1.5">
                <Skeleton className="h-3 w-28" />
                <Skeleton className="h-2.5 w-36" />
              </div>
            </div>
            <div className="flex items-center gap-2.5">
              <Skeleton className="h-9 w-9 rounded-full" />
              <div className="flex-1 space-y-1.5">
                <Skeleton className="h-3 w-24" />
                <Skeleton className="h-2.5 w-32" />
              </div>
            </div>
          </div>
          <div className="grid grid-cols-2 gap-2">
            <div className="fb-kpi-tile space-y-1.5">
              <Skeleton className="h-5 w-5 rounded-md" />
              <Skeleton className="h-3 w-20" />
              <Skeleton className="h-6 w-10" />
            </div>
            <div className="fb-kpi-tile space-y-1.5">
              <Skeleton className="h-5 w-5 rounded-md" />
              <Skeleton className="h-3 w-16" />
              <Skeleton className="h-6 w-10" />
            </div>
          </div>
          <div className="flex items-center gap-2 pt-0.5">
            <Skeleton className="h-9 flex-1 rounded-lg" />
            <Skeleton className="h-9 w-24 rounded-lg" />
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="w-[360px] bg-fb-bg text-fb-primary">
      {/* Cabeçalho estilo barra do Facebook */}
      <header className="flex items-center justify-between gap-3 bg-fb-surface px-4 py-3 shadow-fb-topbar">
        <div className="flex items-center gap-2.5 min-w-0">
          <FacebookBrandMark
            size="md"
            statusTone={state.rules.enabled ? 'success' : 'neutral'}
            pulse={state.rules.enabled && state.watchdog.contentScriptAlive}
          />
          <div className="min-w-0">
            <h1 className="truncate text-[15px] font-bold leading-tight tracking-tight text-fb-primary">
              Marketplace AutoReply
            </h1>
            <p className="text-[12px] text-fb-secondary-text">
              {state.rules.enabled
                ? state.rules.mode === 'draft_only'
                  ? 'Ativo · Rascunho'
                  : 'Ativo · Automático'
                : 'Pausado'}
            </p>
          </div>
        </div>

        <Toggle
          checked={state.rules.enabled}
          onChange={(v) => void setEnabled(v)}
          accent="blue"
          ariaLabel={state.rules.enabled ? 'Pausar automação' : 'Ativar automação'}
        />
      </header>

      <div className="p-3.5 space-y-3">
        {/* Seletor de modo */}
        <div className="fb-card p-2">
          <SegmentedControl
            ariaLabel="Modo de operação"
            value={state.rules.mode}
            onChange={(v) => void setMode(v)}
            options={[
              { value: 'draft_only', label: 'Rascunho' },
              { value: 'auto_with_triage', label: 'Automático' },
            ]}
          />
        </div>

        {/* Status das conexões (lista estilo menu Facebook com ícones circulares) */}
        <div className="fb-card divide-y divide-fb-divider-subtle overflow-hidden">
          <div className="flex items-center justify-between gap-3 px-3.5 py-2.5">
            <div className="flex items-center gap-2.5 min-w-0">
              <div
                className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-full ${
                  state.watchdog.contentScriptAlive
                    ? 'bg-fb-tint text-fb-blue-text'
                    : 'bg-fb-amber-soft text-fb-amber-text'
                }`}
              >
                <Store className="h-[18px] w-[18px]" />
              </div>
              <div className="min-w-0">
                <div className="flex items-center gap-1.5">
                  <StatusDot tone={state.watchdog.contentScriptAlive ? 'success' : 'warning'} />
                  <span className="truncate text-[13px] font-semibold text-fb-primary">
                    {state.watchdog.contentScriptAlive
                      ? 'Inbox conectado'
                      : 'Inbox desconectado'}
                  </span>
                </div>
                <div className="truncate text-[12px] text-fb-secondary-text">
                  {state.watchdog.contentScriptAlive
                    ? 'Monitorando em tempo real'
                    : 'Abra o Marketplace Inbox'}
                </div>
              </div>
            </div>

            <button
              type="button"
              onClick={() => sendRuntimeMessage({ type: 'OPEN_OR_FOCUS_MARKETPLACE' })}
              className="fb-btn-tint h-8 shrink-0 px-3 text-[12px]"
            >
              Abrir
              <ArrowUpRight className="h-3.5 w-3.5" />
            </button>
          </div>

          <div className="flex items-center justify-between gap-3 px-3.5 py-2.5">
            <div className="flex items-center gap-2.5 min-w-0">
              <div
                className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-full ${
                  aiReady
                    ? 'bg-fb-green-soft text-fb-green-text'
                    : 'bg-fb-red-soft text-fb-red-text'
                }`}
              >
                <Sparkles className="h-4 w-4" />
              </div>
              <div className="min-w-0">
                <div className="flex items-center gap-1.5">
                  <StatusDot tone={aiReady ? 'success' : 'danger'} />
                  <span className="truncate text-[13px] font-semibold text-fb-primary">
                    {providerLabel}
                  </span>
                </div>
                <div className="truncate font-mono text-[11px] text-fb-secondary-text">
                  {aiReady ? activeModel : 'Não conectado'}
                </div>
              </div>
            </div>

            {!aiReady && (
              <button
                type="button"
                onClick={() => chrome.runtime.openOptionsPage()}
                className="fb-btn-tint h-8 shrink-0 px-3 text-[12px]"
              >
                Conectar
              </button>
            )}
          </div>
        </div>

        {(state.watchdog.lastError || panelError) && (
          <Notice tone="error" onDismiss={panelError ? () => setPanelError(null) : undefined}>
            <span className="line-clamp-2">{panelError ?? state.watchdog.lastError}</span>
          </Notice>
        )}

        {/* Métricas em tiles estilo Seller Dashboard (Visão geral) */}
        <div className="grid grid-cols-2 gap-2">
          <div className="fb-kpi-tile flex flex-col">
            <MessageSquareCheck className="h-5 w-5 text-fb-primary" />
            <div className="mt-1.5 text-[12px] font-medium text-fb-secondary-text">
              Enviadas hoje
            </div>
            <div className="mt-0.5 text-[22px] font-bold tracking-tight text-fb-primary tabular-nums">
              {state.watchdog.sentTodayCount}
            </div>
          </div>
          <button
            type="button"
            aria-label={`Abrir ${pendingReviews} revisões pendentes no painel lateral`}
            onClick={handleOpenSidePanel}
            className="fb-kpi-tile flex flex-col text-left hover:bg-fb-hover"
          >
            <div className="flex w-full items-center justify-between gap-1">
              <Inbox className="h-5 w-5 text-fb-primary" />
              {pendingReviews > 0 && <Badge tone="counter">{pendingReviews}</Badge>}
            </div>
            <span className="mt-1.5 text-[12px] font-medium text-fb-secondary-text">Pendentes</span>
            <div
              className={`mt-0.5 text-[22px] font-bold tracking-[-0.02em] tabular-nums ${
                pendingReviews > 0 ? 'text-fb-red-text' : 'text-fb-primary'
              }`}
            >
              {pendingReviews}
            </div>
          </button>
        </div>

        {/* Ações */}
        <div className="flex items-center gap-2 pt-0.5">
          <button
            type="button"
            onClick={handleOpenSidePanel}
            className="fb-btn-primary h-9 flex-1 px-4 text-[13px]"
          >
            <PanelRight className="h-4 w-4" />
            Painel lateral
          </button>
          <button
            type="button"
            onClick={() => chrome.runtime.openOptionsPage()}
            className="fb-btn-secondary h-9 px-4 text-[13px]"
          >
            <Settings className="h-4 w-4" />
            Ajustes
          </button>
        </div>
      </div>
    </div>
  );
}
