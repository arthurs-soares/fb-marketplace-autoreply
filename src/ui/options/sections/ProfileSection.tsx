import { MapPin } from 'lucide-react';
import type { ExtensionStorageState, SellerProfile, ToneOfVoice } from '../../../shared/types';
import { Badge, Field, SectionHeader, Select, Toggle } from '../../components/Primitives';

interface ProfileSectionProps {
  state: ExtensionStorageState;
  mutate: (updater: (draft: ExtensionStorageState) => void) => Promise<ExtensionStorageState>;
  onOpenDeliveryGps?: () => void;
}

export function ProfileSection({ state, mutate, onOpenDeliveryGps }: ProfileSectionProps) {
  const p = state.sellerProfile;
  const gps = state.deliveryGps;

  const updateField = <K extends keyof SellerProfile>(key: K, value: SellerProfile[K]) => {
    void mutate((draft) => {
      draft.sellerProfile[key] = value;
    });
  };

  return (
    <section className="space-y-4">
      <SectionHeader
        title="Perfil do vendedor"
        description="Base para todas as respostas, incluindo anúncios ainda não cadastrados."
      />

      <div className="fb-card space-y-4 p-4">
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Seu nome">
            {(id) => (
              <input
                id={id}
                type="text"
                value={p.sellerName}
                onChange={(e) => updateField('sellerName', e.target.value)}
                placeholder="Ex: Arthur"
                className="w-full px-3 py-2 text-[13px]"
              />
            )}
          </Field>

          <Field
            label="Cidade, bairro e referência"
            hint="Nunca informe endereço completo."
          >
            {(id) => (
              <input
                id={id}
                type="text"
                value={p.cityAndNeighborhood}
                onChange={(e) => updateField('cityAndNeighborhood', e.target.value)}
                placeholder="Pinheiros, São Paulo - SP"
                className="w-full px-3 py-2 text-[13px]"
              />
            )}
          </Field>

          <Field label="Retirada" className="sm:col-span-2">
            {(id) => (
              <textarea
                id={id}
                rows={2}
                value={p.pickupRules}
                onChange={(e) => updateField('pickupRules', e.target.value)}
                className="w-full px-3 py-2 text-[13px] leading-relaxed"
              />
            )}
          </Field>

          <Field label="Entrega / envio" className="sm:col-span-2">
            {(id) => (
              <div className="space-y-2">
                <textarea
                  id={id}
                  rows={2}
                  value={p.deliveryRules}
                  onChange={(e) => updateField('deliveryRules', e.target.value)}
                  className="w-full px-3 py-2 text-[13px] leading-relaxed"
                />
                {onOpenDeliveryGps && (
                  <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-fb-divider-subtle bg-fb-surface-alt px-3 py-2 text-[12px]">
                    <div className="flex min-w-0 items-center gap-2 text-fb-secondary-text">
                      <MapPin className="h-4 w-4 shrink-0 text-fb-blue" />
                      <span className="truncate">
                        {gps.enabled
                          ? `GPS ativo · ${gps.tiers.length} faixa(s) e ${gps.placeRules.length} exceção(ões)`
                          : 'Quer configurar raio de entrega no mapa, divisão de corrida ou bairros bloqueados?'}
                      </span>
                      {gps.enabled && <Badge tone="green">Ativo</Badge>}
                    </div>
                    <button
                      type="button"
                      onClick={onOpenDeliveryGps}
                      className="shrink-0 font-semibold text-fb-blue-text hover:underline"
                    >
                      Abrir Entrega &amp; GPS
                    </button>
                  </div>
                )}
              </div>
            )}
          </Field>

          <Field label="Formas de pagamento">
            {(id) => (
              <input
                id={id}
                type="text"
                value={p.paymentMethods}
                onChange={(e) => updateField('paymentMethods', e.target.value)}
                placeholder="Pix ou dinheiro na retirada"
                className="w-full px-3 py-2 text-[13px]"
              />
            )}
          </Field>

          <Field label="Horários disponíveis">
            {(id) => (
              <input
                id={id}
                type="text"
                value={p.availabilityHours}
                onChange={(e) => updateField('availabilityHours', e.target.value)}
                placeholder="Seg a Sáb, 9h às 20h"
                className="w-full px-3 py-2 text-[13px]"
              />
            )}
          </Field>

          <Field label="Tom de voz">
            {(id) => (
              <Select<ToneOfVoice>
                id={id}
                value={p.toneOfVoice}
                onChange={(next) => updateField('toneOfVoice', next)}
                options={[
                  { value: 'friendly', label: 'Amigável e natural' },
                  { value: 'direct', label: 'Direto e curto' },
                  { value: 'professional', label: 'Profissional e cordial' },
                ]}
              />
            )}
          </Field>

          <div className="flex items-end pb-1">
            <div className="w-full rounded-xl border border-fb-divider-subtle bg-fb-surface-alt px-3.5 py-2">
              <Toggle
                size="sm"
                checked={p.allowEmojis}
                onChange={(v) => updateField('allowEmojis', v)}
                label="Permitir 1 emoji leve"
              />
            </div>
          </div>
        </div>

        <div className="space-y-4 border-t border-fb-divider-subtle pt-4">
          <Toggle
            checked={p.allowWhatsappInChat}
            onChange={(v) => updateField('allowWhatsappInChat', v)}
            label="Permitir passar WhatsApp / número no chat"
            description="Apenas em conversas privadas, nunca em anúncios."
          />

          {p.allowWhatsappInChat && (
            <Field label="Seu WhatsApp / telefone para enviar no chat">
              {(id) => (
                <input
                  id={id}
                  type="text"
                  value={p.whatsappNumber}
                  onChange={(e) => updateField('whatsappNumber', e.target.value)}
                  placeholder="Ex: (11) 99999-9999"
                  className="w-full px-3 py-2 text-[13px]"
                />
              )}
            </Field>
          )}
        </div>

        <div className="border-t border-fb-divider-subtle pt-4">
          <Field
            label="Regras gerais para a IA"
            hint="Ex: Não aceito trocas. Não reservo sem sinal."
          >
            {(id) => (
              <textarea
                id={id}
                rows={4}
                value={p.generalRules}
                onChange={(e) => updateField('generalRules', e.target.value)}
                className="w-full px-3 py-2 text-[13px] leading-relaxed"
              />
            )}
          </Field>
        </div>
      </div>
    </section>
  );
}
