import { BellRing, Eye, EyeOff } from 'lucide-react';
import { useState } from 'react';
import { getDiscordWebhookOriginPattern } from '../../../background/messageSecurity';
import {
  isValidDiscordWebhookUrl,
  normalizeDiscordUserId,
} from '../../../core/notifications/discordWebhook';
import type {
  AutomationRules,
  DiscordWebhookConfig,
  ExtensionStorageState,
} from '../../../shared/types';
import { Field, Notice, SegmentedControl, Toggle } from '../../components/Primitives';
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
    <section className="space-y-6">
      <header className="space-y-1">
        <h2 className="text-base font-semibold tracking-tight text-zinc-100">Automação</h2>
        <p className="text-xs text-zinc-500">
          Modo de resposta, velocidade e proteções de segurança.
        </p>
      </header>

      {/* Mode & Confidence */}
      <div className="space-y-5 rounded-xl border border-white/[0.08] bg-[#121215] p-5">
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
            action={
              <span className="font-mono text-xs text-zinc-200 tabular-nums">
                {Math.round(r.confidenceThreshold * 100)}%
              </span>
            }
          >
            <div className="pt-2.5">
              <input
                type="range"
                min={0.5}
                max={0.95}
                step={0.01}
                value={r.confidenceThreshold}
                onChange={(e) => setRule('confidenceThreshold', Number(e.target.value))}
                className="minimal-range"
              />
            </div>
          </Field>
        </div>

        {/* Speed preset + timings */}
        <div className="space-y-4 border-t border-white/[0.06] pt-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h3 className="text-[13px] font-medium text-zinc-100">Temporização</h3>
              <p className="text-[11px] text-zinc-500">
                Controle agrupamento de mensagens e ritmo de envio.
              </p>
            </div>
            <div className="w-48">
              <SegmentedControl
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
          </div>

          <div className="grid gap-3 sm:grid-cols-3">
            <Field label="Debounce (s)">
              <input
                type="number"
                min={1}
                max={90}
                value={r.debounceSeconds}
                onChange={(e) => setRule('debounceSeconds', Math.max(1, Number(e.target.value)))}
                className="w-full px-3 py-2 text-xs tabular-nums"
              />
            </Field>

            <Field label="Cooldown global (s)">
              <input
                type="number"
                min={2}
                max={300}
                value={r.globalCooldownSeconds}
                onChange={(e) =>
                  setRule('globalCooldownSeconds', Math.max(2, Number(e.target.value)))
                }
                className="w-full px-3 py-2 text-xs tabular-nums"
              />
            </Field>

            <Field label="Máx. por conversa">
              <input
                type="number"
                min={1}
                max={15}
                value={r.maxAutoRepliesPerThread}
                onChange={(e) =>
                  setRule('maxAutoRepliesPerThread', Math.max(1, Number(e.target.value)))
                }
                className="w-full px-3 py-2 text-xs tabular-nums"
              />
            </Field>

            <Field label="Delay mín. (ms)">
              <input
                type="number"
                min={200}
                max={15000}
                step={100}
                value={r.minTypingDelayMs}
                onChange={(e) =>
                  setRule('minTypingDelayMs', Math.max(200, Number(e.target.value)))
                }
                className="w-full px-3 py-2 text-xs tabular-nums"
              />
            </Field>

            <Field label="Delay máx. (ms)">
              <input
                type="number"
                min={1000}
                max={20000}
                step={250}
                value={r.maxTypingDelayMs}
                onChange={(e) =>
                  setRule('maxTypingDelayMs', Math.max(r.minTypingDelayMs, Number(e.target.value)))
                }
                className="w-full px-3 py-2 text-xs tabular-nums"
              />
            </Field>

            <Field label="Pausa manual (h)">
              <input
                type="number"
                min={1}
                max={168}
                value={r.humanTakeoverHours}
                onChange={(e) =>
                  setRule('humanTakeoverHours', Math.max(1, Number(e.target.value)))
                }
                className="w-full px-3 py-2 text-xs tabular-nums"
              />
            </Field>
          </div>
        </div>
      </div>

      {/* Safeguards */}
      <div className="divide-y divide-white/[0.06] rounded-xl border border-white/[0.08] bg-[#121215] px-5 py-4">
        <Toggle
          checked={r.pauseOnHumanTakeover}
          onChange={(v) => setRule('pauseOnHumanTakeover', v)}
          label="Pausar ao assumir manualmente"
          description="Detecta quando você responde na conversa e suspende a IA nela."
        />
        <Toggle
          checked={r.escalateOnMediaOnly}
          onChange={(v) => setRule('escalateOnMediaOnly', v)}
          label="Revisar mídia sem texto"
          description="Áudios, imagens ou figurinhas vão para a fila de revisão."
        />
        <Toggle
          checked={r.escalateOnExternalLinks}
          onChange={(v) => setRule('escalateOnExternalLinks', v)}
          label="Bloquear links suspeitos e golpes"
          description="Escala URLs externas, códigos de verificação e pedidos de WhatsApp (exceto se você liberar WhatsApp no Perfil)."
        />
        <Toggle
          checked={r.escalateOnTradeOffers}
          onChange={(v) => setRule('escalateOnTradeOffers', v)}
          label="Revisar propostas de troca"
          description="Encaminha qualquer oferta de troca para sua decisão."
        />
        <Toggle
          checked={r.autoScanUnreadThreads}
          onChange={(v) => setRule('autoScanUnreadThreads', v)}
          label="Abrir conversas não lidas"
          description="Alterna para threads não lidas no Inbox quando você estiver ocioso."
        />

        <div className="pt-3 space-y-3">
          <Toggle
            checked={r.activeHoursEnabled}
            onChange={(v) => setRule('activeHoursEnabled', v)}
            label="Horário de funcionamento"
            description="Restringe o funcionamento a uma janela diária."
          />
          {r.activeHoursEnabled && (
            <div className="flex items-center gap-3 pb-1">
              <Field label="Início">
                <input
                  type="time"
                  value={r.activeHoursStart}
                  onChange={(e) => setRule('activeHoursStart', e.target.value)}
                  className="px-3 py-1.5 text-xs tabular-nums"
                />
              </Field>
              <Field label="Fim">
                <input
                  type="time"
                  value={r.activeHoursEnd}
                  onChange={(e) => setRule('activeHoursEnd', e.target.value)}
                  className="px-3 py-1.5 text-xs tabular-nums"
                />
              </Field>
            </div>
          )}
        </div>
      </div>

      {/* Discord Webhook Notifications */}
      <div className="space-y-4 rounded-xl border border-white/[0.08] bg-[#121215] p-5">
        <div className="flex flex-wrap items-start justify-between gap-3 border-b border-white/[0.06] pb-3.5">
          <div>
            <h3 className="text-[13px] font-medium text-zinc-100">
              Notificações no Discord (Webhook)
            </h3>
            <p className="text-[11px] text-zinc-500">
              Envia um alerta em um canal do Discord com menção ao vendedor sempre que a IA
              encaminhar uma conversa para intervenção humana.
            </p>
          </div>
          <Toggle
            checked={dw.enabled}
            onChange={(v) => void handleToggleDiscordEnabled(v)}
            accent="emerald"
            ariaLabel="Ativar notificações no Discord"
          />
        </div>

        <div className="grid gap-4 sm:grid-cols-2">
          <Field
            label="URL do Webhook do Discord"
            className="sm:col-span-2"
            hint={
              dw.webhookUrl.trim() && !hasValidUrl
                ? 'URL inválida. Use o link copiado em Configurações do Canal → Integrações → Webhooks.'
                : 'No Discord: Editar Canal → Integrações → Webhooks → Novo Webhook → Copiar URL.'
            }
          >
            <div className="flex items-center gap-2">
              <input
                type={showWebhookUrl ? 'text' : 'password'}
                value={dw.webhookUrl}
                onChange={(e) => setDiscord('webhookUrl', e.target.value)}
                placeholder="https://discord.com/api/webhooks/..."
                className="w-full px-3 py-2 font-mono text-xs"
              />
              <button
                type="button"
                onClick={() => setShowWebhookUrl((v) => !v)}
                title={showWebhookUrl ? 'Ocultar URL' : 'Mostrar URL'}
                aria-label={showWebhookUrl ? 'Ocultar URL do Webhook' : 'Mostrar URL do Webhook'}
                className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-[10px] border border-white/[0.08] bg-[#0b0b0d] text-zinc-400 transition hover:border-white/[0.18] hover:text-zinc-100"
              >
                {showWebhookUrl ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
              </button>
            </div>
          </Field>

          <Field
            label="ID do usuário no Discord para mencionar"
            className="sm:col-span-2"
            action={
              cleanUserId ? (
                <span className="font-mono text-[10px] text-emerald-300">
                  Menciona &lt;@{cleanUserId}&gt;
                </span>
              ) : hasRawUserId ? (
                <span className="text-[10px] text-amber-300">ID deve ter 15–22 dígitos</span>
              ) : null
            }
            hint="No Discord: Configurações → Avançado → Modo Desenvolvedor, depois clique com o botão direito no seu perfil → Copiar ID do usuário. Deixe vazio para não mencionar."
          >
            <input
              type="text"
              value={dw.mentionUserId}
              onChange={(e) => setDiscord('mentionUserId', e.target.value)}
              placeholder="Ex: 123456789012345678"
              className="w-full px-3 py-2 font-mono text-xs tabular-nums"
            />
          </Field>
        </div>

        <div className="divide-y divide-white/[0.06] border-t border-white/[0.06] pt-3">
          <Toggle
            size="sm"
            checked={dw.notifyInDraftMode}
            onChange={(v) => setDiscord('notifyInDraftMode', v)}
            label="Notificar também no Modo Rascunho"
            description="Quando desativado, envia alerta no Discord apenas em escalonamentos reais (dúvida, oferta abaixo do mínimo, link suspeito, falha de envio, etc.)."
          />
          <Toggle
            size="sm"
            checked={dw.notifyOnCriticalErrors}
            onChange={(v) => setDiscord('notifyOnCriticalErrors', v)}
            label="Notificar erros críticos da IA"
            description="Avisa no canal se a sessão OAuth/API Key expirar ou falhar."
          />
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-white/[0.06] pt-3">
          <button
            type="button"
            disabled={testingWebhook || !hasValidUrl}
            onClick={() => void handleTestDiscord()}
            className="inline-flex items-center gap-1.5 rounded-lg border border-white/[0.12] bg-[#16161a] px-3 py-1.5 text-xs font-medium text-zinc-200 transition hover:border-white/[0.22] hover:text-white disabled:opacity-40"
          >
            <BellRing className="h-3.5 w-3.5" />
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
