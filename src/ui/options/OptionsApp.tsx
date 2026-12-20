import {
  MessageSquare,
  Package,
  PanelRight,
  ShieldCheck,
  Sparkles,
  User,
  Wand2,
  Wrench,
} from 'lucide-react';
import { useState } from 'react';
import { AICoachChat } from '../components/AICoachChat';
import { SegmentedControl, StatusDot, Toggle } from '../components/Primitives';
import { useExtensionState } from '../hooks/useExtensionState';
import { useSidePanelOpener } from '../utils/sidePanel';
import { AutomationSection } from './sections/AutomationSection';
import { DiagnosticsSection } from './sections/DiagnosticsSection';
import { ProductsSection } from './sections/ProductsSection';
import { ProfileSection } from './sections/ProfileSection';
import { ProviderSection } from './sections/ProviderSection';
import { StyleSection } from './sections/StyleSection';

type OptionsTab =
  | 'provider'
  | 'chat'
  | 'profile'
  | 'style'
  | 'products'
  | 'automation'
  | 'diagnostics';

const NAV_ITEMS: Array<{ id: OptionsTab; label: string; icon: typeof Sparkles }> = [
  { id: 'provider', label: 'IA & Modelos', icon: Sparkles },
  { id: 'chat', label: 'Chat IA', icon: MessageSquare },
  { id: 'profile', label: 'Perfil', icon: User },
  { id: 'style', label: 'Estilo & Voz', icon: Wand2 },
  { id: 'products', label: 'Produtos', icon: Package },
  { id: 'automation', label: 'Automação', icon: ShieldCheck },
  { id: 'diagnostics', label: 'Diagnóstico', icon: Wrench },
];

export function OptionsApp() {
  const { state, loading, mutate } = useExtensionState();
  const openSidePanel = useSidePanelOpener();
  const [activeTab, setActiveTab] = useState<OptionsTab>('provider');

  if (loading) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-[#0b0b0d] text-xs text-zinc-500">
        Carregando...
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-[#0b0b0d] text-zinc-100">
      <div className="mx-auto flex max-w-5xl flex-col gap-8 px-6 py-8 md:flex-row md:gap-10">
        {/* Minimal Sidebar */}
        <aside className="flex w-full shrink-0 flex-col gap-6 md:w-52">
          <div className="flex items-center gap-2.5 px-2">
            <StatusDot
              tone={state.rules.enabled ? 'success' : 'neutral'}
              pulse={state.rules.enabled && state.watchdog.contentScriptAlive}
            />
            <div>
              <h1 className="text-[13px] font-semibold tracking-tight text-zinc-100">
                AutoReply
              </h1>
              <p className="text-[11px] text-zinc-500">Marketplace AI</p>
            </div>
          </div>

          <nav aria-label="Seções de configuração" className="flex flex-row gap-1 overflow-x-auto md:flex-col">
            {NAV_ITEMS.map((item) => {
              const Icon = item.icon;
              const isActive = activeTab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  aria-current={isActive ? 'page' : undefined}
                  onClick={() => setActiveTab(item.id)}
                  className={`flex shrink-0 items-center gap-2.5 rounded-lg px-2.5 py-2 text-left text-xs font-medium transition ${
                    isActive
                      ? 'bg-white/[0.08] text-zinc-100'
                      : 'text-zinc-500 hover:bg-white/[0.03] hover:text-zinc-300'
                  }`}
                >
                  <Icon className="h-3.5 w-3.5 stroke-[1.75]" />
                  <span>{item.label}</span>
                  {item.id === 'products' && state.products.length > 0 && (
                    <span className="ml-auto text-[11px] text-zinc-500 tabular-nums">
                      {state.products.length}
                    </span>
                  )}
                  {item.id === 'style' && state.styleLearning.samples.length > 0 && (
                    <span className="ml-auto text-[11px] text-zinc-500 tabular-nums">
                      {state.styleLearning.samples.length}
                    </span>
                  )}
                </button>
              );
            })}
          </nav>

          <div className="space-y-3 border-t border-white/[0.07] px-2 pt-4">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs text-zinc-400">
                {state.rules.enabled ? 'Ativo' : 'Pausado'}
              </span>
              <Toggle
                checked={state.rules.enabled}
                onChange={(next) =>
                  void mutate((draft) => {
                    draft.rules.enabled = next;
                  })
                }
                size="sm"
                ariaLabel={state.rules.enabled ? 'Pausar automação' : 'Ativar automação'}
              />
            </div>

            <div className="space-y-1.5">
              <span className="block text-[11px] text-zinc-500">Tema</span>
              <SegmentedControl
                size="sm"
                value={state.uiTheme ?? 'dark'}
                onChange={(uiTheme) =>
                  void mutate((draft) => {
                    draft.uiTheme = uiTheme;
                  })
                }
                options={[
                  { value: 'system', label: 'Auto' },
                  { value: 'dark', label: 'Escuro' },
                  { value: 'light', label: 'Claro' },
                ]}
              />
            </div>

            <button
              type="button"
              onClick={() => void openSidePanel()}
              className="inline-flex w-full items-center gap-2 rounded-lg px-0 py-1 text-xs text-zinc-400 transition hover:text-zinc-100"
            >
              <PanelRight className="h-3.5 w-3.5" />
              Abrir painel lateral
            </button>
          </div>
        </aside>

        {/* Main Content */}
        <main className="min-w-0 flex-1 pb-12">
          {activeTab === 'provider' && <ProviderSection state={state} mutate={mutate} />}
          {activeTab === 'chat' && (
            <section className="space-y-4">
              <header className="space-y-1">
                <h2 className="text-base font-semibold tracking-tight text-zinc-100">
                  Chat com a IA
                </h2>
                <p className="text-xs text-zinc-500">
                  Converse com a IA conectada para ajustar seu estilo de escrita, perfil, regras
                  de automação e FAQs de produtos.
                </p>
              </header>
              <AICoachChat
                state={state}
                variant="options"
                onOpenProviderSettings={() => setActiveTab('provider')}
              />
            </section>
          )}
          {activeTab === 'profile' && <ProfileSection state={state} mutate={mutate} />}
          {activeTab === 'style' && <StyleSection state={state} mutate={mutate} />}
          {activeTab === 'products' && <ProductsSection state={state} mutate={mutate} />}
          {activeTab === 'automation' && <AutomationSection state={state} mutate={mutate} />}
          {activeTab === 'diagnostics' && <DiagnosticsSection state={state} mutate={mutate} />}
        </main>
      </div>
    </div>
  );
}
