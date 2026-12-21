import {
  AlertTriangle,
  Crosshair,
  MapPin,
  MessageSquare,
  Navigation,
  Plus,
  Search,
  ShieldAlert,
  Trash2,
} from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import {
  describePolicyShort,
  estimateRideFareBrl,
  formatBrl,
  normalizeDeliveryTiers,
} from '../../../core/geo/deliveryZoneEngine';
import {
  GEO_OPTIONAL_HOST_ORIGINS,
  hasGeoHostPermission,
  requestGeoHostPermission,
} from '../../../core/geo/geoService';
import { DELIVERY_GPS_PRESETS } from '../../../shared/defaults';
import type {
  GeocodeOriginResponseData,
  TestDeliveryGpsResponseData,
} from '../../../shared/messages';
import type {
  DeliveryGpsConfig,
  DeliveryPlaceRule,
  DeliveryPolicyType,
  DeliveryZoneTier,
  DistanceCalculationMode,
  ExtensionStorageState,
  RideQuoteBehavior,
} from '../../../shared/types';
import { DeliveryMap } from '../../components/DeliveryMap';
import {
  Badge,
  CardHeader,
  Collapsible,
  Field,
  FilterChip,
  Notice,
  SectionHeader,
  Select,
  Toggle,
} from '../../components/Primitives';
import { sendRuntimeMessage } from '../../hooks/useExtensionState';

interface DeliveryGpsSectionProps {
  state: ExtensionStorageState;
  mutate: (updater: (draft: ExtensionStorageState) => void) => Promise<ExtensionStorageState>;
  onOpenCoachChat: (prefillText: string) => void;
}

const POLICY_OPTIONS: Array<{ value: DeliveryPolicyType; label: string }> = [
  { value: 'free', label: 'Entrega grátis' },
  { value: 'fixed_fee', label: 'Taxa fixa (R$)' },
  { value: 'per_km', label: 'Valor por km' },
  { value: 'split_ride', label: 'Divide corrida (%)' },
  { value: 'seller_subsidy_cap', label: 'Vendedor cobre até R$' },
  { value: 'buyer_pays_delivery', label: 'Frete 100% comprador' },
  { value: 'pickup_only', label: 'Somente retirada' },
  { value: 'no_delivery', label: 'Não entrega' },
  { value: 'custom', label: 'Regra personalizada' },
];

const QUOTE_OPTIONS: Array<{ value: RideQuoteBehavior; label: string }> = [
  { value: 'explain_rule', label: 'Só explicar a regra (sem chutar R$)' },
  { value: 'show_estimate', label: 'Mostrar estimativa aproximada' },
  { value: 'escalate_to_quote', label: 'Enviar p/ revisão para cotar' },
];

const ACTION_OPTIONS: Array<{ value: 'reply' | 'escalate'; label: string }> = [
  { value: 'reply', label: 'Responder automaticamente' },
  { value: 'escalate', label: 'Encaminhar p/ revisão' },
];

const TIER_DOT_CLASS: Record<DeliveryPolicyType, string> = {
  free: 'bg-fb-green',
  fixed_fee: 'bg-fb-blue',
  per_km: 'bg-fb-blue',
  split_ride: 'bg-fb-amber',
  seller_subsidy_cap: 'bg-fb-amber',
  buyer_pays_delivery: 'bg-fb-muted',
  pickup_only: 'bg-fb-red',
  no_delivery: 'bg-fb-red',
  custom: 'bg-purple-600',
};

function detectTierIssues(tiers: DeliveryZoneTier[]): string[] {
  const issues: string[] = [];
  const ordered = normalizeDeliveryTiers(tiers);
  for (let i = 0; i < ordered.length - 1; i++) {
    const curr = ordered[i];
    const next = ordered[i + 1];
    if (curr.maxKm === null) {
      issues.push(
        `A faixa "${curr.label}" não tem limite máximo, mas existe outra faixa após ela ("${next.label}").`
      );
      continue;
    }
    if (curr.maxKm < next.minKm - 0.01) {
      issues.push(
        `Há uma lacuna sem regra entre ${curr.maxKm} km e ${next.minKm} km.`
      );
    } else if (curr.maxKm > next.minKm + 0.01) {
      issues.push(
        `Há sobreposição entre "${curr.label}" (até ${curr.maxKm} km) e "${next.label}" (a partir de ${next.minKm} km).`
      );
    }
  }
  return issues;
}

function autoAlignTiers(tiers: DeliveryZoneTier[]): DeliveryZoneTier[] {
  const ordered = normalizeDeliveryTiers(tiers);
  let cursor = 0;
  return ordered.map((tier, idx) => {
    const nextMin = Number(cursor.toFixed(1));
    const isLast = idx === ordered.length - 1;
    const prevSpan = tier.maxKm !== null ? Math.max(1, tier.maxKm - tier.minKm) : 5;
    const nextMax =
      isLast && tier.maxKm === null
        ? null
        : Number((tier.maxKm !== null && tier.maxKm > nextMin ? tier.maxKm : nextMin + prevSpan).toFixed(1));
    if (nextMax !== null) cursor = nextMax;
    return {
      ...tier,
      minKm: nextMin,
      maxKm: nextMax,
    };
  });
}

function needsQuoteBehavior(policy: DeliveryPolicyType): boolean {
  return (
    policy === 'split_ride' ||
    policy === 'seller_subsidy_cap' ||
    policy === 'buyer_pays_delivery'
  );
}

export function DeliveryGpsSection({
  state,
  mutate,
  onOpenCoachChat,
}: DeliveryGpsSectionProps) {
  const gps = state.deliveryGps;

  const [hasPermission, setHasPermission] = useState<boolean>(true);
  const [originQuery, setOriginQuery] = useState(
    gps.origin.queryText || gps.origin.cep || gps.origin.publicLabel || state.sellerProfile.cityAndNeighborhood
  );
  const [locating, setLocating] = useState(false);
  const [originFeedback, setOriginFeedback] = useState<{
    type: 'ok' | 'err' | 'warn';
    text: string;
  } | null>(null);

  const [simQuery, setSimQuery] = useState('');
  const [simRunning, setSimRunning] = useState(false);
  const [simError, setSimError] = useState<string | null>(null);
  const [simResult, setSimResult] = useState<TestDeliveryGpsResponseData | null>(null);
  const [showSimPrompt, setShowSimPrompt] = useState(false);

  const [placeFilter, setPlaceFilter] = useState<'all' | 'blocked' | 'custom_policy'>('all');
  const [newPlaceName, setNewPlaceName] = useState('');
  const [newPlaceAliases, setNewPlaceAliases] = useState('');
  const [newPlaceKind, setNewPlaceKind] = useState<'blocked' | 'custom_policy'>('blocked');
  const [newPlacePolicy, setNewPlacePolicy] = useState<DeliveryPolicyType>('no_delivery');
  const [newPlaceFee, setNewPlaceFee] = useState('');
  const [newPlaceShare, setNewPlaceShare] = useState('50');
  const [newPlaceCap, setNewPlaceCap] = useState('');
  const [newPlaceNotes, setNewPlaceNotes] = useState('');

  const [advancedOpen, setAdvancedOpen] = useState(false);
  const [cacheNotice, setCacheNotice] = useState<string | null>(null);

  useEffect(() => {
    void hasGeoHostPermission().then(setHasPermission);
  }, []);

  const updateGps = (updater: (cfg: DeliveryGpsConfig) => void) => {
    void mutate((draft) => {
      updater(draft.deliveryGps);
    });
  };

  const ensurePermission = async (): Promise<boolean> => {
    const ok = await requestGeoHostPermission();
    setHasPermission(ok);
    if (!ok) {
      setOriginFeedback({
        type: 'err',
        text: 'Permissão opcional de mapa/GPS recusada. Autorize para consultar bairros, CEPs e rotas.',
      });
    }
    return ok;
  };

  const handleToggleEnabled = async (next: boolean) => {
    if (next) {
      const ok = await ensurePermission();
      if (!ok) return;
    }
    updateGps((cfg) => {
      cfg.enabled = next;
    });
  };

  const handleLocateOrigin = async () => {
    const q = originQuery.trim();
    if (!q) {
      setOriginFeedback({ type: 'warn', text: 'Digite seu CEP ou bairro + cidade.' });
      return;
    }
    const ok = await ensurePermission();
    if (!ok) return;

    setLocating(true);
    setOriginFeedback(null);
    const resp = await sendRuntimeMessage<GeocodeOriginResponseData>({
      type: 'GEOCODE_SELLER_ORIGIN',
      payload: { query: q },
    });
    setLocating(false);

    if (!resp.ok) {
      setOriginFeedback({ type: 'err', text: resp.error });
      return;
    }

    updateGps((cfg) => {
      cfg.origin = {
        ...resp.data.origin,
        publicLabel: cfg.origin.publicLabel.trim() || resp.data.origin.publicLabel,
      };
    });
    setOriginFeedback({
      type: 'ok',
      text: `Localizado: ${resp.data.origin.publicLabel}. Clique em "Salvar alterações" para gravar.`,
    });
  };

  const handleAddTier = () => {
    const ordered = normalizeDeliveryTiers(gps.tiers);
    const last = ordered[ordered.length - 1];
    const startKm = last ? (last.maxKm ?? last.minKm + 5) : 0;
    updateGps((cfg) => {
      cfg.tiers.push({
        id: crypto.randomUUID(),
        label: `Faixa a partir de ${startKm} km`,
        minKm: Number(startKm.toFixed(1)),
        maxKm: Number((startKm + 5).toFixed(1)),
        policyType: 'fixed_fee',
        fixedFeeBrl: 15,
        deliveryMethod: 'Uber Flash / motoboy',
        quoteBehavior: 'explain_rule',
        action: 'reply',
      });
    });
  };

  const handleUpdateTier = (tierId: string, patch: Partial<DeliveryZoneTier>) => {
    updateGps((cfg) => {
      const target = cfg.tiers.find((t) => t.id === tierId);
      if (!target) return;
      Object.assign(target, patch);
    });
  };

  const handleRemoveTier = (tierId: string) => {
    updateGps((cfg) => {
      cfg.tiers = cfg.tiers.filter((t) => t.id !== tierId);
    });
  };

  const handleAddPlaceRule = () => {
    const name = newPlaceName.trim();
    if (!name) return;
    const aliases = newPlaceAliases
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    const fee = newPlaceFee.trim() ? Number(newPlaceFee.replace(',', '.')) : undefined;
    const share = newPlaceShare.trim() ? Number(newPlaceShare) : undefined;
    const cap = newPlaceCap.trim() ? Number(newPlaceCap.replace(',', '.')) : undefined;

    const rule: DeliveryPlaceRule = {
      id: crypto.randomUUID(),
      kind: newPlaceKind,
      placeName: name,
      aliases,
      policyType: newPlaceKind === 'blocked' ? 'no_delivery' : newPlacePolicy,
      fixedFeeBrl: fee !== undefined && Number.isFinite(fee) ? fee : undefined,
      sellerSharePercent:
        share !== undefined && Number.isFinite(share) ? Math.max(0, Math.min(100, share)) : undefined,
      sellerSubsidyCapBrl: cap !== undefined && Number.isFinite(cap) ? cap : undefined,
      quoteBehavior: 'explain_rule',
      action: 'reply',
      notes: newPlaceNotes.trim() || undefined,
    };

    updateGps((cfg) => {
      cfg.placeRules.unshift(rule);
    });

    setNewPlaceName('');
    setNewPlaceAliases('');
    setNewPlaceFee('');
    setNewPlaceCap('');
    setNewPlaceNotes('');
  };

  const handleSimulate = async () => {
    const q = simQuery.trim();
    if (!q) return;
    const ok = await ensurePermission();
    if (!ok) return;

    setSimRunning(true);
    setSimError(null);
    setSimResult(null);
    setShowSimPrompt(false);

    const resp = await sendRuntimeMessage<TestDeliveryGpsResponseData>({
      type: 'TEST_DELIVERY_GPS',
      payload: { query: q, configOverride: gps },
    });
    setSimRunning(false);

    if (!resp.ok) {
      setSimError(resp.error);
      return;
    }
    setSimResult(resp.data);
  };

  const handleClearCache = async () => {
    await sendRuntimeMessage({ type: 'CLEAR_GEO_CACHE' });
    setCacheNotice('Cache local de endereços e rotas limpo.');
    window.setTimeout(() => setCacheNotice(null), 3500);
  };

  const tierIssues = useMemo(() => detectTierIssues(gps.tiers), [gps.tiers]);
  const orderedTiers = useMemo(() => normalizeDeliveryTiers(gps.tiers), [gps.tiers]);
  const visiblePlaceRules = useMemo(
    () =>
      gps.placeRules.filter((r) => (placeFilter === 'all' ? true : r.kind === placeFilter)),
    [gps.placeRules, placeFilter]
  );

  const sample10KmFare = estimateRideFareBrl(10, gps.rideEstimate);

  return (
    <section className="space-y-4">
      <SectionHeader
        title="Entrega & GPS"
        description="Configure seu raio de entrega, divisão de corrida e exceções por bairro/cidade. A IA consulta essas regras quando o comprador diz onde mora."
        actions={
          <button
            type="button"
            onClick={() =>
              onOpenCoachChat(
                'Quero configurar minha entrega e GPS: entrego grátis até 5 km, de 5 a 12 km pago 50% do Uber Flash, acima de 12 km só retirada e não entrego em '
              )
            }
            className="fb-btn-tint h-9 px-3.5 text-[13px]"
          >
            <MessageSquare className="h-4 w-4" />
            Configurar pelo Chat IA
          </button>
        }
      />

      {!hasPermission && (
        <Notice tone="warning">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span>
              Libere o acesso opcional aos serviços gratuitos de mapa e rota ({GEO_OPTIONAL_HOST_ORIGINS.length}{' '}
              domínios) para localizar bairros, CEPs e calcular distâncias.
            </span>
            <button
              type="button"
              onClick={() => void ensurePermission()}
              className="fb-btn-warning-tint h-8 px-3 text-[12px]"
            >
              Liberar acesso ao mapa/GPS
            </button>
          </div>
        </Notice>
      )}

      {/* Card 1: Ativação + Ponto Base + Mapa */}
      <div className="fb-card space-y-4 p-4">
        <Toggle
          checked={gps.enabled}
          onChange={(v) => void handleToggleEnabled(v)}
          label="Ativar sistema de Entrega & GPS"
          description="Detecta automaticamente bairro, cidade ou CEP nas conversas e informa a IA qual regra e distância se aplicam."
        />

        <div className="border-t border-fb-divider-subtle pt-4 space-y-4">
          <div className="grid gap-3 md:grid-cols-[minmax(0,1fr)_auto]">
            <Field
              label="Seu ponto base (CEP ou bairro + cidade)"
              hint="Usado apenas internamente para calcular a distância. Nunca é enviado ao comprador."
            >
              {(id) => (
                <div className="relative">
                  <Search className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-fb-secondary-text" />
                  <input
                    id={id}
                    type="text"
                    value={originQuery}
                    onChange={(e) => setOriginQuery(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault();
                        void handleLocateOrigin();
                      }
                    }}
                    placeholder="Ex: 05422-000 ou Pinheiros, São Paulo - SP"
                    className="w-full py-2 pr-3 pl-9 text-[13px]"
                  />
                </div>
              )}
            </Field>

            <div className="flex items-end md:pb-6">
              <button
                type="button"
                disabled={locating}
                onClick={() => void handleLocateOrigin()}
                className="fb-btn-primary h-[38px] w-full px-4 text-[13px] md:w-auto"
              >
                <Crosshair className="h-4 w-4" />
                {locating ? 'Localizando...' : 'Localizar no mapa'}
              </button>
            </div>
          </div>

          <Field
            label="Como informar sua localização ao comprador"
            hint="Ex.: apenas bairro e cidade. Nunca coloque rua ou número de casa/apartamento."
          >
            {(id) => (
              <input
                id={id}
                type="text"
                value={gps.origin.publicLabel}
                onChange={(e) =>
                  updateGps((cfg) => {
                    cfg.origin.publicLabel = e.target.value;
                  })
                }
                placeholder="Ex: Pinheiros, São Paulo - SP"
                className="w-full px-3 py-2 text-[13px]"
              />
            )}
          </Field>

          {originFeedback && (
            <Notice
              tone={
                originFeedback.type === 'ok'
                  ? 'success'
                  : originFeedback.type === 'warn'
                    ? 'warning'
                    : 'error'
              }
              onDismiss={() => setOriginFeedback(null)}
            >
              {originFeedback.text}
            </Notice>
          )}

          <DeliveryMap
            originCoords={gps.origin.coords}
            originLabel={gps.origin.publicLabel}
            tiers={orderedTiers}
            simulatedAssessment={simResult?.assessment ?? null}
            onOriginDragEnd={(coords) =>
              updateGps((cfg) => {
                cfg.origin.coords = coords;
                cfg.origin.geocodedAt = Date.now();
              })
            }
          />

          {orderedTiers.length > 0 && (
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 text-[12px] text-fb-secondary-text">
              {orderedTiers.map((t) => (
                <span key={t.id} className="inline-flex items-center gap-1.5 tabular-nums">
                  <span className={`h-2.5 w-2.5 rounded-full ${TIER_DOT_CLASS[t.policyType]}`} />
                  <span>
                    {t.minKm}–{t.maxKm === null ? '∞' : t.maxKm} km: {t.label}
                  </span>
                </span>
              ))}
              {gps.origin.coords && (
                <span className="ml-auto text-[11px] text-fb-muted">
                  Dica: arraste o pino azul para ajustar o ponto base.
                </span>
              )}
            </div>
          )}
        </div>
      </div>

      {/* Card 2: Faixas de distância */}
      <div className="fb-card space-y-4 p-4">
        <CardHeader
          title="Faixas de distância (raio)"
          description="Defina o que acontece em cada faixa de quilômetros a partir do seu ponto base."
          actions={
            <button
              type="button"
              onClick={handleAddTier}
              className="fb-btn-primary h-9 px-3.5 text-[13px]"
            >
              <Plus className="h-4 w-4" />
              Adicionar faixa
            </button>
          }
        />

        <div className="flex flex-wrap items-center gap-1.5">
          <span className="mr-1 text-[12px] font-medium text-fb-secondary-text">Presets:</span>
          {DELIVERY_GPS_PRESETS.map((preset) => (
            <button
              key={preset.id}
              type="button"
              title={preset.description}
              onClick={() =>
                updateGps((cfg) => {
                  cfg.tiers = structuredClone(preset.tiers);
                  cfg.enabled = true;
                })
              }
              className="fb-btn-secondary h-7 rounded-full px-3 text-[12px]"
            >
              {preset.label}
            </button>
          ))}
        </div>

        {tierIssues.length > 0 && (
          <Notice tone="warning">
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div className="space-y-0.5">
                {tierIssues.map((msg, i) => (
                  <p key={i}>{msg}</p>
                ))}
              </div>
              <button
                type="button"
                onClick={() =>
                  updateGps((cfg) => {
                    cfg.tiers = autoAlignTiers(cfg.tiers);
                  })
                }
                className="fb-btn-warning-tint h-7 shrink-0 px-2.5 text-[12px]"
              >
                Auto-ajustar faixas
              </button>
            </div>
          </Notice>
        )}

        <div className="space-y-3">
          {orderedTiers.map((tier) => {
            const sellerPct = tier.sellerSharePercent ?? 50;
            const buyerPct = 100 - sellerPct;
            return (
              <div
                key={tier.id}
                className="space-y-3 rounded-xl border border-fb-divider-subtle bg-fb-surface-alt p-3.5"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex min-w-0 flex-1 items-center gap-2">
                    <span
                      className={`h-3 w-3 shrink-0 rounded-full ${TIER_DOT_CLASS[tier.policyType]}`}
                    />
                    <input
                      type="text"
                      aria-label="Nome da faixa"
                      value={tier.label}
                      onChange={(e) => handleUpdateTier(tier.id, { label: e.target.value })}
                      className="min-w-0 flex-1 px-2.5 py-1.5 text-[13px] font-semibold"
                    />
                  </div>
                  <button
                    type="button"
                    aria-label={`Remover faixa ${tier.label}`}
                    onClick={() => handleRemoveTier(tier.id)}
                    className="fb-icon-circle-danger h-8 w-8 shrink-0"
                  >
                    <Trash2 className="h-4 w-4" />
                  </button>
                </div>

                <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                  <Field label="De (km)">
                    {(id) => (
                      <input
                        id={id}
                        type="number"
                        min={0}
                        step={0.5}
                        value={tier.minKm}
                        onChange={(e) =>
                          handleUpdateTier(tier.id, {
                            minKm: Math.max(0, Number(e.target.value) || 0),
                          })
                        }
                        className="w-full px-3 py-1.5 text-[13px] tabular-nums"
                      />
                    )}
                  </Field>

                  <Field
                    label="Até (km)"
                    action={
                      <label className="inline-flex items-center gap-1 text-[11px] font-medium text-fb-secondary-text">
                        <input
                          type="checkbox"
                          checked={tier.maxKm === null}
                          onChange={(e) =>
                            handleUpdateTier(tier.id, {
                              maxKm: e.target.checked
                                ? null
                                : Number((tier.minKm + 5).toFixed(1)),
                            })
                          }
                        />
                        Sem limite
                      </label>
                    }
                  >
                    {(id) => (
                      <input
                        id={id}
                        type="number"
                        min={tier.minKm + 0.1}
                        step={0.5}
                        disabled={tier.maxKm === null}
                        value={tier.maxKm ?? ''}
                        placeholder="∞"
                        onChange={(e) =>
                          handleUpdateTier(tier.id, {
                            maxKm: e.target.value
                              ? Math.max(tier.minKm + 0.1, Number(e.target.value))
                              : null,
                          })
                        }
                        className="w-full px-3 py-1.5 text-[13px] tabular-nums"
                      />
                    )}
                  </Field>

                  <Field label="Regra">
                    {(id) => (
                      <Select<DeliveryPolicyType>
                        id={id}
                        value={tier.policyType}
                        onChange={(policyType) => handleUpdateTier(tier.id, { policyType })}
                        options={POLICY_OPTIONS}
                      />
                    )}
                  </Field>

                  <Field label="Ação da IA">
                    {(id) => (
                      <Select<'reply' | 'escalate'>
                        id={id}
                        value={tier.action}
                        onChange={(action) => handleUpdateTier(tier.id, { action })}
                        options={ACTION_OPTIONS}
                      />
                    )}
                  </Field>
                </div>

                {/* Campos dinâmicos por tipo de regra */}
                <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                  {tier.policyType === 'fixed_fee' && (
                    <Field label="Taxa fixa (R$)">
                      {(id) => (
                        <input
                          id={id}
                          type="number"
                          min={0}
                          step={1}
                          value={tier.fixedFeeBrl ?? 0}
                          onChange={(e) =>
                            handleUpdateTier(tier.id, {
                              fixedFeeBrl: Math.max(0, Number(e.target.value) || 0),
                            })
                          }
                          className="w-full px-3 py-1.5 text-[13px] tabular-nums"
                        />
                      )}
                    </Field>
                  )}

                  {tier.policyType === 'per_km' && (
                    <>
                      <Field label="Taxa base (R$)">
                        {(id) => (
                          <input
                            id={id}
                            type="number"
                            min={0}
                            step={0.5}
                            value={tier.baseFeeBrl ?? 0}
                            onChange={(e) =>
                              handleUpdateTier(tier.id, {
                                baseFeeBrl: Math.max(0, Number(e.target.value) || 0),
                              })
                            }
                            className="w-full px-3 py-1.5 text-[13px] tabular-nums"
                          />
                        )}
                      </Field>
                      <Field label="Valor por km (R$/km)">
                        {(id) => (
                          <input
                            id={id}
                            type="number"
                            min={0}
                            step={0.1}
                            value={tier.perKmBrl ?? 2}
                            onChange={(e) =>
                              handleUpdateTier(tier.id, {
                                perKmBrl: Math.max(0, Number(e.target.value) || 0),
                              })
                            }
                            className="w-full px-3 py-1.5 text-[13px] tabular-nums"
                          />
                        )}
                      </Field>
                    </>
                  )}

                  {tier.policyType === 'split_ride' && (
                    <Field
                      label={`Parte que você cobre: ${sellerPct}%`}
                      hint={`Comprador paga ${buyerPct}% da corrida.`}
                    >
                      {(id) => (
                        <input
                          id={id}
                          type="range"
                          min={0}
                          max={100}
                          step={5}
                          value={sellerPct}
                          onChange={(e) =>
                            handleUpdateTier(tier.id, {
                              sellerSharePercent: Number(e.target.value),
                            })
                          }
                          className="minimal-range mt-2"
                        />
                      )}
                    </Field>
                  )}

                  {tier.policyType === 'seller_subsidy_cap' && (
                    <Field label="Teto coberto por você (R$)">
                      {(id) => (
                        <input
                          id={id}
                          type="number"
                          min={0}
                          step={1}
                          value={tier.sellerSubsidyCapBrl ?? 15}
                          onChange={(e) =>
                            handleUpdateTier(tier.id, {
                              sellerSubsidyCapBrl: Math.max(0, Number(e.target.value) || 0),
                            })
                          }
                          className="w-full px-3 py-1.5 text-[13px] tabular-nums"
                        />
                      )}
                    </Field>
                  )}

                  {tier.policyType !== 'pickup_only' && tier.policyType !== 'no_delivery' && (
                    <Field label="Método de entrega">
                      {(id) => (
                        <input
                          id={id}
                          type="text"
                          value={tier.deliveryMethod ?? ''}
                          onChange={(e) =>
                            handleUpdateTier(tier.id, { deliveryMethod: e.target.value })
                          }
                          placeholder="Ex: Uber Flash / motoboy"
                          className="w-full px-3 py-1.5 text-[13px]"
                        />
                      )}
                    </Field>
                  )}

                  {needsQuoteBehavior(tier.policyType) && (
                    <Field label="Quando perguntarem o valor">
                      {(id) => (
                        <Select<RideQuoteBehavior>
                          id={id}
                          value={tier.quoteBehavior}
                          onChange={(quoteBehavior) =>
                            handleUpdateTier(tier.id, { quoteBehavior })
                          }
                          options={QUOTE_OPTIONS}
                        />
                      )}
                    </Field>
                  )}
                </div>

                {tier.quoteBehavior === 'show_estimate' && !gps.rideEstimate.enabled && (
                  <p className="flex items-center gap-1.5 text-[12px] text-fb-amber-text">
                    <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                    Ative a fórmula de estimativa em &ldquo;Opções avançadas&rdquo; abaixo para
                    exibir valores aproximados.
                  </p>
                )}

                <Field label="Instrução complementar opcional para a IA">
                  {(id) => (
                    <input
                      id={id}
                      type="text"
                      value={tier.customInstruction ?? ''}
                      onChange={(e) =>
                        handleUpdateTier(tier.id, { customInstruction: e.target.value })
                      }
                      placeholder="Ex: só entrego à noite ou fim de semana"
                      className="w-full px-3 py-1.5 text-[13px]"
                    />
                  )}
                </Field>
              </div>
            );
          })}
        </div>
      </div>

      {/* Card 3: Exceções nominais por bairro, cidade ou ponto */}
      <div className="fb-card space-y-4 p-4">
        <CardHeader
          title="Exceções por bairro, cidade ou lugar"
          description="Regras nominais têm prioridade máxima sobre as faixas de km."
        />

        <div className="flex flex-wrap gap-1.5">
          <FilterChip active={placeFilter === 'all'} onClick={() => setPlaceFilter('all')}>
            Todos ({gps.placeRules.length})
          </FilterChip>
          <FilterChip active={placeFilter === 'blocked'} onClick={() => setPlaceFilter('blocked')}>
            Não entrega ({gps.placeRules.filter((r) => r.kind === 'blocked').length})
          </FilterChip>
          <FilterChip
            active={placeFilter === 'custom_policy'}
            onClick={() => setPlaceFilter('custom_policy')}
          >
            Regra especial ({gps.placeRules.filter((r) => r.kind === 'custom_policy').length})
          </FilterChip>
        </div>

        <div className="space-y-3 rounded-xl border border-fb-divider-subtle bg-fb-surface-alt p-3.5">
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <Field label="Lugar / bairro / cidade">
              {(id) => (
                <input
                  id={id}
                  type="text"
                  value={newPlaceName}
                  onChange={(e) => setNewPlaceName(e.target.value)}
                  placeholder="Ex: Osasco ou Shopping Eldorado"
                  className="w-full px-3 py-1.5 text-[13px]"
                />
              )}
            </Field>

            <Field label="Apelidos (opcional)">
              {(id) => (
                <input
                  id={id}
                  type="text"
                  value={newPlaceAliases}
                  onChange={(e) => setNewPlaceAliases(e.target.value)}
                  placeholder="Ex: ZL, Zona Leste"
                  className="w-full px-3 py-1.5 text-[13px]"
                />
              )}
            </Field>

            <Field label="Tipo">
              {(id) => (
                <Select<'blocked' | 'custom_policy'>
                  id={id}
                  value={newPlaceKind}
                  onChange={(kind) => {
                    setNewPlaceKind(kind);
                    if (kind === 'blocked') setNewPlacePolicy('no_delivery');
                    else if (newPlacePolicy === 'no_delivery') setNewPlacePolicy('free');
                  }}
                  options={[
                    { value: 'blocked', label: 'Não entrega neste local' },
                    { value: 'custom_policy', label: 'Regra especial' },
                  ]}
                />
              )}
            </Field>

            {newPlaceKind === 'custom_policy' && (
              <Field label="Política especial">
                {(id) => (
                  <Select<DeliveryPolicyType>
                    id={id}
                    value={newPlacePolicy}
                    onChange={setNewPlacePolicy}
                    options={POLICY_OPTIONS}
                  />
                )}
              </Field>
            )}
          </div>

          <div className="grid gap-3 sm:grid-cols-3">
            {newPlaceKind === 'custom_policy' && newPlacePolicy === 'fixed_fee' && (
              <Field label="Valor fixo (R$)">
                {(id) => (
                  <input
                    id={id}
                    type="number"
                    min={0}
                    value={newPlaceFee}
                    onChange={(e) => setNewPlaceFee(e.target.value)}
                    className="w-full px-3 py-1.5 text-[13px] tabular-nums"
                  />
                )}
              </Field>
            )}
            {newPlaceKind === 'custom_policy' && newPlacePolicy === 'split_ride' && (
              <Field label="Você paga (%)">
                {(id) => (
                  <input
                    id={id}
                    type="number"
                    min={0}
                    max={100}
                    value={newPlaceShare}
                    onChange={(e) => setNewPlaceShare(e.target.value)}
                    className="w-full px-3 py-1.5 text-[13px] tabular-nums"
                  />
                )}
              </Field>
            )}
            {newPlaceKind === 'custom_policy' && newPlacePolicy === 'seller_subsidy_cap' && (
              <Field label="Teto vendedor (R$)">
                {(id) => (
                  <input
                    id={id}
                    type="number"
                    min={0}
                    value={newPlaceCap}
                    onChange={(e) => setNewPlaceCap(e.target.value)}
                    className="w-full px-3 py-1.5 text-[13px] tabular-nums"
                  />
                )}
              </Field>
            )}
            <Field label="Observação educada (opcional)" className="sm:col-span-2">
              {(id) => (
                <input
                  id={id}
                  type="text"
                  value={newPlaceNotes}
                  onChange={(e) => setNewPlaceNotes(e.target.value)}
                  placeholder="Ex: só no ponto do estacionamento principal"
                  className="w-full px-3 py-1.5 text-[13px]"
                />
              )}
            </Field>
            <div className="flex items-end">
              <button
                type="button"
                disabled={!newPlaceName.trim()}
                onClick={handleAddPlaceRule}
                className="fb-btn-primary h-[38px] w-full px-4 text-[13px]"
              >
                <Plus className="h-4 w-4" />
                Adicionar exceção
              </button>
            </div>
          </div>
        </div>

        {visiblePlaceRules.length > 0 && (
          <div className="divide-y divide-fb-divider-subtle rounded-xl border border-fb-divider-subtle bg-fb-surface">
            {visiblePlaceRules.map((rule) => (
              <div
                key={rule.id}
                className="flex items-center justify-between gap-3 px-3.5 py-2.5 text-[13px]"
              >
                <div className="min-w-0 space-y-0.5">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-semibold text-fb-primary">{rule.placeName}</span>
                    <Badge tone={rule.kind === 'blocked' ? 'red' : 'blue'}>
                      {rule.kind === 'blocked' ? 'Não entrega' : 'Especial'}
                    </Badge>
                    {rule.aliases.length > 0 && (
                      <span className="text-[11px] text-fb-secondary-text">
                        ({rule.aliases.join(', ')})
                      </span>
                    )}
                  </div>
                  <p className="text-[12px] text-fb-secondary-text">
                    {describePolicyShort({
                      label: rule.placeName,
                      policyType: rule.policyType,
                      deliveryMethod: rule.deliveryMethod,
                      fixedFeeBrl: rule.fixedFeeBrl,
                      sellerSharePercent: rule.sellerSharePercent,
                      sellerSubsidyCapBrl: rule.sellerSubsidyCapBrl,
                      quoteBehavior: rule.quoteBehavior,
                      action: rule.action,
                      notes: rule.notes,
                    })}
                  </p>
                </div>

                <button
                  type="button"
                  aria-label={`Remover exceção ${rule.placeName}`}
                  onClick={() =>
                    updateGps((cfg) => {
                      cfg.placeRules = cfg.placeRules.filter((r) => r.id !== rule.id);
                    })
                  }
                  className="fb-icon-circle-danger h-8 w-8 shrink-0"
                >
                  <Trash2 className="h-4 w-4" />
                </button>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Card 4: Simulador GPS */}
      <div className="fb-card space-y-3 p-4">
        <CardHeader
          title="Simulador de GPS"
          description="Teste qualquer bairro, cidade ou CEP com as regras atuais (mesmo antes de salvar)."
        />

        <div className="grid gap-2 sm:grid-cols-[minmax(0,1fr)_auto]">
          <input
            type="text"
            aria-label="Bairro, cidade ou CEP para simular"
            value={simQuery}
            onChange={(e) => setSimQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                void handleSimulate();
              }
            }}
            placeholder="Ex: Tatuapé, Osasco ou 04538-132"
            className="w-full px-3 py-2 text-[13px]"
          />
          <button
            type="button"
            disabled={simRunning || !simQuery.trim()}
            onClick={() => void handleSimulate()}
            className="fb-btn-primary h-[38px] px-4 text-[13px]"
          >
            <Navigation className="h-4 w-4" />
            {simRunning ? 'Calculando...' : 'Simular'}
          </button>
        </div>

        {simError && <Notice tone="error">{simError}</Notice>}

        {simResult && (
          <div className="space-y-2.5 rounded-xl border border-fb-divider-subtle bg-fb-surface-alt p-3.5 text-[13px]">
            <div className="flex flex-wrap items-center gap-2">
              <MapPin className="h-4 w-4 text-fb-blue" />
              <span className="font-semibold text-fb-primary">
                {simResult.assessment.resolvedLabel ?? simResult.assessment.buyerQueryRaw}
              </span>
              <Badge tone={simResult.recommendedAction === 'escalate' ? 'amber' : 'green'}>
                {simResult.recommendedAction === 'escalate'
                  ? 'Encaminharia p/ revisão'
                  : 'Responderia automático'}
              </Badge>
              {simResult.guardCode && (
                <Badge tone="neutral" mono>
                  {simResult.guardCode}
                </Badge>
              )}
            </div>

            <p className="text-[12px] text-fb-secondary-text tabular-nums">
              {simResult.assessment.uiSummary}
            </p>

            {simResult.assessment.estimatedTotalRideBrl !== undefined && (
              <div className="flex flex-wrap gap-3 text-[12px] text-fb-primary tabular-nums">
                <span>
                  Corrida est.: <strong>{formatBrl(simResult.assessment.estimatedTotalRideBrl)}</strong>
                </span>
                {simResult.assessment.estimatedSellerCostBrl !== undefined && (
                  <span>
                    Você: <strong>{formatBrl(simResult.assessment.estimatedSellerCostBrl)}</strong>
                  </span>
                )}
                {simResult.assessment.estimatedBuyerCostBrl !== undefined && (
                  <span>
                    Comprador: <strong>{formatBrl(simResult.assessment.estimatedBuyerCostBrl)}</strong>
                  </span>
                )}
              </div>
            )}

            <button
              type="button"
              onClick={() => setShowSimPrompt((v) => !v)}
              className="text-[12px] font-semibold text-fb-blue-text hover:underline"
            >
              {showSimPrompt ? 'Ocultar bloco enviado à IA' : 'Ver bloco exato enviado à IA'}
            </button>

            {showSimPrompt && (
              <pre className="whitespace-pre-wrap rounded-lg border border-fb-divider-subtle bg-fb-surface p-3 font-mono text-[11px] leading-relaxed text-fb-primary">
                {simResult.promptBlock}
              </pre>
            )}
          </div>
        )}
      </div>

      {/* Card 5: Collapsible avançado + fórmula de estimativa */}
      <Collapsible
        title="Fórmula de estimativa e opções avançadas"
        description="Cálculo opcional de corrida (base + R$/km), roteamento e comportamento em locais ambíguos."
        open={advancedOpen}
        onToggle={() => setAdvancedOpen((v) => !v)}
      >
        <div className="space-y-4">
          <Toggle
            checked={gps.rideEstimate.enabled}
            onChange={(enabled) =>
              updateGps((cfg) => {
                cfg.rideEstimate.enabled = enabled;
              })
            }
            label="Ativar estimativa aproximada de corrida (base + R$/km)"
            description="Usada apenas nas faixas configuradas como 'Mostrar estimativa aproximada'."
          />

          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <Field label="Tarifa base (R$)">
              {(id) => (
                <input
                  id={id}
                  type="number"
                  min={0}
                  step={0.5}
                  disabled={!gps.rideEstimate.enabled}
                  value={gps.rideEstimate.baseFareBrl}
                  onChange={(e) =>
                    updateGps((cfg) => {
                      cfg.rideEstimate.baseFareBrl = Math.max(0, Number(e.target.value) || 0);
                    })
                  }
                  className="w-full px-3 py-1.5 text-[13px] tabular-nums"
                />
              )}
            </Field>
            <Field label="Por km (R$/km)">
              {(id) => (
                <input
                  id={id}
                  type="number"
                  min={0}
                  step={0.1}
                  disabled={!gps.rideEstimate.enabled}
                  value={gps.rideEstimate.perKmBrl}
                  onChange={(e) =>
                    updateGps((cfg) => {
                      cfg.rideEstimate.perKmBrl = Math.max(0, Number(e.target.value) || 0);
                    })
                  }
                  className="w-full px-3 py-1.5 text-[13px] tabular-nums"
                />
              )}
            </Field>
            <Field label="Valor mínimo (R$)">
              {(id) => (
                <input
                  id={id}
                  type="number"
                  min={0}
                  step={1}
                  disabled={!gps.rideEstimate.enabled}
                  value={gps.rideEstimate.minFareBrl}
                  onChange={(e) =>
                    updateGps((cfg) => {
                      cfg.rideEstimate.minFareBrl = Math.max(0, Number(e.target.value) || 0);
                    })
                  }
                  className="w-full px-3 py-1.5 text-[13px] tabular-nums"
                />
              )}
            </Field>
            <Field label="Nome do serviço">
              {(id) => (
                <input
                  id={id}
                  type="text"
                  disabled={!gps.rideEstimate.enabled}
                  value={gps.rideEstimate.serviceLabel}
                  onChange={(e) =>
                    updateGps((cfg) => {
                      cfg.rideEstimate.serviceLabel = e.target.value;
                    })
                  }
                  placeholder="Uber Flash / motoboy"
                  className="w-full px-3 py-1.5 text-[13px]"
                />
              )}
            </Field>
          </div>

          {gps.rideEstimate.enabled && (
            <p className="text-[12px] text-fb-secondary-text tabular-nums">
              Exemplo para 10 km: corrida estimada em ~<strong>{formatBrl(sample10KmFare)}</strong>{' '}
              (divisão 50%/50% = ~<strong>{formatBrl(Math.round(sample10KmFare / 2))}</strong> cada).
            </p>
          )}

          <div className="grid gap-3 border-t border-fb-divider-subtle pt-4 sm:grid-cols-2">
            <Field label="Modo de cálculo da distância">
              {(id) => (
                <Select<DistanceCalculationMode>
                  id={id}
                  value={gps.distanceMode}
                  onChange={(distanceMode) =>
                    updateGps((cfg) => {
                      cfg.distanceMode = distanceMode;
                    })
                  }
                  options={[
                    { value: 'driving_with_fallback', label: 'Rota real (OSRM) com fallback' },
                    { value: 'straight_line_adjusted', label: 'Linha reta × fator urbano' },
                  ]}
                />
              )}
            </Field>

            <Field label="Quando o local não for encontrado">
              {(id) => (
                <Select<'ask_cep_or_neighborhood' | 'escalate'>
                  id={id}
                  value={gps.onUnresolvedLocation}
                  onChange={(onUnresolvedLocation) =>
                    updateGps((cfg) => {
                      cfg.onUnresolvedLocation = onUnresolvedLocation;
                    })
                  }
                  options={[
                    { value: 'ask_cep_or_neighborhood', label: 'Pedir CEP ou bairro ao comprador' },
                    { value: 'escalate', label: 'Encaminhar para revisão humana' },
                  ]}
                />
              )}
            </Field>

            <Field label="Fator de desvio urbano (fallback)">
              {(id) => (
                <input
                  id={id}
                  type="number"
                  min={1}
                  max={2}
                  step={0.05}
                  value={gps.urbanDetourFactor}
                  onChange={(e) =>
                    updateGps((cfg) => {
                      cfg.urbanDetourFactor = Math.max(
                        1,
                        Math.min(2, Number(e.target.value) || 1.32)
                      );
                    })
                  }
                  className="w-full px-3 py-1.5 text-[13px] tabular-nums"
                />
              )}
            </Field>
          </div>

          <div className="space-y-2 border-t border-fb-divider-subtle pt-3">
            <Toggle
              size="sm"
              checked={gps.askLocationWhenMissing}
              onChange={(askLocationWhenMissing) =>
                updateGps((cfg) => {
                  cfg.askLocationWhenMissing = askLocationWhenMissing;
                })
              }
              label="Perguntar bairro/CEP se o comprador perguntar entrega sem dizer onde mora"
            />
            <Toggle
              size="sm"
              checked={gps.allowMentionDistanceInReply}
              onChange={(allowMentionDistanceInReply) =>
                updateGps((cfg) => {
                  cfg.allowMentionDistanceInReply = allowMentionDistanceInReply;
                })
              }
              label="Permitir que a IA mencione a distância aproximada em km na resposta"
            />
          </div>

          <Field label="Observações extras de entrega para a IA">
            {(id) => (
              <textarea
                id={id}
                rows={3}
                value={gps.extraNotes}
                onChange={(e) =>
                  updateGps((cfg) => {
                    cfg.extraNotes = e.target.value;
                  })
                }
                placeholder="Ex: não faço entrega com chuva forte; pagamento da entrega é direto ao motoboy."
                className="w-full px-3 py-2 text-[13px] leading-relaxed"
              />
            )}
          </Field>

          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-fb-divider-subtle pt-3">
            <div className="flex items-center gap-1.5 text-[12px] text-fb-secondary-text">
              <ShieldAlert className="h-4 w-4 text-fb-muted" />
              <span>Consultas de bairros/CEPs ficam salvas em cache local no navegador.</span>
            </div>
            <button
              type="button"
              onClick={() => void handleClearCache()}
              className="fb-btn-secondary h-8 px-3 text-[12px]"
            >
              Limpar cache de mapas
            </button>
          </div>

          {cacheNotice && <Notice tone="success">{cacheNotice}</Notice>}
        </div>
      </Collapsible>
    </section>
  );
}
