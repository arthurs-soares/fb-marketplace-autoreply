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
    <div className="fb-card space-y-3 p-4">
      <div className="flex items-center justify-between gap-3">
        <div>
          <h3 className="text-[15px] font-bold text-fb-primary">Modelo de IA</h3>
          <p className="text-[12px] text-fb-secondary-text">
            Selecione na lista ou digite o ID diretamente.
          </p>
        </div>
        <button
          type="button"
          onClick={onRefresh}
          disabled={refreshing}
          className="fb-btn-secondary px-3 py-1.5 text-[12px]"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${refreshing ? 'animate-spin' : ''}`} />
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
        className="w-full px-3 py-2 font-mono text-[12.5px]"
      />

      <div className="flex flex-wrap items-center gap-2">
        <div className="relative flex-1 min-w-[180px]">
          <Search className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-fb-secondary-text" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Pesquisar modelo..."
            className="w-full !rounded-full py-2 pl-9 pr-3.5 text-[13px]"
          />
        </div>

        {provider === 'openrouter' && (
          <button
            type="button"
            onClick={() => setOnlyFree((v) => !v)}
            className={`rounded-full px-3 py-1.5 text-[12px] font-semibold transition ${
              onlyFree
                ? 'bg-fb-active text-fb-blue-text'
                : 'bg-fb-secondary text-fb-primary hover:bg-fb-secondary-hover'
            }`}
          >
            Grátis (:free)
          </button>
        )}
      </div>

      <div className="max-h-56 overflow-y-auto rounded-lg border border-fb-divider-subtle bg-fb-surface-alt divide-y divide-fb-divider-subtle">
        {filtered.length === 0 ? (
          <div className="px-4 py-6 text-center text-[13px] text-fb-secondary-text">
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
                className={`flex w-full items-center justify-between gap-3 px-3 py-2.5 text-left transition ${
                  active ? 'bg-fb-active' : 'hover:bg-fb-hover'
                }`}
              >
                <div className="flex items-center gap-2.5 min-w-0">
                  <span className="flex h-4 w-4 shrink-0 items-center justify-center text-fb-blue">
                    {active && <Check className="h-4 w-4 stroke-[2.5]" />}
                  </span>
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5">
                      <span
                        className={`truncate text-[13px] font-semibold ${
                          active ? 'text-fb-blue-text' : 'text-fb-primary'
                        }`}
                      >
                        {model.name}
                      </span>
                      {model.isFree && (
                        <span className="rounded-full bg-fb-green-soft px-2 py-0.5 text-[10px] font-semibold text-fb-green-text">
                          grátis
                        </span>
                      )}
                    </div>
                    <div className="truncate font-mono text-[11px] text-fb-secondary-text">
                      {model.id}
                    </div>
                  </div>
                </div>

                <div className="shrink-0 text-right font-mono text-[11px] text-fb-secondary-text tabular-nums">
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
