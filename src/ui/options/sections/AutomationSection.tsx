import { BellRing, Eye, EyeOff } from 'lucide-react';
import { useState } from 'react';
import {
  getDiscordWebhookOriginPattern,
  isValidDiscordWebhookUrl,
  normalizeDiscordUserId,
} from '../../../core/notifications/discordWebhook';
import type {
  AutomationRules,
  DiscordWebhookConfig,
  ExtensionStorageState,
} from '../../../shared/types';
import {
  Badge,
  CardHeader,
  Field,
  Notice,
  SectionHeader,
  SegmentedControl,
  Toggle,
} from '../../components/Primitives';
import { sendRuntimeMessage } from '../../hooks/useExtensionState';

interface AutomationSectionProps {
  state: ExtensionStorageState;
  mutate: (updater: (draft: ExtensionStorageState) => void) => Promise<ExtensionStorageState>;
}

export function AutomationSection({ state, mutate }: AutomationSectionProps) {
  const r = state.rules;
  const dw = state.discordWebhook;

  const [showWebhookUrl, setShowWebhookUrl] = useState(false);
  const [testingWebhook, setTestingWebhook] = useState(false);
  const [webhookStatus, setWebhookStatus] = useState<{ type: 'ok' | 'err'; text: string } | null>(
    null
  );

  const setRule = <K extends keyof AutomationRules>(key: K, value: AutomationRules[K]) => {
    void mutate((draft) => {
      draft.rules[key] = value;
    });
  };

  const setDiscord = <K extends keyof DiscordWebhookConfig>(
    key: K,
    value: DiscordWebhookConfig[K]
  ) => {
    void mutate((draft) => {
      draft.discordWebhook[key] = value;
    });
  };

  const ensureDiscordHostPermission = async (webhookUrl: string): Promise<boolean> => {
    const origin = getDiscordWebhookOriginPattern(webhookUrl);
    if (!origin || !chrome.permissions?.request) return true;
    try {
      const already = await chrome.permissions.contains({ origins: [origin] });
      if (already) return true;
      return await chrome.permissions.request({ origins: [origin] });
    } catch {
      return true;
    }
  };

  const handleToggleDiscordEnabled = async (next: boolean) => {
    if (next && isValidDiscordWebhookUrl(dw.webhookUrl)) {
      const granted = await ensureDiscordHostPermission(dw.webhookUrl);
      if (!granted) {
        setWebhookStatus({
          type: 'err',
          text: 'Permissão de acesso ao Discord recusada. Autorize para ativar notificações via Webhook.',
        });
        return;
      }
    }
    setDiscord('enabled', next);
  };

  const handleTestDiscord = async () => {
    setTestingWebhook(true);
    setWebhookStatus(null);
    const granted = await ensureDiscordHostPermission(dw.webhookUrl);
    if (!granted) {
      setTestingWebhook(false);
      setWebhookStatus({
        type: 'err',
        text: 'Permissão opcional do navegador para acessar o Discord foi recusada.',
      });
      return;
    }
    const resp = await sendRuntimeMessage({
      type: 'TEST_DISCORD_WEBHOOK',
      payload: {
        webhookUrl: dw.webhookUrl,
        mentionUserId: dw.mentionUserId,
      },
    });
    setTestingWebhook(false);
    if (resp.ok) {
      setWebhookStatus({
        type: 'ok',
        text: 'Mensagem de teste enviada! Confira o canal configurado no Discord.',
      });
    } else {
      setWebhookStatus({ type: 'err', text: resp.error });
    }
  };

  const cleanUserId = normalizeDiscordUserId(dw.mentionUserId);
  const hasRawUserId = dw.mentionUserId.trim().length > 0;
  const hasValidUrl = isValidDiscordWebhookUrl(dw.webhookUrl);

  const isFastPreset =
    r.debounceSeconds <= 5 && r.globalCooldownSeconds <= 8 && r.maxTypingDelayMs <= 2000;

  return (
    <section className="space-y-5">
      <SectionHeader title="Automação" />

      {/* Modo & Confiança */}
      <div className="fb-card space-y-5 p-5">
        <div className="grid gap-5 sm:grid-cols-2">
          <Field
            label="Modo de operação"
            hint={
              r.mode === 'draft_only'
                ? 'Nada é enviado sozinho; tudo vai para Revisão.'
                : 'Responde automaticamente quando a confiança for alta.'
            }
          >
            <SegmentedControl
              ariaLabel="Modo de operação"
              value={r.mode}
              onChange={(mode) => setRule('mode', mode)}
              options={[
                { value: 'draft_only', label: 'Rascunho' },
                { value: 'auto_with_triage', label: 'Automático' },
              ]}
            />
          </Field>

          <Field
            label="Confiança mínima"
            hint="Abaixo desse valor, encaminha para revisão."
            disabled={r.mode === 'draft_only'}
            action={<Badge tone="blue" mono>{Math.round(r.confidenceThreshold * 100)}%</Badge>}
          >
            {(id) => (
              <div className="pt-2.5">
                <input
                  id={id}
                  type="range"
                  disabled={r.mode === 'draft_only'}
                  min={0.5}
                  max={0.95}
                  step={0.01}
                  value={r.confidenceThreshold}
                  onChange={(e) => setRule('confidenceThreshold', Number(e.target.value))}
                  className="minimal-range"
                />
              </div>
            )}
          </Field>
        </div>

        {/* Temporização */}
        <div className="space-y-4 border-t border-fb-divider-subtle pt-5">
          <CardHeader
            title="Temporização"
            actions={
              <div className="w-48">
                <SegmentedControl
                  ariaLabel="Ritmo de envio"
                  size="sm"
                  value={isFastPreset ? 'fast' : 'safe'}
                  onChange={(preset) => {
                    if (preset === 'fast') {
                      void mutate((draft) => {
                        draft.rules.debounceSeconds = 4;
                        draft.rules.minTypingDelayMs = 600;
                        draft.rules.maxTypingDelayMs = 1400;
                        draft.rules.globalCooldownSeconds = 5;
                      });
                    } else {
                      void mutate((draft) => {
                        draft.rules.debounceSeconds = 15;
                        draft.rules.minTypingDelayMs = 2500;
                        draft.rules.maxTypingDelayMs = 5500;
                        draft.rules.globalCooldownSeconds = 20;
                      });
                    }
                  }}
                  options={[
                    { value: 'fast', label: 'Fluida' },
                    { value: 'safe', label: 'Cautelosa' },
                  ]}
                />
              </div>
            }
          />

          <div className="grid gap-3.5 sm:grid-cols-3">
            <Field label="Debounce (s)">
              {(id) => (
                <input
                  id={id}
                  type="number"
                  min={1}
                  max={90}
                  value={r.debounceSeconds}
                  onChange={(e) => setRule('debounceSeconds', Math.max(1, Number(e.target.value)))}
                  className="w-full px-3 py-2 text-[13px] tabular-nums"
                />
              )}
            </Field>

            <Field label="Cooldown global (s)">
              {(id) => (
                <input
                  id={id}
                  type="number"
                  min={2}
                  max={300}
                  value={r.globalCooldownSeconds}
                  onChange={(e) =>
                    setRule('globalCooldownSeconds', Math.max(2, Number(e.target.value)))
                  }
                  className="w-full px-3 py-2 text-[13px] tabular-nums"
                />
              )}
            </Field>

            <Field label="Máx. por conversa">
              {(id) => (
                <input
                  id={id}
                  type="number"
                  min={1}
                  max={15}
                  value={r.maxAutoRepliesPerThread}
                  onChange={(e) =>
                    setRule('maxAutoRepliesPerThread', Math.max(1, Number(e.target.value)))
                  }
                  className="w-full px-3 py-2 text-[13px] tabular-nums"
                />
              )}
            </Field>

            <Field label="Delay mín. (ms)">
              {(id) => (
                <input
                  id={id}
                  type="number"
                  min={200}
                  max={15000}
                  step={100}
                  value={r.minTypingDelayMs}
                  onChange={(e) =>
                    setRule('minTypingDelayMs', Math.max(200, Number(e.target.value)))
                  }
                  className="w-full px-3 py-2 text-[13px] tabular-nums"
                />
              )}
            </Field>

            <Field label="Delay máx. (ms)">
              {(id) => (
                <input
                  id={id}
                  type="number"
                  min={1000}
                  max={20000}
                  step={250}
                  value={r.maxTypingDelayMs}
                  onChange={(e) =>
                    setRule('maxTypingDelayMs', Math.max(r.minTypingDelayMs, Number(e.target.value)))
                  }
                  className="w-full px-3 py-2 text-[13px] tabular-nums"
                />
              )}
            </Field>

            <Field label="Pausa manual (h)">
              {(id) => (
                <input
                  id={id}
                  type="number"
                  min={1}
                  max={168}
                  value={r.humanTakeoverHours}
                  onChange={(e) =>
                    setRule('humanTakeoverHours', Math.max(1, Number(e.target.value)))
                  }
                  className="w-full px-3 py-2 text-[13px] tabular-nums"
                />
              )}
            </Field>
          </div>
        </div>
      </div>

      {/* Proteções de segurança */}
      <div className="fb-card divide-y divide-fb-divider-subtle px-5 py-4">
        <Toggle
          checked={r.pauseOnHumanTakeover}
          onChange={(v) => setRule('pauseOnHumanTakeover', v)}
          label="Pausar ao assumir manualmente"
        />
        <Toggle
          checked={r.escalateOnMediaOnly}
          onChange={(v) => setRule('escalateOnMediaOnly', v)}
          label="Revisar mídia sem texto"
        />
        <Toggle
          checked={r.escalateOnExternalLinks}
          onChange={(v) => setRule('escalateOnExternalLinks', v)}
          label="Bloquear links suspeitos e golpes"
          description="URLs externas, códigos e pedidos de WhatsApp (exceto se liberado no Perfil)."
        />
        <Toggle
          checked={r.escalateOnTradeOffers}
          onChange={(v) => setRule('escalateOnTradeOffers', v)}
          label="Revisar propostas de troca"
        />
        <Toggle
          checked={r.autoScanUnreadThreads}
          onChange={(v) => setRule('autoScanUnreadThreads', v)}
          label="Abrir conversas não lidas"
          description="Somente quando você estiver ocioso."
        />

        <div className="pt-3 space-y-3">
          <Toggle
            checked={r.activeHoursEnabled}
            onChange={(v) => setRule('activeHoursEnabled', v)}
            label="Horário de funcionamento"
          />
          {r.activeHoursEnabled && (
            <div className="flex flex-wrap items-center gap-3 pb-1">
              <Field label="Início">
                {(id) => (
                  <input
                    id={id}
                    type="time"
                    value={r.activeHoursStart}
                    onChange={(e) => setRule('activeHoursStart', e.target.value)}
                    className="px-3 py-2 text-[13px] tabular-nums"
                  />
                )}
              </Field>
              <Field label="Fim">
                {(id) => (
                  <input
                    id={id}
                    type="time"
                    value={r.activeHoursEnd}
                    onChange={(e) => setRule('activeHoursEnd', e.target.value)}
                    className="px-3 py-2 text-[13px] tabular-nums"
                  />
                )}
              </Field>
            </div>
          )}
        </div>
      </div>

      {/* Notificações no Discord (Webhook) */}
      <div className="fb-card space-y-4 p-5">
        <CardHeader
          bordered
          title="Notificações no Discord (Webhook)"
          description="Alerta ao escalar uma conversa para revisão humana."
          actions={
            <Toggle
              checked={dw.enabled}
              onChange={(v) => void handleToggleDiscordEnabled(v)}
              accent="blue"
              ariaLabel="Ativar notificações no Discord"
            />
          }
        />

        <div className="grid gap-4 sm:grid-cols-2">
          <Field
            label="URL do Webhook do Discord"
            className="sm:col-span-2"
            hint={
              dw.webhookUrl.trim() && !hasValidUrl
                ? 'URL inválida. Use o link copiado em Configurações do Canal → Integrações → Webhooks.'
                : 'Editar Canal → Integrações → Webhooks → Copiar URL.'
            }
          >
            {(id) => (
              <div className="flex items-center gap-2">
                <input
                  id={id}
                  type={showWebhookUrl ? 'text' : 'password'}
                  value={dw.webhookUrl}
                  onChange={(e) => setDiscord('webhookUrl', e.target.value)}
                  placeholder="https://discord.com/api/webhooks/..."
                  className="w-full px-3 py-2 font-mono text-[13px]"
                />
                <button
                  type="button"
                  onClick={() => setShowWebhookUrl((v) => !v)}
                  title={showWebhookUrl ? 'Ocultar URL' : 'Mostrar URL'}
                  aria-label={showWebhookUrl ? 'Ocultar URL do Webhook' : 'Mostrar URL do Webhook'}
                  className="fb-icon-circle h-9 w-9 shrink-0"
                >
                  {showWebhookUrl ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                </button>
              </div>
            )}
          </Field>

          <Field
            label="ID do usuário no Discord para mencionar"
            className="sm:col-span-2"
            action={
              cleanUserId ? (
                <Badge tone="green" mono>
                  Menciona &lt;@{cleanUserId}&gt;
                </Badge>
              ) : hasRawUserId ? (
                <Badge tone="amber">ID deve ter 15–22 dígitos</Badge>
              ) : null
            }
            hint="No Discord: Configurações → Avançado → Modo Desenvolvedor, depois clique com o botão direito no seu perfil → Copiar ID do usuário. Deixe vazio para não mencionar."
          >
            {(id) => (
              <input
                id={id}
                type="text"
                value={dw.mentionUserId}
                onChange={(e) => setDiscord('mentionUserId', e.target.value)}
                placeholder="Ex: 123456789012345678"
                className="w-full px-3 py-2 font-mono text-[13px] tabular-nums"
              />
            )}
          </Field>
        </div>

        <div className="divide-y divide-fb-divider-subtle border-t border-fb-divider-subtle pt-3">
          <Toggle
            size="sm"
            checked={dw.notifyInDraftMode}
            disabled={!dw.enabled}
            onChange={(v) => setDiscord('notifyInDraftMode', v)}
            label="Notificar também no Modo Rascunho"
            description="Desativado: alerta só em escalonamentos reais."
          />
          <Toggle
            size="sm"
            checked={dw.notifyOnCriticalErrors}
            disabled={!dw.enabled}
            onChange={(v) => setDiscord('notifyOnCriticalErrors', v)}
            label="Notificar erros críticos da IA"
          />
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-fb-divider-subtle pt-3">
          <button
            type="button"
            disabled={testingWebhook || !hasValidUrl}
            onClick={() => void handleTestDiscord()}
            className="fb-btn-secondary px-3.5 py-2 text-[13px]"
          >
            <BellRing className="h-4 w-4 text-fb-blue" />
            {testingWebhook ? 'Enviando teste...' : 'Testar Webhook'}
          </button>
        </div>

        {webhookStatus && (
          <Notice
            tone={webhookStatus.type === 'ok' ? 'success' : 'error'}
            onDismiss={() => setWebhookStatus(null)}
          >
            {webhookStatus.text}
          </Notice>
        )}
      </div>
    </section>
  );
}
