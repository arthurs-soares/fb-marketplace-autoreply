import {
  Check,
  MessageCircle,
  RotateCcw,
  Send,
  Sparkles,
  Trash2,
} from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { getActiveModelName, isProviderConfigured } from '../../core/ai/provider';
import type { CoachChatResponseData } from '../../shared/messages';
import type {
  CoachChatMessage,
  CoachDomain,
  ExtensionStorageState,
} from '../../shared/types';
import { sendRuntimeMessage } from '../hooks/useExtensionState';
import { Badge, type BadgeTone, Notice } from './Primitives';

interface AICoachChatProps {
  state: ExtensionStorageState;
  variant: 'sidepanel' | 'options';
  prefillText?: string;
  onConsumePrefill?: () => void;
  onOpenProviderSettings?: () => void;
}

const DOMAIN_BADGE: Record<CoachDomain, { label: string; tone: BadgeTone }> = {
  style: { label: 'Estilo', tone: 'purple' },
  profile: { label: 'Perfil', tone: 'blue' },
  rules: { label: 'Automação', tone: 'amber' },
  product: { label: 'Produto', tone: 'green' },
  delivery: { label: 'Entrega & GPS', tone: 'blue' },
};

const QUICK_PROMPTS = [
  'Entrego grátis até 5 km, de 5 a 12 km racho 50% do Uber Flash e não entrego fora da minha cidade',
  'Deixa as respostas mais curtas e informais, sem parecer robô',
  "Para de usar 'Prezado' e 'Fico à disposição', começa com 'opa'",
  'Sempre divide respostas com mais de 1 ideia em 2 mensagens curtas',
];

function formatTime(ts: number): string {
  return new Date(ts).toLocaleTimeString('pt-BR', {
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function AICoachChat({
  state,
  variant,
  prefillText,
  onConsumePrefill,
  onOpenProviderSettings,
}: AICoachChatProps) {
  const [input, setInput] = useState('');
  const [sending, setSending] = useState(false);
  const [pendingUserText, setPendingUserText] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [undoBusyId, setUndoBusyId] = useState<string | null>(null);
  const [confirmClear, setConfirmClear] = useState(false);

  const feedEndRef = useRef<HTMLDivElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);

  const aiReady = isProviderConfigured(state.provider);
  const activeModel = getActiveModelName(state.provider);
  const providerLabel =
    state.provider.activeProvider === 'openrouter' ? 'OpenRouter' : 'Gemini';
  const messages = state.coachChat.messages;

  useEffect(() => {
    if (prefillText && prefillText.trim()) {
      setInput(prefillText);
      onConsumePrefill?.();
      setTimeout(() => {
        textareaRef.current?.focus();
      }, 40);
    }
  }, [prefillText, onConsumePrefill]);

  useEffect(() => {
    feedEndRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
  }, [messages.length, pendingUserText, sending]);

  useEffect(() => {
    if (!confirmClear) return;
    const timer = setTimeout(() => setConfirmClear(false), 4000);
    return () => clearTimeout(timer);
  }, [confirmClear]);

  const handleSend = async (overrideText?: string) => {
    const text = (overrideText ?? input).trim();
    if (!text || sending || !aiReady) return;

    setError(null);
    setConfirmClear(false);
    if (overrideText === undefined) {
      setInput('');
    }
    setPendingUserText(text);
    setSending(true);

    const resp = await sendRuntimeMessage<CoachChatResponseData>({
      type: 'SEND_COACH_CHAT_MESSAGE',
      payload: { text },
    });

    setSending(false);
    setPendingUserText(null);

    if (!resp.ok) {
      setError(resp.error);
      if (overrideText === undefined) {
        setInput(text);
      }
    }
  };

  const handleUndo = async (msg: CoachChatMessage) => {
    if (!msg.undoSnapshot || msg.undone || undoBusyId) return;
    setUndoBusyId(msg.id);
    setError(null);
    const resp = await sendRuntimeMessage({
      type: 'UNDO_COACH_CHANGES',
      payload: { messageId: msg.id },
    });
    setUndoBusyId(null);
    if (!resp.ok) {
      setError(resp.error);
    }
  };

  const handleClearChat = async () => {
    if (!confirmClear) {
      setConfirmClear(true);
      return;
    }
    setConfirmClear(false);
    await sendRuntimeMessage({ type: 'CLEAR_COACH_CHAT' });
  };

  const isCompact = variant === 'sidepanel';

  return (
    <div
      className={
        isCompact
          ? 'flex min-h-0 flex-1 flex-col bg-fb-surface'
          : 'fb-card flex h-[min(680px,calc(100vh-13.5rem))] min-h-[420px] flex-col overflow-hidden'
      }
    >
      {/* Cabeçalho estilo Messenger */}
      <div className="flex items-center justify-between gap-2 border-b border-fb-divider-subtle bg-fb-surface px-4 py-2.5">
        <div className="flex min-w-0 items-center gap-2.5">
          <div className="relative flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-fb-blue text-white">
            <Sparkles className="h-4 w-4" />
            <span className="absolute -right-0.5 -bottom-0.5 flex h-2.5 w-2.5 items-center justify-center rounded-full bg-fb-surface">
              <span
                className={`h-2 w-2 rounded-full ${aiReady ? 'bg-fb-green' : 'bg-fb-amber'}`}
              />
            </span>
          </div>
          <div className="min-w-0">
            <div className="truncate text-[13px] font-semibold leading-tight text-fb-primary">
              Assistente IA · {providerLabel}
            </div>
            <div className="truncate font-mono text-[11px] text-fb-secondary-text">
              {aiReady ? activeModel : 'Não conectado'}
            </div>
          </div>
        </div>

        {messages.length > 0 && (
          <button
            type="button"
            disabled={sending}
            onClick={() => void handleClearChat()}
            aria-label={confirmClear ? 'Confirmar limpeza do histórico do chat' : 'Limpar histórico do chat'}
            title="Limpa apenas o histórico do chat (mantém todos os ajustes já aplicados)"
            className={`inline-flex shrink-0 items-center gap-1 rounded-full px-2.5 py-1 text-[12px] font-semibold transition disabled:opacity-40 ${
              confirmClear
                ? 'bg-fb-red-soft text-fb-red-text'
                : 'bg-fb-secondary text-fb-primary hover:bg-fb-secondary-hover'
            }`}
          >
            <Trash2 className="h-3.5 w-3.5" />
            <span>{confirmClear ? 'Confirmar' : 'Limpar'}</span>
          </button>
        )}
      </div>

      {/* Feed estilo Messenger */}
      <div className="min-h-0 flex-1 overflow-y-auto bg-fb-surface px-4 py-4 space-y-3.5">
        {!aiReady && (
          <Notice tone="warning">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span>Conecte um provedor de IA para conversar e ajustar suas respostas pelo chat.</span>
              <button
                type="button"
                onClick={() => {
                  if (onOpenProviderSettings) onOpenProviderSettings();
                  else chrome.runtime.openOptionsPage();
                }}
                className="shrink-0 font-semibold text-fb-blue-text underline underline-offset-2"
              >
                Configurar IA
              </button>
            </div>
          </Notice>
        )}

        {messages.length === 0 && !pendingUserText ? (
          <div className="flex flex-col items-center justify-center py-6 text-center">
            <div className="flex h-12 w-12 items-center justify-center rounded-full bg-fb-active text-fb-blue">
              <MessageCircle className="h-6 w-6" />
            </div>
            <h3 className="mt-3 text-[15px] font-bold text-fb-primary">
              Converse e ajuste sua IA na hora
            </h3>
            <p className="mt-1 max-w-sm text-[13px] leading-relaxed text-fb-secondary-text">
              Peça ajustes de estilo, regras ou FAQs.
            </p>

            <div className="mt-4 flex w-full max-w-md flex-col gap-2 text-left">
              {QUICK_PROMPTS.map((sample) => (
                <button
                  key={sample}
                  type="button"
                  disabled={!aiReady || sending}
                  onClick={() => void handleSend(sample)}
                  className="flex items-center gap-2 rounded-xl bg-fb-tint px-3.5 py-2 text-left text-[12px] font-medium leading-snug text-fb-blue-text transition hover:bg-fb-tint-hover disabled:opacity-40"
                >
                  <Sparkles className="h-3.5 w-3.5 shrink-0 text-fb-blue" />
                  <span>{sample}</span>
                </button>
              ))}
            </div>
          </div>
        ) : (
          <>
            {messages.map((msg) => {
              if (msg.role === 'user') {
                return (
                  <div key={msg.id} className="flex justify-end">
                    <div className="max-w-[84%] space-y-1">
                      <div className="rounded-[18px] rounded-br-[4px] bg-fb-blue px-3 py-2 text-[13px] leading-snug text-white whitespace-pre-wrap">
                        {msg.content}
                      </div>
                      <div className="pr-1 text-right text-[11px] text-fb-secondary-text tabular-nums">
                        {formatTime(msg.createdAt)}
                      </div>
                    </div>
                  </div>
                );
              }

              const changes = msg.appliedChanges ?? [];
              const hasChanges = changes.length > 0;
              const canUndo = hasChanges && Boolean(msg.undoSnapshot) && !msg.undone;

              return (
                <div key={msg.id} className="flex items-end gap-2 justify-start">
                  <div className="mb-5 flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-fb-secondary text-fb-blue">
                    <Sparkles className="h-3.5 w-3.5" />
                  </div>
                  <div className="max-w-[86%] space-y-2">
                    <div className="rounded-[18px] rounded-bl-[4px] bg-fb-chat-incoming px-3 py-2 text-[13px] leading-snug text-fb-primary whitespace-pre-wrap">
                      {msg.content}
                    </div>

                    {hasChanges && (
                      <div
                        className={`rounded-xl border p-3 space-y-2 ${
                          msg.undone
                            ? 'border-fb-divider-subtle bg-fb-surface-alt opacity-75'
                            : 'border-fb-green/30 bg-fb-surface shadow-fb-card'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <div className="flex items-center gap-1.5">
                            {msg.undone ? (
                              <RotateCcw className="h-3.5 w-3.5 text-fb-secondary-text" />
                            ) : (
                              <span className="flex h-4 w-4 items-center justify-center rounded-full bg-fb-green text-white">
                                <Check className="h-2.5 w-2.5 stroke-[3]" />
                              </span>
                            )}
                            <span
                              className={`text-[12px] font-semibold ${
                                msg.undone
                                  ? 'text-fb-secondary-text line-through'
                                  : 'text-fb-green-text'
                              }`}
                            >
                              {msg.undone
                                ? 'Alterações desfeitas'
                                : `${changes.length} ${
                                    changes.length === 1 ? 'ajuste aplicado' : 'ajustes aplicados'
                                  }`}
                            </span>
                          </div>

                          {canUndo && (
                            <button
                              type="button"
                              disabled={undoBusyId === msg.id}
                              onClick={() => void handleUndo(msg)}
                              className="fb-btn-secondary px-2.5 py-1 text-[11px]"
                            >
                              <RotateCcw className="h-3 w-3" />
                              {undoBusyId === msg.id ? 'Desfazendo...' : 'Desfazer'}
                            </button>
                          )}
                        </div>

                        <ul className="space-y-1.5">
                          {changes.map((c) => {
                            const badge = DOMAIN_BADGE[c.domain];
                            return (
                              <li
                                key={c.id}
                                className="flex items-start gap-2 text-[12px] leading-snug"
                              >
                                <Badge tone={badge.tone} className="mt-0.5">
                                  {badge.label}
                                </Badge>
                                <div className="min-w-0">
                                  <span className="font-semibold text-fb-primary">{c.label}: </span>
                                  <span className="text-fb-secondary-text">{c.summary}</span>
                                </div>
                              </li>
                            );
                          })}
                        </ul>
                      </div>
                    )}

                    {msg.skippedNotes && msg.skippedNotes.length > 0 && (
                      <p className="px-1 text-[11px] font-medium text-fb-amber-text">
                        Nota: {msg.skippedNotes.join(' · ')}
                      </p>
                    )}

                    <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 px-1 text-[11px] text-fb-secondary-text tabular-nums">
                      <span>{formatTime(msg.createdAt)}</span>
                      {msg.model && <span className="font-mono text-[11px]">· {msg.model}</span>}
                      {msg.latencyMs ? <span>· {msg.latencyMs}ms</span> : null}
                      {msg.tokensUsed ? <span>· {msg.tokensUsed} tok</span> : null}
                    </div>
                  </div>
                </div>
              );
            })}

            {pendingUserText && (
              <>
                <div className="flex justify-end">
                  <div className="max-w-[84%] rounded-[18px] rounded-br-[4px] bg-fb-blue px-3 py-2 text-[13px] leading-snug text-white whitespace-pre-wrap">
                    {pendingUserText}
                  </div>
                </div>
                <div className="flex items-end gap-2 justify-start">
                  <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-fb-secondary text-fb-blue">
                    <Sparkles className="h-3.5 w-3.5" />
                  </div>
                  <div className="inline-flex items-center gap-2 rounded-[18px] rounded-bl-[4px] bg-fb-chat-incoming px-3 py-2 text-[13px] text-fb-secondary-text">
                    <span className="h-2 w-2 animate-pulse rounded-full bg-fb-blue" />
                    Analisando e aplicando ajustes...
                  </div>
                </div>
              </>
            )}
          </>
        )}

        <div ref={feedEndRef} />
      </div>

      {/* Error notice */}
      {error && (
        <div className="bg-fb-surface px-4 pb-2">
          <Notice tone="error" onDismiss={() => setError(null)}>
            {error}
          </Notice>
        </div>
      )}

      {/* Composer estilo Messenger */}
      <div className="border-t border-fb-divider-subtle bg-fb-surface px-3 py-2.5">
        <div className="flex items-end gap-2">
          <textarea
            ref={textareaRef}
            rows={1}
            value={input}
            disabled={!aiReady || sending}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault();
                void handleSend();
              }
            }}
            placeholder={
              aiReady
                ? 'Peça um ajuste para a IA...'
                : 'Conecte uma IA em IA & Modelos para começar...'
            }
            className="fb-input-pill min-h-[36px] max-h-28 flex-1 resize-none rounded-[20px] px-3.5 py-2 text-[13px] leading-snug disabled:opacity-50"
          />
          <button
            type="button"
            disabled={!aiReady || sending || !input.trim()}
            onClick={() => void handleSend()}
            title="Enviar (Enter)"
            aria-label="Enviar mensagem"
            className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-fb-blue text-white transition hover:bg-fb-blue-hover disabled:opacity-40"
          >
            <Send className="h-4 w-4" />
          </button>
        </div>
      </div>
    </div>
  );
}
