import type { ExtensionStorageState, SellerProfile, ToneOfVoice } from '../../../shared/types';
import { Field, Select, Toggle } from '../../components/Primitives';

interface ProfileSectionProps {
  state: ExtensionStorageState;
  mutate: (updater: (draft: ExtensionStorageState) => void) => Promise<ExtensionStorageState>;
}

export function ProfileSection({ state, mutate }: ProfileSectionProps) {
  const p = state.sellerProfile;

  const updateField = <K extends keyof SellerProfile>(key: K, value: SellerProfile[K]) => {
    void mutate((draft) => {
      draft.sellerProfile[key] = value;
    });
  };

  return (
    <section className="space-y-5">
      <header className="space-y-1">
        <h2 className="text-[20px] font-bold tracking-tight text-fb-primary">Perfil do vendedor</h2>
        <p className="text-[13px] text-fb-secondary-text">
          Base para todas as respostas, incluindo anúncios ainda não cadastrados.
        </p>
      </header>

      <div className="fb-card space-y-5 p-5">
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Seu nome">
            <input
              type="text"
              value={p.sellerName}
              onChange={(e) => updateField('sellerName', e.target.value)}
              placeholder="Ex: Arthur"
              className="w-full px-3 py-2 text-[13px]"
            />
          </Field>

          <Field
            label="Cidade, bairro e referência"
            hint="Nunca informe endereço completo."
          >
            <input
              type="text"
              value={p.cityAndNeighborhood}
              onChange={(e) => updateField('cityAndNeighborhood', e.target.value)}
              placeholder="Pinheiros, São Paulo - SP"
              className="w-full px-3 py-2 text-[13px]"
            />
          </Field>

          <Field label="Retirada" className="sm:col-span-2">
            <textarea
              rows={2}
              value={p.pickupRules}
              onChange={(e) => updateField('pickupRules', e.target.value)}
              className="w-full px-3 py-2 text-[13px] leading-relaxed"
            />
          </Field>

          <Field label="Entrega / envio" className="sm:col-span-2">
            <textarea
              rows={2}
              value={p.deliveryRules}
              onChange={(e) => updateField('deliveryRules', e.target.value)}
              className="w-full px-3 py-2 text-[13px] leading-relaxed"
            />
          </Field>

          <Field label="Formas de pagamento">
            <input
              type="text"
              value={p.paymentMethods}
              onChange={(e) => updateField('paymentMethods', e.target.value)}
              placeholder="Pix ou dinheiro na retirada"
              className="w-full px-3 py-2 text-[13px]"
            />
          </Field>

          <Field label="Horários disponíveis">
            <input
              type="text"
              value={p.availabilityHours}
              onChange={(e) => updateField('availabilityHours', e.target.value)}
              placeholder="Seg a Sáb, 9h às 20h"
              className="w-full px-3 py-2 text-[13px]"
            />
          </Field>

          <Field label="Tom de voz">
            <Select<ToneOfVoice>
              value={p.toneOfVoice}
              onChange={(next) => updateField('toneOfVoice', next)}
              options={[
                { value: 'friendly', label: 'Amigável e natural' },
                { value: 'direct', label: 'Direto e curto' },
                { value: 'professional', label: 'Profissional e cordial' },
              ]}
            />
          </Field>

          <div className="flex items-end pb-1">
            <Toggle
              checked={p.allowEmojis}
              onChange={(v) => updateField('allowEmojis', v)}
              label="Permitir 1 emoji leve"
            />
          </div>
        </div>

        <div className="border-t border-fb-divider-subtle pt-4 space-y-4">
          <Toggle
            checked={p.allowWhatsappInChat}
            onChange={(v) => updateField('allowWhatsappInChat', v)}
            label="Permitir passar WhatsApp / número no chat"
            description="Autoriza a IA a responder pedidos de WhatsApp e enviar seu número diretamente nas conversas privadas do chat (nunca em anúncios)."
          />

          {p.allowWhatsappInChat && (
            <Field
              label="Seu WhatsApp / telefone para enviar no chat"
              hint="A IA só informa este número quando o comprador pedir contato ou você orientar nas regras."
            >
              <input
                type="text"
                value={p.whatsappNumber}
                onChange={(e) => updateField('whatsappNumber', e.target.value)}
                placeholder="Ex: (11) 99999-9999"
                className="w-full px-3 py-2 text-[13px]"
              />
            </Field>
          )}
        </div>

        <div className="border-t border-fb-divider-subtle pt-4">
          <Field
            label="Regras gerais para a IA"
            hint="Ex: Não aceito trocas. Não reservo sem sinal."
          >
            <textarea
              rows={4}
              value={p.generalRules}
              onChange={(e) => updateField('generalRules', e.target.value)}
              className="w-full px-3 py-2 text-[13px] leading-relaxed"
            />
          </Field>
        </div>
      </div>
    </section>
  );
}
