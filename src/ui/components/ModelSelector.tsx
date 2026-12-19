import { Check, RefreshCw, Search } from 'lucide-react';
import { useMemo, useState } from 'react';
import type { ModelInfo, ProviderId } from '../../shared/types';

interface ModelSelectorProps {
  provider: ProviderId;
  models: ModelInfo[];
  selectedModel: string;
  onSelect: (modelId: string) => void;
  onRefresh: () => void;
  refreshing: boolean;
}

export function ModelSelector({
  provider,
  models,
  selectedModel,
  onSelect,
  onRefresh,
  refreshing,
}: ModelSelectorProps) {
  const [search, setSearch] = useState('');
  const [onlyFree, setOnlyFree] = useState(false);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return models.filter((m) => {
      if (provider === 'openrouter' && onlyFree && !m.isFree) return false;
      if (!q) return true;
      return m.id.toLowerCase().includes(q) || m.name.toLowerCase().includes(q);
    });
  }, [models, provider, onlyFree, search]);

  return (
    <div className="space-y-3 rounded-xl border border-white/[0.08] bg-[#121215] p-4">
      <div className="flex items-center justify-between gap-3">
        <div>
          <h3 className="text-[13px] font-medium text-zinc-100">Modelo</h3>
          <p className="text-[11px] text-zinc-500">
            Selecione na lista ou digite o ID diretamente.
          </p>
        </div>
        <button
          type="button"
          onClick={onRefresh}
          disabled={refreshing}
          className="inline-flex items-center gap-1.5 rounded-lg border border-white/[0.08] bg-[#18181c] px-2.5 py-1.5 text-[11px] font-medium text-zinc-300 transition hover:border-white/[0.16] hover:text-zinc-100 disabled:opacity-40"
        >
          <RefreshCw className={`h-3 w-3 ${refreshing ? 'animate-spin' : ''}`} />
          {refreshing ? 'Atualizando' : 'Atualizar'}
        </button>
      </div>

      <input
        type="text"
        value={selectedModel}
        onChange={(e) => onSelect(e.target.value)}
        placeholder={
          provider === 'openrouter' ? 'google/gemini-2.5-flash' : 'gemini-2.5-flash'
        }
        className="w-full px-3 py-2 font-mono text-xs text-zinc-100"
      />

      <div className="flex flex-wrap items-center gap-2">
        <div className="relative flex-1 min-w-[180px]">
          <Search className="pointer-events-none absolute left-3 top-2.5 h-3.5 w-3.5 text-zinc-500" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Buscar modelo..."
            className="w-full py-1.5 pl-8 pr-3 text-xs"
          />
        </div>

        {provider === 'openrouter' && (
          <button
            type="button"
            onClick={() => setOnlyFree((v) => !v)}
            className={`rounded-lg border px-2.5 py-1.5 text-[11px] font-medium transition ${
              onlyFree
                ? 'border-white/25 bg-white/[0.1] text-zinc-100'
                : 'border-white/[0.08] text-zinc-500 hover:border-white/[0.16] hover:text-zinc-300'
            }`}
          >
            Grátis (:free)
          </button>
        )}
      </div>

      <div className="max-h-56 overflow-y-auto rounded-lg border border-white/[0.06] bg-[#0b0b0d] divide-y divide-white/[0.05]">
        {filtered.length === 0 ? (
          <div className="px-4 py-6 text-center text-xs text-zinc-500">
            {models.length === 0
              ? 'Conecte e clique em "Atualizar" para listar os modelos.'
              : 'Nenhum modelo encontrado para o filtro.'}
          </div>
        ) : (
          filtered.slice(0, 120).map((model) => {
            const active = model.id === selectedModel;
            return (
              <button
                key={model.id}
                type="button"
                onClick={() => onSelect(model.id)}
                className={`flex w-full items-center justify-between gap-3 px-3 py-2 text-left transition ${
                  active ? 'bg-white/[0.07]' : 'hover:bg-white/[0.03]'
                }`}
              >
                <div className="flex items-center gap-2.5 min-w-0">
                  <span className="flex h-3.5 w-3.5 shrink-0 items-center justify-center text-zinc-100">
                    {active && <Check className="h-3.5 w-3.5" />}
                  </span>
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5">
                      <span
                        className={`truncate text-xs font-medium ${
                          active ? 'text-zinc-100' : 'text-zinc-300'
                        }`}
                      >
                        {model.name}
                      </span>
                      {model.isFree && (
                        <span className="rounded bg-white/[0.08] px-1.5 py-0.5 text-[10px] text-zinc-300">
                          grátis
                        </span>
                      )}
                    </div>
                    <div className="truncate font-mono text-[10px] text-zinc-500">
                      {model.id}
                    </div>
                  </div>
                </div>

                <div className="shrink-0 text-right font-mono text-[10px] text-zinc-500 tabular-nums">
                  {model.contextLength ? <div>{Math.round(model.contextLength / 1000)}k</div> : null}
                  {model.promptPricePerMillion !== undefined && !model.isFree && (
                    <div>${model.promptPricePerMillion.toFixed(2)}/1M</div>
                  )}
                </div>
              </button>
            );
          })
        )}
      </div>
    </div>
  );
}
