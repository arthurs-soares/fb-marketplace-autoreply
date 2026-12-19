import {
  Check,
  MessageSquare,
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
import { Notice, StatusDot } from './Primitives';

interface AICoachChatProps {
  state: ExtensionStorageState;
  variant: 'sidepanel' | 'options';
  prefillText?: string;
  onConsumePrefill?: () => void;
  onOpenProviderSettings?: () => void;
}

const DOMAIN_BADGE: Record<CoachDomain, { label: string; cls: string }> = {
  style: { label: 'Estilo', cls: 'bg-violet-500/15 text-violet-300 border-violet-400/20' },
  profile: { label: 'Perfil', cls: 'bg-sky-500/15 text-sky-300 border-sky-400/20' },
  rules: { label: 'Automação', cls: 'bg-amber-500/15 text-amber-300 border-amber-400/20' },
  product: { label: 'Produto', cls: 'bg-emerald-500/15 text-emerald-300 border-emerald-400/20' },
};

const QUICK_PROMPTS = [
  'Deixa as respostas mais curtas e informais, sem parecer robô',
  "Para de usar 'Prezado' e 'Fico à disposição', começa com 'opa'",
  'Sempre divide respostas com mais de 1 ideia em 2 mensagens curtas',
  'Me resume qual estilo e regras você está usando agora',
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
          ? 'flex min-h-0 flex-1 flex-col'
          : 'flex h-[calc(100vh-11rem)] min-h-[500px] flex-col rounded-xl border border-white/[0.08] bg-[#121215]'
      }
    >
      {/* Subheader: Connected model + Clear */}
      <div
        className={`flex items-center justify-between gap-2 border-b border-white/[0.06] ${
          isCompact ? 'px-4 py-2 bg-[#0e0e11]' : 'px-4 py-2.5'
        }`}
      >
        <div className="flex min-w-0 items-center gap-2">
          <StatusDot tone={aiReady ? 'success' : 'warning'} />
          <span className="text-[11px] font-medium text-zinc-300">{providerLabel}</span>
          <span className="truncate font-mono text-[11px] text-zinc-500">
            {aiReady ? activeModel : 'Não conectado'}
          </span>
        </div>

        {messages.length > 0 && (
          <button
            type="button"
            disabled={sending}
            onClick={() => void handleClearChat()}
            title="Limpa apenas o histórico do chat (mantém todos os ajustes já aplicados)"
            className={`inline-flex shrink-0 items-center gap-1 rounded-md px-2 py-1 text-[11px] transition disabled:opacity-40 ${
              confirmClear
                ? 'bg-rose-500/15 font-medium text-rose-300 hover:bg-rose-500/25'
                : 'text-zinc-500 hover:bg-white/[0.06] hover:text-zinc-200'
            }`}
          >
            <Trash2 className="h-3 w-3" />
            <span>{confirmClear ? 'Confirmar' : 'Limpar'}</span>
          </button>
        )}
      </div>

      {/* Scrollable Feed */}
      <div className="min-h-0 flex-1 overflow-y-auto px-4 py-4 space-y-3.5">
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
                className="shrink-0 font-medium text-zinc-100 underline underline-offset-2 hover:text-white"
              >
                Configurar IA
              </button>
            </div>
          </Notice>
        )}

        {messages.length === 0 && !pendingUserText ? (
          <div className="flex flex-col items-center justify-center py-6 text-center">
            <div className="flex h-9 w-9 items-center justify-center rounded-full border border-white/[0.08] bg-white/[0.03] text-zinc-400">
              <MessageSquare className="h-4 w-4" />
            </div>
            <h3 className="mt-3 text-[13px] font-medium text-zinc-100">
              Converse e ajuste sua IA na hora
            </h3>
            <p className="mt-1 max-w-sm text-xs leading-relaxed text-zinc-500">
              Percebeu algum padrão nas respostas? Peça aqui para mudar jeito de falar, palavras a
              evitar, envio em bolhas, regras ou FAQs de produtos.
            </p>

            <div className="mt-4 flex w-full max-w-md flex-col gap-1.5 text-left">
              {QUICK_PROMPTS.map((sample) => (
                <button
                  key={sample}
                  type="button"
                  disabled={!aiReady || sending}
                  onClick={() => void handleSend(sample)}
                  className="flex items-center gap-2 rounded-lg border border-white/[0.07] bg-[#16161a] px-3 py-2 text-left text-[11px] leading-snug text-zinc-300 transition hover:border-white/[0.16] hover:bg-white/[0.05] hover:text-zinc-100 disabled:opacity-40"
                >
                  <Sparkles className="h-3 w-3 shrink-0 text-zinc-500" />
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
                    <div className="max-w-[85%] space-y-1">
                      <div className="rounded-2xl rounded-br-sm bg-zinc-100 px-3.5 py-2 text-xs leading-relaxed text-[#0b0b0d] whitespace-pre-wrap">
                        {msg.content}
                      </div>
                      <div className="text-right font-mono text-[10px] text-zinc-600 tabular-nums">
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
                <div key={msg.id} className="flex justify-start">
                  <div className="max-w-[92%] space-y-2">
                    <div className="rounded-2xl rounded-bl-sm border border-white/[0.08] bg-[#16161a] px-3.5 py-2.5 text-xs leading-relaxed text-zinc-100 whitespace-pre-wrap">
                      {msg.content}
                    </div>

                    {hasChanges && (
                      <div
                        className={`rounded-xl border px-3 py-2.5 space-y-2 ${
                          msg.undone
                            ? 'border-white/[0.06] bg-[#101013] opacity-70'
                            : 'border-emerald-400/20 bg-emerald-500/[0.05]'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <div className="flex items-center gap-1.5">
                            {msg.undone ? (
                              <RotateCcw className="h-3 w-3 text-zinc-500" />
                            ) : (
                              <Check className="h-3 w-3 text-emerald-400" />
                            )}
                            <span
                              className={`text-[11px] font-medium ${
                                msg.undone ? 'text-zinc-400 line-through' : 'text-emerald-300'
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
                              className="inline-flex items-center gap-1 rounded-md border border-white/[0.1] bg-[#0b0b0d] px-2 py-0.5 text-[10px] font-medium text-zinc-300 transition hover:border-white/[0.22] hover:text-white disabled:opacity-40"
                            >
                              <RotateCcw className="h-2.5 w-2.5" />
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
                                className="flex items-start gap-2 text-[11px] leading-snug"
                              >
                                <span
                                  className={`mt-0.5 shrink-0 rounded border px-1.5 py-0.2 text-[9px] font-medium ${badge.cls}`}
                                >
                                  {badge.label}
                                </span>
                                <div className="min-w-0">
                                  <span className="font-medium text-zinc-200">{c.label}: </span>
                                  <span className="text-zinc-400">{c.summary}</span>
                                </div>
                              </li>
                            );
                          })}
                        </ul>
                      </div>
                    )}

                    {msg.skippedNotes && msg.skippedNotes.length > 0 && (
                      <p className="px-1 text-[10px] text-amber-300/80">
                        Nota: {msg.skippedNotes.join(' · ')}
                      </p>
                    )}

                    <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 px-1 font-mono text-[10px] text-zinc-600 tabular-nums">
                      <span>{formatTime(msg.createdAt)}</span>
                      {msg.model && <span>· {msg.model}</span>}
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
                  <div className="max-w-[85%] rounded-2xl rounded-br-sm bg-zinc-100 px-3.5 py-2 text-xs leading-relaxed text-[#0b0b0d] whitespace-pre-wrap">
                    {pendingUserText}
                  </div>
                </div>
                <div className="flex justify-start">
                  <div className="inline-flex items-center gap-2 rounded-2xl rounded-bl-sm border border-white/[0.08] bg-[#16161a] px-3.5 py-2 text-xs text-zinc-400">
                    <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-emerald-400" />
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
        <div className="px-4 pb-2">
          <Notice tone="error" onDismiss={() => setError(null)}>
            {error}
          </Notice>
        </div>
      )}

      {/* Composer */}
      <div
        className={`border-t border-white/[0.08] p-3 ${
          isCompact ? 'bg-[#0b0b0d]' : 'bg-[#0e0e11] rounded-b-xl'
        }`}
      >
        <div className="flex items-end gap-2">
          <textarea
            ref={textareaRef}
            rows={2}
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
                ? 'Peça um ajuste (ex: "para de falar Prezado, responde mais curto")...'
                : 'Conecte uma IA em IA & Modelos para começar...'
            }
            className="min-h-[42px] max-h-28 flex-1 resize-none px-3 py-2 text-xs leading-relaxed disabled:opacity-50"
          />
          <button
            type="button"
            disabled={!aiReady || sending || !input.trim()}
            onClick={() => void handleSend()}
            title="Enviar (Enter)"
            className="inline-flex h-[42px] w-[42px] shrink-0 items-center justify-center rounded-[10px] bg-zinc-100 text-[#0b0b0d] transition hover:bg-white disabled:opacity-40"
          >
            <Send className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>
    </div>
  );
}
