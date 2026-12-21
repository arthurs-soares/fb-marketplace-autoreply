import {
  Check,
  MapPin,
  MessageSquare,
  Package,
  PanelRight,
  RotateCcw,
  Save,
  ShieldCheck,
  Sparkles,
  Store,
  User,
  Wand2,
  Wrench,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { ExtensionStorageState } from '../../shared/types';
import { AICoachChat } from '../components/AICoachChat';
import {
  Badge,
  FacebookBrandMark,
  Notice,
  SectionHeader,
  SegmentedControl,
  Skeleton,
  StatusDot,
  Toggle,
} from '../components/Primitives';
import { sendRuntimeMessage, useExtensionState } from '../hooks/useExtensionState';
import { useSidePanelOpener } from '../utils/sidePanel';
import { AutomationSection } from './sections/AutomationSection';
import { DeliveryGpsSection } from './sections/DeliveryGpsSection';
import { DiagnosticsSection } from './sections/DiagnosticsSection';
import { ProductsSection } from './sections/ProductsSection';
import { ProfileSection } from './sections/ProfileSection';
import { ProviderSection } from './sections/ProviderSection';
import { StyleSection } from './sections/StyleSection';

type OptionsTab =
  | 'provider'
  | 'chat'
  | 'profile'
  | 'delivery'
  | 'style'
  | 'products'
  | 'automation'
  | 'diagnostics';

const NAV_ITEMS: Array<{ id: OptionsTab; label: string; icon: typeof Sparkles }> = [
  { id: 'provider', label: 'IA & Modelos', icon: Sparkles },
  { id: 'chat', label: 'Chat IA', icon: MessageSquare },
  { id: 'profile', label: 'Perfil', icon: User },
  { id: 'delivery', label: 'Entrega & GPS', icon: MapPin },
  { id: 'style', label: 'Estilo & Voz', icon: Wand2 },
  { id: 'products', label: 'Produtos', icon: Package },
  { id: 'automation', label: 'Automação', icon: ShieldCheck },
  { id: 'diagnostics', label: 'Diagnóstico', icon: Wrench },
];

type EditableSlice =
  | 'provider'
  | 'sellerProfile'
  | 'deliveryGps'
  | 'styleLearning'
  | 'products'
  | 'rules'
  | 'discordWebhook'
  | 'selectorOverrides';

interface DraftOverrides {
  provider?: Omit<ExtensionStorageState['provider'], 'cachedModels'>;
  sellerProfile?: ExtensionStorageState['sellerProfile'];
  deliveryGps?: ExtensionStorageState['deliveryGps'];
  styleLearning?: Omit<ExtensionStorageState['styleLearning'], 'scanStatus'>;
  products?: ExtensionStorageState['products'];
  rules?: Omit<ExtensionStorageState['rules'], 'enabled'>;
  discordWebhook?: ExtensionStorageState['discordWebhook'];
  selectorOverrides?: ExtensionStorageState['selectorOverrides'];
}

const EDITABLE_SLICES: EditableSlice[] = [
  'provider',
  'sellerProfile',
  'deliveryGps',
  'styleLearning',
  'products',
  'rules',
  'discordWebhook',
  'selectorOverrides',
];

const TAB_DIRTY_SLICES: Record<OptionsTab, EditableSlice[]> = {
  provider: ['provider'],
  chat: [],
  profile: ['sellerProfile'],
  delivery: ['deliveryGps'],
  style: ['styleLearning'],
  products: ['products'],
  automation: ['rules', 'discordWebhook'],
  diagnostics: ['selectorOverrides'],
};

function extractEditableSlice(
  state: ExtensionStorageState,
  slice: EditableSlice
): unknown {
  if (slice === 'provider') {
    const { cachedModels: _ignored, ...rest } = state.provider;
    return rest;
  }
  if (slice === 'styleLearning') {
    const { scanStatus: _ignored, ...rest } = state.styleLearning;
    return rest;
  }
  if (slice === 'rules') {
    const { enabled: _ignored, ...rest } = state.rules;
    return rest;
  }
  return state[slice];
}

function applyDraftOverrides(
  target: ExtensionStorageState,
  overrides: DraftOverrides
): void {
  if (overrides.provider) {
    target.provider = { ...overrides.provider, cachedModels: target.provider.cachedModels };
  }
  if (overrides.sellerProfile) {
    target.sellerProfile = overrides.sellerProfile;
  }
  if (overrides.deliveryGps) {
    target.deliveryGps = overrides.deliveryGps;
  }
  if (overrides.styleLearning) {
    target.styleLearning = {
      ...overrides.styleLearning,
      scanStatus: target.styleLearning.scanStatus,
    };
  }
  if (overrides.products) {
    target.products = overrides.products;
  }
  if (overrides.rules) {
    target.rules = { ...overrides.rules, enabled: target.rules.enabled };
  }
  if (overrides.discordWebhook) {
    target.discordWebhook = overrides.discordWebhook;
  }
  if (overrides.selectorOverrides) {
    target.selectorOverrides = overrides.selectorOverrides;
  }
}

function mergeDraftState(
  persisted: ExtensionStorageState,
  overrides: DraftOverrides
): ExtensionStorageState {
  const merged: ExtensionStorageState = { ...persisted };
  applyDraftOverrides(merged, overrides);
  return merged;
}

function cloneEditableWorkingState(
  persisted: ExtensionStorageState,
  overrides: DraftOverrides
): ExtensionStorageState {
  const base = mergeDraftState(persisted, overrides);
  return {
    ...base,
    provider: structuredClone(base.provider),
    sellerProfile: structuredClone(base.sellerProfile),
    deliveryGps: structuredClone(base.deliveryGps),
    styleLearning: structuredClone(base.styleLearning),
    products: structuredClone(base.products),
    rules: structuredClone(base.rules),
    discordWebhook: structuredClone(base.discordWebhook),
    selectorOverrides: structuredClone(base.selectorOverrides),
  };
}

export function OptionsApp() {
  const { state, loading, mutate } = useExtensionState();
  const openSidePanel = useSidePanelOpener();
  const [activeTab, setActiveTab] = useState<OptionsTab>('provider');
  const [chatPrefill, setChatPrefill] = useState<string | undefined>(undefined);

  const openCoachWithPrefill = useCallback((prefillText: string) => {
    setChatPrefill(prefillText);
    setActiveTab('chat');
  }, []);

  const persistedRef = useRef(state);
  persistedRef.current = state;

  const overridesRef = useRef<DraftOverrides>({});
  const [overridesVersion, setOverridesVersion] = useState(0);
  const [discardKey, setDiscardKey] = useState(0);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [justSaved, setJustSaved] = useState(false);
  const savedTimerRef = useRef<number | null>(null);

  const dirtySlices = useMemo(() => {
    const set = new Set<EditableSlice>();
    for (const slice of EDITABLE_SLICES) {
      if (overridesRef.current[slice] !== undefined) {
        set.add(slice);
      }
    }
    return set;
  }, [state, overridesVersion]);

  const isDirty = dirtySlices.size > 0;
  const displayState = useMemo(
    () => mergeDraftState(state, overridesRef.current),
    [state, overridesVersion]
  );

  const stageMutate = useCallback(
    async (
      updater: (draft: ExtensionStorageState) => ExtensionStorageState | void
    ): Promise<ExtensionStorageState> => {
      const persisted = persistedRef.current;
      const working = cloneEditableWorkingState(persisted, overridesRef.current);
      const res = updater(working);
      const next = res ?? working;

      const nextOverrides: DraftOverrides = { ...overridesRef.current };
      for (const slice of EDITABLE_SLICES) {
        const candidate = extractEditableSlice(next, slice);
        const baseline = extractEditableSlice(persisted, slice);
        if (JSON.stringify(candidate) === JSON.stringify(baseline)) {
          delete nextOverrides[slice];
        } else {
          (nextOverrides as Record<string, unknown>)[slice] = candidate;
        }
      }

      overridesRef.current = nextOverrides;
      setJustSaved(false);
      setSaveError(null);
      setOverridesVersion((v) => v + 1);
      return mergeDraftState(persisted, nextOverrides);
    },
    []
  );

  const saveDraft = useCallback(async () => {
    const snapshot = structuredClone(overridesRef.current);
    const keys = Object.keys(snapshot) as EditableSlice[];
    if (keys.length === 0 || saving) return;

    setSaving(true);
    setSaveError(null);
    try {
      await mutate((draft) => {
        applyDraftOverrides(draft, snapshot);
      });

      // Limpa apenas slices cujo rascunho ainda coincide com o que foi gravado
      const remaining: DraftOverrides = { ...overridesRef.current };
      for (const key of keys) {
        if (
          remaining[key] !== undefined &&
          JSON.stringify(remaining[key]) === JSON.stringify(snapshot[key])
        ) {
          delete remaining[key];
        }
      }
      overridesRef.current = remaining;
      setOverridesVersion((v) => v + 1);
      setJustSaved(Object.keys(remaining).length === 0);
      if (savedTimerRef.current !== null) window.clearTimeout(savedTimerRef.current);
      savedTimerRef.current = window.setTimeout(() => setJustSaved(false), 2600);
    } catch (err) {
      setSaveError(err instanceof Error ? err.message : 'Erro ao salvar configurações.');
    } finally {
      setSaving(false);
    }
  }, [mutate, saving]);

  const discardDraft = useCallback(() => {
    overridesRef.current = {};
    setSaveError(null);
    setJustSaved(false);
    setOverridesVersion((v) => v + 1);
    setDiscardKey((v) => v + 1);
  }, []);

  useEffect(() => {
    return () => {
      if (savedTimerRef.current !== null) window.clearTimeout(savedTimerRef.current);
    };
  }, []);

  useEffect(() => {
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      if (!isDirty) return;
      e.preventDefault();
      e.returnValue = '';
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
        if (!isDirty || saving) return;
        e.preventDefault();
        void saveDraft();
      }
    };
    window.addEventListener('beforeunload', onBeforeUnload);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('beforeunload', onBeforeUnload);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [isDirty, saving, saveDraft]);

  if (loading) {
    return (
      <div
        role="status"
        aria-label="Carregando configurações"
        className="min-h-screen bg-fb-bg text-fb-primary"
      >
        <div className="h-14 bg-fb-surface shadow-fb-topbar">
          <div className="flex h-full items-center justify-between gap-4 px-4">
            <div className="flex items-center gap-2.5">
              <Skeleton className="h-10 w-10 rounded-lg" />
              <div className="space-y-1.5">
                <Skeleton className="h-4 w-44" />
                <Skeleton className="h-3 w-28" />
              </div>
            </div>
            <div className="flex items-center gap-2.5">
              <Skeleton className="h-8 w-24 rounded-full" />
              <Skeleton className="h-9 w-9 rounded-full" />
            </div>
          </div>
        </div>
        <div className="flex min-h-[calc(100vh-3.5rem)] flex-col gap-4 px-4 py-4 md:flex-row md:gap-0 md:p-0">
          <div className="w-full shrink-0 space-y-2 md:w-[300px] md:border-r md:border-fb-divider-subtle md:bg-fb-surface md:px-3 md:py-3 md:shadow-fb-sidebar lg:w-[340px] xl:w-[360px]">
            <Skeleton className="hidden h-7 w-40 md:block" />
            <Skeleton className="hidden h-9 w-full rounded-lg md:block" />
            {Array.from({ length: 7 }).map((_, idx) => (
              <Skeleton key={idx} className="h-[52px] w-full rounded-lg" />
            ))}
          </div>
          <div className="min-w-0 flex-1 pb-8 md:px-6 md:py-6 md:pb-10 lg:px-8">
            <div className="mx-auto w-full max-w-[1040px] space-y-4">
              <div className="space-y-2">
                <Skeleton className="h-6 w-40" />
                <Skeleton className="h-3.5 w-80 max-w-full" />
              </div>
              <div className="fb-card space-y-4 p-4">
                <Skeleton className="h-20 w-full rounded-xl" />
                <Skeleton className="h-10 w-full rounded-xl" />
                <Skeleton className="h-40 w-full rounded-xl" />
              </div>
            </div>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-fb-bg text-fb-primary">
      {/* Topbar fixa full-width estilo Facebook Web (56px) */}
      <header className="sticky top-0 z-30 h-14 bg-fb-surface shadow-fb-topbar">
        <div className="flex h-full items-center justify-between gap-4 px-4">
          <div className="flex items-center gap-2.5 min-w-0">
            <FacebookBrandMark
              size="lg"
              statusTone={state.rules.enabled ? 'success' : 'neutral'}
              pulse={state.rules.enabled && state.watchdog.contentScriptAlive}
            />
            <div className="min-w-0">
              <h1 className="truncate text-[18px] font-bold leading-tight tracking-[-0.015em] text-fb-primary">
                Marketplace AutoReply
              </h1>
              <p className="hidden text-[13px] leading-tight text-fb-secondary-text sm:block">
                {state.rules.enabled
                  ? state.rules.mode === 'draft_only'
                    ? 'Ativo · Modo Rascunho'
                    : 'Ativo · Modo Automático'
                  : 'Automação pausada'}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            {isDirty && (
              <button
                type="button"
                disabled={saving}
                onClick={discardDraft}
                title="Descartar alterações não salvas"
                className="fb-btn-secondary h-9 px-3 text-[13px] sm:px-3.5"
              >
                <RotateCcw className="h-3.5 w-3.5" />
                <span className="hidden sm:inline">Descartar</span>
              </button>
            )}

            <button
              type="button"
              disabled={!isDirty || saving}
              onClick={() => void saveDraft()}
              title={isDirty ? 'Salvar alterações (Ctrl+S)' : 'Nenhuma alteração pendente'}
              className={`${
                isDirty ? 'fb-btn-primary' : 'fb-btn-secondary'
              } h-9 px-3.5 text-[13px] sm:px-4`}
            >
              {saving ? (
                <span>Salvando...</span>
              ) : isDirty ? (
                <>
                  <StatusDot tone="warning" />
                  <Save className="h-3.5 w-3.5" />
                  <span>
                    Salvar<span className="hidden sm:inline"> alterações</span>
                  </span>
                </>
              ) : justSaved ? (
                <>
                  <Check className="h-3.5 w-3.5 text-fb-green" />
                  <span>Salvo</span>
                </>
              ) : (
                <>
                  <Save className="h-3.5 w-3.5" />
                  <span>Salvar</span>
                </>
              )}
            </button>

            <div className="mx-0.5 hidden h-5 w-px bg-fb-divider-subtle sm:block" aria-hidden="true" />

            <div className="flex h-9 items-center gap-2.5 rounded-full bg-fb-input-bar px-3">
              <span className="text-[12px] font-semibold text-fb-primary">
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
              className="fb-icon-circle h-10 w-10 md:hidden"
            >
              <PanelRight className="h-5 w-5" />
            </button>
          </div>
        </div>
      </header>

      <div className="flex min-h-[calc(100vh-3.5rem)] flex-col gap-4 px-4 py-4 md:flex-row md:gap-0 md:p-0">
        {/* Sidebar esquerda ancorada 1:1 com o Marketplace Seller Dashboard (360px no desktop) */}
        <aside className="contents md:sticky md:top-14 md:flex md:h-[calc(100vh-3.5rem)] md:w-[300px] md:shrink-0 md:flex-col md:border-r md:border-fb-divider-subtle md:bg-fb-surface md:shadow-fb-sidebar lg:w-[340px] xl:w-[360px]">
          <div className="hidden md:block md:px-4 md:pt-3.5 md:pb-2">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[24px] font-bold leading-[1.1667] tracking-[-0.015em] text-fb-primary">
                Painel
              </span>
              <button
                type="button"
                onClick={() => sendRuntimeMessage({ type: 'OPEN_OR_FOCUS_MARKETPLACE' })}
                title="Abrir Marketplace Inbox no Facebook"
                aria-label="Abrir Marketplace Inbox no Facebook"
                className="fb-icon-circle h-9 w-9 shrink-0"
              >
                <Store className="h-5 w-5" />
              </button>
            </div>
            <button
              type="button"
              onClick={() => void openSidePanel()}
              className="fb-btn-tint mt-3 h-9 w-full px-4 text-[14px]"
            >
              <PanelRight className="h-4 w-4" />
              Abrir painel lateral
            </button>
          </div>

          <div className="relative order-1 md:order-none md:flex-1 md:overflow-y-auto md:px-2 md:py-1">
            <nav
              aria-label="Seções de configuração"
              className="flex flex-row gap-1 overflow-x-auto pb-1 md:flex-col md:gap-0 md:overflow-visible md:pb-0"
            >
              {NAV_ITEMS.map((item) => {
                const Icon = item.icon;
                const isActive = activeTab === item.id;
                const count =
                  item.id === 'products'
                    ? displayState.products.length
                    : item.id === 'style'
                      ? displayState.styleLearning.samples.length
                      : 0;
                const tabDirty = TAB_DIRTY_SLICES[item.id].some((s) => dirtySlices.has(s));
                return (
                  <button
                    key={item.id}
                    type="button"
                    aria-current={isActive ? 'page' : undefined}
                    onClick={() => setActiveTab(item.id)}
                    className={`flex min-h-[52px] shrink-0 items-center gap-2.5 rounded-lg px-2 py-2 text-left text-[15px] leading-[1.3333] transition md:w-full md:gap-3 ${
                      isActive
                        ? 'bg-fb-nav-active font-semibold text-fb-primary'
                        : 'font-medium text-fb-primary hover:bg-fb-hover'
                    }`}
                  >
                    <span
                      className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-full transition ${
                        isActive ? 'bg-fb-blue text-white' : 'bg-fb-secondary text-fb-primary'
                      }`}
                    >
                      <Icon className="h-5 w-5 stroke-[2]" />
                    </span>
                    <span className="truncate">{item.label}</span>
                    {tabDirty && (
                      <span
                        title="Alterações não salvas"
                        aria-label="Alterações não salvas"
                        className="ml-auto h-2 w-2 shrink-0 rounded-full bg-fb-amber"
                      />
                    )}
                    {count > 0 && (
                      <Badge
                        tone={isActive ? 'blue' : 'neutral'}
                        className={tabDirty ? '' : 'ml-auto'}
                      >
                        {count}
                      </Badge>
                    )}
                  </button>
                );
              })}
            </nav>
            <div
              aria-hidden="true"
              className="pointer-events-none absolute inset-y-0 right-0 w-6 bg-gradient-to-l from-fb-bg to-transparent md:hidden"
            />
          </div>

          {/* Rodapé de Aparência (card abaixo do conteúdo no mobile, fixo no rodapé da sidebar no desktop) */}
          <div className="order-3 space-y-2.5 rounded-xl border border-fb-divider-subtle bg-fb-surface p-4 shadow-fb-card md:order-none md:mt-auto md:shrink-0 md:rounded-none md:border-0 md:border-t md:border-fb-divider-subtle md:bg-transparent md:px-4 md:py-3.5 md:shadow-none">
            <div className="space-y-1.5">
              <span className="block text-[13px] font-semibold text-fb-section-text">
                Aparência
              </span>
              <SegmentedControl
                ariaLabel="Aparência da interface"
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
              className="fb-btn-tint h-9 w-full px-4 text-[14px] md:hidden"
            >
              <PanelRight className="h-4 w-4" />
              Abrir painel lateral
            </button>
          </div>
        </aside>

        {/* Área Principal */}
        <main className="order-2 min-w-0 flex-1 pb-8 md:order-none md:px-6 md:py-6 md:pb-10 lg:px-8">
          <div
            className={`mx-auto w-full space-y-4 ${
              activeTab === 'products' ? 'max-w-[1200px]' : 'max-w-[1040px]'
            }`}
          >
            {saveError && (
              <Notice tone="error" onDismiss={() => setSaveError(null)}>
                {saveError}
              </Notice>
            )}
            <div key={discardKey}>
              {activeTab === 'provider' && (
                <ProviderSection
                  state={displayState}
                  mutate={stageMutate}
                  hasUnsavedChanges={dirtySlices.has('provider')}
                />
              )}
              {activeTab === 'chat' && (
                <section className="space-y-5">
                  <SectionHeader title="Chat com a IA" />
                  <AICoachChat
                    state={state}
                    variant="options"
                    prefillText={chatPrefill}
                    onConsumePrefill={() => setChatPrefill(undefined)}
                    onOpenProviderSettings={() => setActiveTab('provider')}
                  />
                </section>
              )}
              {activeTab === 'profile' && (
                <ProfileSection
                  state={displayState}
                  mutate={stageMutate}
                  onOpenDeliveryGps={() => setActiveTab('delivery')}
                />
              )}
              {activeTab === 'delivery' && (
                <DeliveryGpsSection
                  state={displayState}
                  mutate={stageMutate}
                  onOpenCoachChat={openCoachWithPrefill}
                />
              )}
              {activeTab === 'style' && (
                <StyleSection
                  state={displayState}
                  mutate={stageMutate}
                  commitMutate={mutate}
                  hasUnsavedChanges={dirtySlices.has('styleLearning') || dirtySlices.has('provider')}
                />
              )}
              {activeTab === 'products' && (
                <ProductsSection
                  state={displayState}
                  mutate={stageMutate}
                  commitMutate={mutate}
                  hasUnsavedChanges={dirtySlices.has('products')}
                />
              )}
              {activeTab === 'automation' && (
                <AutomationSection state={displayState} mutate={stageMutate} />
              )}
              {activeTab === 'diagnostics' && (
                <DiagnosticsSection state={displayState} mutate={stageMutate} />
              )}
            </div>
          </div>
        </main>
      </div>
    </div>
  );
}
