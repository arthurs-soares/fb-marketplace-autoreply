import { ArrowUpRight, PanelRight, Settings } from 'lucide-react';
import { useState } from 'react';
import { getActiveModelName, isProviderConfigured } from '../../core/ai/provider';
import { appendLog } from '../../shared/storage';
import { Notice, SegmentedControl, StatusDot, Toggle } from '../components/Primitives';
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
      <div className="flex h-60 w-[340px] items-center justify-center bg-[#0b0b0d] text-xs text-zinc-500">
        Carregando...
      </div>
    );
  }

  return (
    <div className="w-[340px] bg-[#0b0b0d] p-4 text-zinc-100 space-y-4">
      {/* Header */}
      <header className="flex items-center justify-between gap-3">
        <div className="flex items-center gap-2.5 min-w-0">
          <StatusDot
            tone={state.rules.enabled ? 'success' : 'neutral'}
            pulse={state.rules.enabled && state.watchdog.contentScriptAlive}
          />
          <div className="min-w-0">
            <h1 className="truncate text-[13px] font-semibold tracking-tight text-zinc-100">
              Marketplace AutoReply
            </h1>
            <p className="text-[11px] text-zinc-500">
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
          accent="emerald"
          ariaLabel={state.rules.enabled ? 'Pausar automação' : 'Ativar automação'}
        />
      </header>

      {/* Mode selector */}
      <SegmentedControl
        value={state.rules.mode}
        onChange={(v) => void setMode(v)}
        options={[
          { value: 'draft_only', label: 'Rascunho' },
          { value: 'auto_with_triage', label: 'Automático' },
        ]}
      />

      {/* Minimal status rows */}
      <div className="divide-y divide-white/[0.06] rounded-xl border border-white/[0.08] bg-[#121215]">
        <div className="flex items-center justify-between gap-3 px-3.5 py-2.5">
          <div className="flex items-center gap-2.5 min-w-0">
            <StatusDot tone={state.watchdog.contentScriptAlive ? 'success' : 'warning'} />
            <div className="min-w-0">
              <div className="truncate text-xs font-medium text-zinc-200">
                {state.watchdog.contentScriptAlive
                  ? 'Inbox conectado'
                  : 'Inbox desconectado'}
              </div>
              <div className="truncate text-[11px] text-zinc-500">
                {state.watchdog.contentScriptAlive
                  ? 'Monitorando em tempo real'
                  : 'Abra o Marketplace Inbox'}
              </div>
            </div>
          </div>

          <button
            type="button"
            onClick={() => sendRuntimeMessage({ type: 'OPEN_OR_FOCUS_MARKETPLACE' })}
            className="inline-flex shrink-0 items-center gap-0.5 text-[11px] font-medium text-zinc-400 transition hover:text-zinc-100"
          >
            Abrir
            <ArrowUpRight className="h-3 w-3" />
          </button>
        </div>

        <div className="flex items-center justify-between gap-3 px-3.5 py-2.5">
          <div className="flex items-center gap-2.5 min-w-0">
            <StatusDot tone={aiReady ? 'success' : 'danger'} />
            <div className="min-w-0">
              <div className="truncate text-xs font-medium text-zinc-200">{providerLabel}</div>
              <div className="truncate font-mono text-[11px] text-zinc-500">
                {aiReady ? activeModel : 'Não conectado'}
              </div>
            </div>
          </div>

          {!aiReady && (
            <button
              type="button"
              onClick={() => chrome.runtime.openOptionsPage()}
              className="shrink-0 text-[11px] font-medium text-zinc-200 underline underline-offset-2 transition hover:text-white"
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

      {/* Metrics */}
      <div className="grid grid-cols-2 divide-x divide-white/[0.06] rounded-xl border border-white/[0.08] bg-[#121215]">
        <div className="px-3.5 py-3">
          <div className="text-[11px] text-zinc-500">Enviadas hoje</div>
          <div className="mt-0.5 text-xl font-semibold tracking-tight text-zinc-100 tabular-nums">
            {state.watchdog.sentTodayCount}
          </div>
        </div>
        <button
          type="button"
          aria-label={`Abrir ${pendingReviews} revisões pendentes no painel lateral`}
          onClick={handleOpenSidePanel}
          className="px-3.5 py-3 text-left transition hover:bg-white/[0.03]"
        >
          <div className="text-[11px] text-zinc-500">Pendentes</div>
          <div
            className={`mt-0.5 text-xl font-semibold tracking-tight tabular-nums ${
              pendingReviews > 0 ? 'text-amber-300' : 'text-zinc-100'
            }`}
          >
            {pendingReviews}
          </div>
        </button>
      </div>

      {/* Actions */}
      <div className="flex items-center gap-2">
        <button
          type="button"
          onClick={handleOpenSidePanel}
          className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-lg bg-zinc-100 px-3 py-2 text-xs font-medium text-[#0b0b0d] transition hover:bg-white"
        >
          <PanelRight className="h-3.5 w-3.5" />
          Painel lateral
        </button>
        <button
          type="button"
          onClick={() => chrome.runtime.openOptionsPage()}
          className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-white/[0.08] bg-[#121215] px-3 py-2 text-xs font-medium text-zinc-300 transition hover:border-white/[0.16] hover:text-zinc-100"
        >
          <Settings className="h-3.5 w-3.5" />
          Ajustes
        </button>
      </div>
    </div>
  );
}
