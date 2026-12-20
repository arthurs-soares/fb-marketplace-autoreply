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
import { FacebookBrandMark, SegmentedControl, Toggle } from '../components/Primitives';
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
      <div className="flex min-h-screen items-center justify-center bg-fb-bg text-[13px] text-fb-secondary-text">
        Carregando...
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-fb-bg text-fb-primary">
      {/* Topbar fixa estilo Facebook Web (56px) */}
      <header className="sticky top-0 z-30 h-14 bg-fb-surface shadow-fb-topbar">
        <div className="mx-auto flex h-full max-w-6xl items-center justify-between gap-4 px-4 md:px-6">
          <div className="flex items-center gap-2.5 min-w-0">
            <FacebookBrandMark
              size="lg"
              statusTone={state.rules.enabled ? 'success' : 'neutral'}
              pulse={state.rules.enabled && state.watchdog.contentScriptAlive}
            />
            <div className="min-w-0">
              <h1 className="truncate text-[17px] font-bold leading-tight tracking-tight text-fb-primary">
                Marketplace AutoReply
              </h1>
              <p className="hidden text-[12px] text-fb-secondary-text sm:block">
                {state.rules.enabled
                  ? state.rules.mode === 'draft_only'
                    ? 'Ativo · Modo Rascunho'
                    : 'Ativo · Modo Automático'
                  : 'Automação pausada'}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2.5">
            <div className="flex items-center gap-2.5 rounded-full bg-fb-input px-3 py-1.5">
              <span className="text-[12.5px] font-semibold text-fb-primary">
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
                accent="blue"
                ariaLabel={state.rules.enabled ? 'Pausar automação' : 'Ativar automação'}
              />
            </div>

            <button
              type="button"
              onClick={() => void openSidePanel()}
              title="Abrir painel lateral"
              aria-label="Abrir painel lateral"
              className="fb-icon-circle h-9 w-9"
            >
              <PanelRight className="h-[18px] w-[18px]" />
            </button>
          </div>
        </div>
      </header>

      <div className="mx-auto flex max-w-6xl flex-col gap-6 px-4 py-6 md:flex-row md:gap-7 md:px-6">
        {/* Sidebar esquerda estilo Facebook Marketplace */}
        <aside className="flex w-full shrink-0 flex-col gap-4 md:sticky md:top-20 md:w-64 md:self-start">
          <nav
            aria-label="Seções de configuração"
            className="flex flex-row gap-1 overflow-x-auto pb-1 md:flex-col md:overflow-visible md:pb-0"
          >
            {NAV_ITEMS.map((item) => {
              const Icon = item.icon;
              const isActive = activeTab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  aria-current={isActive ? 'page' : undefined}
                  onClick={() => setActiveTab(item.id)}
                  className={`flex shrink-0 items-center gap-3 rounded-lg px-2.5 py-2 text-left text-[14px] transition ${
                    isActive
                      ? 'bg-fb-active font-semibold text-fb-blue-text'
                      : 'font-medium text-fb-primary hover:bg-fb-hover'
                  }`}
                >
                  <span
                    className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-full transition ${
                      isActive
                        ? 'bg-fb-blue text-white'
                        : 'bg-fb-secondary text-fb-primary'
                    }`}
                  >
                    <Icon className="h-[18px] w-[18px] stroke-[2]" />
                  </span>
                  <span className="truncate">{item.label}</span>
                  {item.id === 'products' && state.products.length > 0 && (
                    <span
                      className={`ml-auto rounded-full px-2 py-0.5 text-[11px] font-semibold tabular-nums ${
                        isActive
                          ? 'bg-fb-blue/15 text-fb-blue-text'
                          : 'bg-fb-secondary text-fb-secondary-text'
                      }`}
                    >
                      {state.products.length}
                    </span>
                  )}
                  {item.id === 'style' && state.styleLearning.samples.length > 0 && (
                    <span
                      className={`ml-auto rounded-full px-2 py-0.5 text-[11px] font-semibold tabular-nums ${
                        isActive
                          ? 'bg-fb-blue/15 text-fb-blue-text'
                          : 'bg-fb-secondary text-fb-secondary-text'
                      }`}
                    >
                      {state.styleLearning.samples.length}
                    </span>
                  )}
                </button>
              );
            })}
          </nav>

          {/* Card de Aparência e Atalho */}
          <div className="fb-card space-y-3 p-3.5">
            <div className="space-y-1.5">
              <span className="block text-[12px] font-semibold text-fb-secondary-text">
                Aparência
              </span>
              <SegmentedControl
                size="sm"
                value={state.uiTheme ?? 'light'}
                onChange={(uiTheme) =>
                  void mutate((draft) => {
                    draft.uiTheme = uiTheme;
                  })
                }
                options={[
                  { value: 'light', label: 'Claro' },
                  { value: 'dark', label: 'Escuro' },
                  { value: 'system', label: 'Auto' },
                ]}
              />
            </div>

            <button
              type="button"
              onClick={() => void openSidePanel()}
              className="fb-btn-secondary w-full px-3 py-2 text-[13px]"
            >
              <PanelRight className="h-4 w-4" />
              Abrir painel lateral
            </button>
          </div>
        </aside>

        {/* Área Principal */}
        <main className="min-w-0 flex-1 max-w-4xl pb-12">
          {activeTab === 'provider' && <ProviderSection state={state} mutate={mutate} />}
          {activeTab === 'chat' && (
            <section className="space-y-4">
              <header className="space-y-1">
                <h2 className="text-[20px] font-bold tracking-tight text-fb-primary">
                  Chat com a IA
                </h2>
                <p className="text-[13px] text-fb-secondary-text">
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
