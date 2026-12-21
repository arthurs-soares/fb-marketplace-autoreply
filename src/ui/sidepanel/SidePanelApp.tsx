import {
  BookmarkPlus,
  Check,
  ExternalLink,
  MapPin,
  MessageSquare,
  Play,
  ScrollText,
  Send,
  Settings,
  Trash2,
  X,
} from 'lucide-react';
import { type KeyboardEvent as ReactKeyboardEvent, useState } from 'react';
import { hasMeaningfulStyleProfile } from '../../core/ai/styleAnalyzer';
import { splitDraftIntoBubbles } from '../../core/decisionGuard';
import type { PlaygroundResponseData } from '../../shared/messages';
import type { ProductItem, ReviewQueueItem } from '../../shared/types';
import { AICoachChat } from '../components/AICoachChat';
import {
  Badge,
  EmptyState,
  FacebookBrandMark,
  Field,
  FilterChip,
  Notice,
  Select,
  StatusDot,
  Toggle,
} from '../components/Primitives';
import { sendRuntimeMessage, useExtensionState } from '../hooks/useExtensionState';

type SideTab = 'review' | 'chat' | 'logs' | 'playground';
type LogFilter = 'all' | 'replies' | 'escalated' | 'processing' | 'errors';

const LOG_TYPE_LABELS: Record<string, string> = {
  auto_replied: 'Auto',
  manual_replied: 'Manual',
  escalated: 'Revisão',
  ignored: 'Ignorada',
  processing: 'Processo',
  system: 'Sistema',
  error: 'Erro',
};

function formatTime(ts: number): string {
  return new Date(ts).toLocaleTimeString('pt-BR', {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
}

function logTone(level: string): 'success' | 'warning' | 'danger' | 'neutral' {
  if (level === 'success') return 'success';
  if (level === 'warning') return 'warning';
  if (level === 'error') return 'danger';
  return 'neutral';
}

function getInitials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return 'C';
  if (parts.length === 1) return parts[0].slice(0, 1).toUpperCase();
  return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
}

export function SidePanelApp() {
  const { state, mutate } = useExtensionState();
  const [tab, setTab] = useState<SideTab>('review');
  const [logFilter, setLogFilter] = useState<LogFilter>('all');
  const [draftEdits, setDraftEdits] = useState<Record<string, string>>({});
  const [busyId, setBusyId] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const [chatPrefill, setChatPrefill] = useState<string | undefined>(undefined);

  // Playground state
  const [pgProductId, setPgProductId] = useState<string>('__unlisted__');
  const [pgListingTitle, setPgListingTitle] = useState('iPhone 13 128GB Azul');
  const [pgPriceText, setPgPriceText] = useState('R$ 2.300');
  const [pgBuyerMessage, setPgBuyerMessage] = useState('Oi, ainda está disponível? Qual bairro?');
  const [pgRunning, setPgRunning] = useState(false);
  const [pgUseStyle, setPgUseStyle] = useState(true);
  const [pgResult, setPgResult] = useState<PlaygroundResponseData | null>(null);
  const [pgError, setPgError] = useState<string | null>(null);

  const hasLearnedStyle = hasMeaningfulStyleProfile(state.styleLearning.profile);
  const pendingItems = state.reviewQueue.filter((i) => i.status === 'pending');

  const getDraftText = (item: ReviewQueueItem) =>
    draftEdits[item.id] !== undefined ? draftEdits[item.id] : item.suggestedReply;

  const handleSendReview = async (item: ReviewQueueItem) => {
    const text = getDraftText(item).trim();
    if (!text) return;
    setBusyId(item.id);
    setFeedback(null);
    const resp = await sendRuntimeMessage({
      type: 'SEND_REVIEW_ITEM',
      payload: { reviewId: item.id, editedText: text },
    });
    setBusyId(null);
    if (resp.ok) {
      setFeedback({ type: 'ok', text: `Enviado para ${item.buyerName}.` });
    } else {
      setFeedback({ type: 'err', text: resp.error });
    }
  };

  const handleDismiss = async (reviewId: string) => {
    await sendRuntimeMessage({ type: 'DISMISS_REVIEW_ITEM', payload: { reviewId } });
  };

  const handleToggleThreadAI = async (item: ReviewQueueItem, nextEnabled: boolean) => {
    const resp = await sendRuntimeMessage({
      type: 'SET_THREAD_AI_ENABLED',
      payload: {
        threadId: item.threadId,
        enabled: nextEnabled,
        buyerName: item.buyerName,
        listingTitle: item.listingTitle,
        threadUrl: item.threadUrl,
      },
    });
    if (!resp.ok) {
      setFeedback({ type: 'err', text: resp.error });
    } else {
      setFeedback({
        type: 'ok',
        text: nextEnabled
          ? `IA ligada para ${item.buyerName}.`
          : `IA desligada para ${item.buyerName}.`,
      });
    }
  };

  const handleLearnFaqOrCreateProduct = async (item: ReviewQueueItem) => {
    const answerText = getDraftText(item).trim();
    if (!answerText) {
      setFeedback({ type: 'err', text: 'Escreva a resposta antes de salvar no catálogo.' });
      return;
    }

    await mutate((draft) => {
      if (item.matchedProductId) {
        const prod = draft.products.find((p) => p.id === item.matchedProductId);
        if (prod) {
          prod.faqs.push({
            id: crypto.randomUUID(),
            question: item.lastBuyerMessage.slice(0, 180),
            answer: answerText,
          });
          prod.updatedAt = Date.now();
          return;
        }
      }

      const newProduct: ProductItem = {
        id: crypto.randomUUID(),
        title: item.listingTitle,
        listingUrlOrId: item.listingId ?? '',
        matchKeywords: item.listingTitle
          .split(/\s+/)
          .filter((w) => w.length >= 3)
          .slice(0, 5),
        status: 'available',
        minPricePolicy: 'never_reveal_auto',
        description: `Anúncio importado da fila de revisão (${item.listingPriceText ?? 'preço a definir'}).`,
        pickupOverride: '',
        deliveryOverride: '',
        faqs: [
          {
            id: crypto.randomUUID(),
            question: item.lastBuyerMessage.slice(0, 180),
            answer: answerText,
          },
        ],
        updatedAt: Date.now(),
      };
      draft.products.unshift(newProduct);
    });

    setFeedback({
      type: 'ok',
      text: item.matchedProductId
        ? 'Salvo no FAQ do produto.'
        : `"${item.listingTitle}" adicionado ao catálogo.`,
    });
  };

  const handleRunPlayground = async () => {
    if (!pgBuyerMessage.trim()) return;
    setPgRunning(true);
    setPgError(null);
    setPgResult(null);

    const selectedProd =
      pgProductId === '__unlisted__'
        ? null
        : state.products.find((p) => p.id === pgProductId) ?? null;

    const resp = await sendRuntimeMessage<PlaygroundResponseData>({
      type: 'RUN_PLAYGROUND',
      payload: {
        productId: selectedProd ? selectedProd.id : null,
        listingTitle: selectedProd ? selectedProd.title : pgListingTitle,
        listingPriceText: selectedProd?.listedPrice
          ? `R$ ${selectedProd.listedPrice}`
          : pgPriceText,
        buyerMessage: pgBuyerMessage,
        useStyleProfile: hasLearnedStyle ? pgUseStyle : false,
      },
    });

    setPgRunning(false);
    if (resp.ok) {
      setPgResult(resp.data);
    } else {
      setPgError(resp.error);
    }
  };

  const visibleLogs = state.activityLogs.filter((log) => {
    if (logFilter === 'all') return true;
    if (logFilter === 'replies') {
      return log.type === 'auto_replied' || log.type === 'manual_replied';
    }
    if (logFilter === 'escalated') return log.type === 'escalated';
    if (logFilter === 'processing') {
      return log.type === 'processing' || log.type === 'system' || log.type === 'ignored';
    }
    return log.type === 'error' || log.level === 'error';
  });

  const SIDE_TABS: Array<{ id: SideTab; label: string; badge?: number }> = [
    { id: 'review', label: 'Revisão', badge: pendingItems.length },
    { id: 'chat', label: 'Chat' },
    { id: 'logs', label: 'Logs' },
    { id: 'playground', label: 'Testar' },
  ];

  const handleTabKeyDown = (e: ReactKeyboardEvent<HTMLButtonElement>, idx: number) => {
    let nextIdx = -1;
    if (e.key === 'ArrowRight') nextIdx = (idx + 1) % SIDE_TABS.length;
    else if (e.key === 'ArrowLeft') nextIdx = (idx - 1 + SIDE_TABS.length) % SIDE_TABS.length;
    else if (e.key === 'Home') nextIdx = 0;
    else if (e.key === 'End') nextIdx = SIDE_TABS.length - 1;
    if (nextIdx >= 0) {
      e.preventDefault();
      const target = SIDE_TABS[nextIdx];
      if (target) setTab(target.id);
      const buttons = e.currentTarget.parentElement?.querySelectorAll<HTMLButtonElement>('[role="tab"]');
      buttons?.[nextIdx]?.focus();
    }
  };

  return (
    <div className="flex h-screen flex-col overflow-hidden bg-fb-bg text-fb-primary">
      {/* Header fixo estilo Facebook */}
      <header className="shrink-0 z-10 bg-fb-surface shadow-fb-topbar">
        <div className="flex items-center justify-between gap-2 px-3.5 pt-3 pb-2">
          <div className="flex min-w-0 items-center gap-2.5">
            <FacebookBrandMark
              size="sm"
              statusTone={state.rules.enabled ? 'success' : 'neutral'}
              pulse={state.rules.enabled && state.watchdog.contentScriptAlive}
            />
            <div className="min-w-0">
              <h1 className="truncate text-[14px] font-bold leading-tight text-fb-primary">
                AutoReply
              </h1>
              <div className="text-[11px] text-fb-secondary-text">
                {state.rules.enabled
                  ? state.rules.mode === 'draft_only'
                    ? 'Ativo · Rascunho'
                    : 'Ativo · Automático'
                  : 'Pausado'}
              </div>
            </div>
          </div>

          <button
            type="button"
            onClick={() => chrome.runtime.openOptionsPage()}
            title="Configurações"
            aria-label="Abrir configurações"
            className="fb-icon-circle h-9 w-9 shrink-0"
          >
            <Settings className="h-[18px] w-[18px]" />
          </button>
        </div>

        {/* Abas clássicas com barra azul do Facebook */}
        <nav
          role="tablist"
          aria-label="Abas do painel lateral"
          className="flex items-center gap-1 border-t border-fb-divider-subtle px-2 pt-1"
        >
          {SIDE_TABS.map((item, idx) => {
            const active = tab === item.id;
            return (
              <button
                key={item.id}
                id={`side-tab-${item.id}`}
                type="button"
                role="tab"
                aria-selected={active}
                aria-controls={`side-panel-${item.id}`}
                tabIndex={active ? 0 : -1}
                onClick={() => setTab(item.id)}
                onKeyDown={(e) => handleTabKeyDown(e, idx)}
                className={`relative flex flex-1 items-center justify-center gap-1.5 rounded-lg px-1.5 py-2.5 text-[12px] font-semibold transition ${
                  active
                    ? 'text-fb-blue-text'
                    : 'text-fb-secondary-text hover:bg-fb-hover hover:text-fb-primary'
                }`}
              >
                <span className="truncate">{item.label}</span>
                {item.badge !== undefined && item.badge > 0 && (
                  <Badge tone="counter">{item.badge}</Badge>
                )}
                {active && (
                  <span className="absolute right-1 bottom-0 left-1 h-[3px] rounded-t-full bg-fb-blue" />
                )}
              </button>
            );
          })}
        </nav>
      </header>

      {feedback && (
        <div className="shrink-0 px-3.5 pt-3">
          <Notice
            tone={feedback.type === 'ok' ? 'success' : 'error'}
            onDismiss={() => setFeedback(null)}
          >
            {feedback.text}
          </Notice>
        </div>
      )}

      {/* TAB 1: REVIEW QUEUE */}
      {tab === 'review' && (
        <main
          id="side-panel-review"
          role="tabpanel"
          aria-labelledby="side-tab-review"
          className="fb-scroll-gutter min-h-0 flex-1 space-y-3 overflow-y-auto p-3.5"
        >
          {pendingItems.length === 0 ? (
            <EmptyState
              icon={<Check className="h-6 w-6 text-fb-green stroke-[2]" />}
              title="Tudo em dia"
              description="Mensagens que precisarem de atenção aparecerão aqui com rascunho pronto para envio."
            />
          ) : (
            pendingItems.map((item) => {
              const threadState = state.threadStates[item.threadId];
              const isHumanPaused =
                !threadState?.aiDisabled &&
                Boolean(threadState?.humanPausedUntil && threadState.humanPausedUntil > Date.now());
              const isThreadAiOn = !threadState?.aiDisabled && !isHumanPaused;
              const draftText = getDraftText(item);
              const draftBubbleCount =
                state.styleLearning.splitMessagesMode !== 'never'
                  ? splitDraftIntoBubbles(draftText, true).length
                  : 1;

              return (
                <article key={item.id} className="fb-card space-y-3 p-3.5">
                  {/* Cabeçalho estilo conversa do Marketplace (enquadramento seguro em 320px) */}
                  <div className="space-y-2">
                    <div className="flex items-start justify-between gap-2">
                      <div className="flex min-w-0 items-center gap-2.5">
                        <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-fb-active text-[12px] font-bold text-fb-blue-text">
                          {getInitials(item.buyerName)}
                        </div>
                        <div className="min-w-0">
                          <div className="truncate text-[13px] font-bold text-fb-primary">
                            {item.buyerName}
                          </div>
                          <div className="truncate text-[12px] text-fb-secondary-text">
                            {item.listingTitle}
                          </div>
                        </div>
                      </div>

                      <div className="flex shrink-0 items-center gap-1.5 pt-0.5">
                        <span
                          className={`text-[11px] font-semibold ${
                            threadState?.aiDisabled
                              ? 'text-fb-red-text'
                              : isHumanPaused
                                ? 'text-fb-amber-text'
                                : 'text-fb-green-text'
                          }`}
                        >
                          {threadState?.aiDisabled
                            ? 'IA off'
                            : isHumanPaused
                              ? 'Pausada'
                              : 'IA'}
                        </span>
                        <Toggle
                          size="sm"
                          accent="blue"
                          checked={isThreadAiOn}
                          onChange={(next) => void handleToggleThreadAI(item, next)}
                          ariaLabel={
                            isThreadAiOn
                              ? `Desligar IA na conversa com ${item.buyerName}`
                              : `Ligar IA na conversa com ${item.buyerName}`
                          }
                        />
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-1.5">
                      <Badge tone="neutral">{Math.round(item.confidence * 100)}% confiança</Badge>
                      {!item.matchedProductId && <Badge tone="amber">Sem cadastro</Badge>}
                      <span className="ml-auto text-[11px] text-fb-secondary-text tabular-nums">
                        {formatTime(item.createdAt)}
                      </span>
                    </div>
                  </div>

                  {/* Mensagem do comprador em bolha Messenger */}
                  <div className="rounded-[18px] rounded-bl-[4px] bg-fb-chat-incoming px-3 py-2 text-[13px] leading-snug text-fb-primary whitespace-pre-wrap">
                    {item.lastBuyerMessage}
                  </div>

                  {/* Diagnóstico GPS da conversa */}
                  {item.deliveryContext && (
                    <div className="flex items-start gap-2 rounded-xl border border-fb-blue/20 bg-fb-active px-3 py-2 text-[12px] leading-snug text-fb-blue-text tabular-nums">
                      <MapPin className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                      <span>{item.deliveryContext.uiSummary}</span>
                    </div>
                  )}

                  {/* Motivo do escalonamento */}
                  <p className="rounded-xl bg-fb-amber-soft px-3 py-2 text-[12px] leading-snug text-fb-amber-text">
                    {item.reason}
                    {item.missingInfo.length > 0 && (
                      <span className="opacity-85"> · Falta: {item.missingInfo.join(', ')}</span>
                    )}
                  </p>

                  {/* Rascunho editável */}
                  <div className="space-y-1">
                    <textarea
                      rows={3}
                      value={draftText}
                      onChange={(e) =>
                        setDraftEdits((prev) => ({ ...prev, [item.id]: e.target.value }))
                      }
                      placeholder="Escreva ou ajuste a resposta..."
                      className="w-full resize-y px-3 py-2 text-[13px] leading-snug"
                    />
                    {draftBubbleCount > 1 && (
                      <p className="text-[11px] text-fb-secondary-text">
                        Será enviado em {draftBubbleCount} mensagens separadas (linha em branco
                        divide bolhas).
                      </p>
                    )}
                  </div>

                  {/* Ações */}
                  <div className="flex items-center justify-between gap-2 pt-0.5">
                    <button
                      type="button"
                      disabled={busyId === item.id || !getDraftText(item).trim()}
                      onClick={() => void handleSendReview(item)}
                      className="fb-btn-primary h-9 px-4 text-[13px]"
                    >
                      <Send className="h-3.5 w-3.5" />
                      {busyId === item.id ? 'Enviando...' : 'Enviar'}
                    </button>

                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        title="Abrir no Facebook"
                        aria-label={`Abrir conversa de ${item.buyerName} no Facebook`}
                        onClick={() =>
                          sendRuntimeMessage({
                            type: 'OPEN_OR_FOCUS_MARKETPLACE',
                            payload: { url: item.threadUrl },
                          })
                        }
                        className="fb-icon-circle h-8 w-8"
                      >
                        <ExternalLink className="h-3.5 w-3.5" />
                      </button>

                      <button
                        type="button"
                        title={
                          item.matchedProductId
                            ? 'Salvar resposta no FAQ do produto'
                            : 'Cadastrar anúncio com este FAQ'
                        }
                        aria-label={
                          item.matchedProductId
                            ? 'Salvar resposta no FAQ do produto'
                            : 'Cadastrar anúncio com este FAQ'
                        }
                        onClick={() => void handleLearnFaqOrCreateProduct(item)}
                        className="fb-icon-circle h-8 w-8"
                      >
                        <BookmarkPlus className="h-3.5 w-3.5" />
                      </button>

                      <button
                        type="button"
                        title="Ajustar padrão no Chat IA"
                        aria-label="Ajustar padrão desta resposta no Chat IA"
                        onClick={() => {
                          setChatPrefill(
                            `Sobre a conversa com ${item.buyerName} (${item.listingTitle}) — a IA sugeriu "${getDraftText(item).slice(0, 140)}": `
                          );
                          setTab('chat');
                        }}
                        className="fb-icon-circle h-8 w-8"
                      >
                        <MessageSquare className="h-3.5 w-3.5" />
                      </button>

                      <button
                        type="button"
                        title="Descartar"
                        aria-label={`Descartar revisão de ${item.buyerName}`}
                        onClick={() => void handleDismiss(item.id)}
                        className="fb-icon-circle-danger h-8 w-8"
                      >
                        <X className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>
                </article>
              );
            })
          )}
        </main>
      )}

      {/* TAB 2: AI COACH CHAT */}
      {tab === 'chat' && (
        <div
          id="side-panel-chat"
          role="tabpanel"
          aria-labelledby="side-tab-chat"
          className="flex min-h-0 flex-1 flex-col"
        >
          <AICoachChat
            state={state}
            variant="sidepanel"
            prefillText={chatPrefill}
            onConsumePrefill={() => setChatPrefill(undefined)}
          />
        </div>
      )}

      {/* TAB 3: ACTIVITY LOGS */}
      {tab === 'logs' && (
        <main
          id="side-panel-logs"
          role="tabpanel"
          aria-labelledby="side-tab-logs"
          className="fb-scroll-gutter min-h-0 flex-1 space-y-3 overflow-y-auto p-3.5"
        >
          <div className="flex items-center justify-between gap-2">
            <span className="text-[12px] font-semibold text-fb-secondary-text tabular-nums">
              {visibleLogs.length} {visibleLogs.length === 1 ? 'evento' : 'eventos'}
            </span>

            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={async () => {
                  const resp = await sendRuntimeMessage({ type: 'FORCE_SCAN_ACTIVE_TAB' });
                  if (!resp.ok) setFeedback({ type: 'err', text: resp.error });
                }}
                className="fb-btn-primary h-8 px-3 text-[12px]"
              >
                <Play className="h-3 w-3 fill-current" />
                Processar
              </button>
              {state.activityLogs.length > 0 && (
                <button
                  type="button"
                  title="Limpar logs"
                  aria-label="Limpar todos os logs de atividade"
                  onClick={() => sendRuntimeMessage({ type: 'CLEAR_LOGS' })}
                  className="fb-icon-circle-danger h-8 w-8"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              )}
            </div>
          </div>

          {/* Filtros em pílula estilo Facebook Marketplace */}
          <div className="flex flex-wrap gap-1.5">
            {(
              [
                ['all', 'Todos'],
                ['replies', 'Enviadas'],
                ['escalated', 'Revisão'],
                ['processing', 'Processo'],
                ['errors', 'Erros'],
              ] as Array<[LogFilter, string]>
            ).map(([key, label]) => (
              <FilterChip
                key={key}
                active={logFilter === key}
                onClick={() => setLogFilter(key)}
              >
                {label}
              </FilterChip>
            ))}
          </div>

          {visibleLogs.length === 0 ? (
            <EmptyState
              icon={<ScrollText className="h-5 w-5" />}
              title="Sem registros"
              description="Nenhuma atividade corresponde ao filtro selecionado."
            />
          ) : (
            <div className="fb-card divide-y divide-fb-divider-subtle overflow-hidden">
              {visibleLogs.map((log) => (
                <div key={log.id} className="space-y-1 px-3.5 py-2.5">
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex items-start gap-2 min-w-0">
                      <span className="pt-1">
                        <StatusDot tone={logTone(log.level)} />
                      </span>
                      <span className="text-[13px] font-semibold leading-snug text-fb-primary">
                        {log.summary}
                      </span>
                    </div>
                    <span className="shrink-0 pt-0.5 text-[11px] text-fb-secondary-text tabular-nums">
                      {formatTime(log.timestamp)}
                    </span>
                  </div>

                  <div className="pl-4.5 space-y-0.5">
                    {(log.buyerName || log.listingTitle) && (
                      <div className="truncate text-[12px] text-fb-secondary-text">
                        {[log.buyerName, log.listingTitle].filter(Boolean).join(' · ')}
                      </div>
                    )}
                    {log.detail && (
                      <p className="whitespace-pre-wrap text-[12px] leading-snug text-fb-secondary-text">
                        {log.detail}
                      </p>
                    )}
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 font-mono text-[11px] text-fb-muted tabular-nums">
                      <span>{LOG_TYPE_LABELS[log.type] ?? log.type}</span>
                      {log.model && <span>· {log.model}</span>}
                      {log.latencyMs ? <span>· {log.latencyMs}ms</span> : null}
                      {log.tokensUsed ? <span>· {log.tokensUsed} tok</span> : null}
                    </div>
                  </div>
                </div>
              ))}
            </div>
          )}
        </main>
      )}

      {/* TAB 4: PLAYGROUND */}
      {tab === 'playground' && (
        <main
          id="side-panel-playground"
          role="tabpanel"
          aria-labelledby="side-tab-playground"
          className="fb-scroll-gutter min-h-0 flex-1 space-y-3.5 overflow-y-auto p-3.5"
        >
          <div className="fb-card space-y-3 p-3.5">
            <p className="text-[12px] leading-snug text-fb-secondary-text">
              Simule uma mensagem usando seu perfil e catálogo sem interagir com o Facebook.
            </p>

            <Field label="Produto">
              {(id) => (
                <Select
                  id={id}
                  value={pgProductId}
                  onChange={(next) => setPgProductId(next)}
                  options={[
                    { value: '__unlisted__', label: 'Não cadastrado (Perfil Global)' },
                    ...state.products.map((p) => ({ value: p.id, label: p.title })),
                  ]}
                />
              )}
            </Field>

            {pgProductId === '__unlisted__' && (
              <div className="grid grid-cols-3 gap-2">
                <Field label="Título do anúncio" className="col-span-2">
                  {(id) => (
                    <input
                      id={id}
                      type="text"
                      value={pgListingTitle}
                      onChange={(e) => setPgListingTitle(e.target.value)}
                      className="w-full px-3 py-2 text-[13px]"
                    />
                  )}
                </Field>
                <Field label="Preço">
                  {(id) => (
                    <input
                      id={id}
                      type="text"
                      value={pgPriceText}
                      onChange={(e) => setPgPriceText(e.target.value)}
                      className="w-full px-3 py-2 text-[13px]"
                    />
                  )}
                </Field>
              </div>
            )}

            <Field label="Mensagem do comprador">
              {(id) => (
                <textarea
                  id={id}
                  rows={3}
                  value={pgBuyerMessage}
                  onChange={(e) => setPgBuyerMessage(e.target.value)}
                  placeholder="Oi, ainda está disponível?"
                  className="w-full px-3 py-2 text-[13px] leading-snug"
                />
              )}
            </Field>

            {hasLearnedStyle && (
              <div className="rounded-xl border border-fb-divider-subtle bg-fb-surface-alt px-3.5 py-2.5">
                <Toggle
                  size="sm"
                  checked={pgUseStyle}
                  onChange={setPgUseStyle}
                  label="Usar meu estilo aprendido"
                />
              </div>
            )}

            <button
              type="button"
              disabled={pgRunning || !pgBuyerMessage.trim()}
              onClick={() => void handleRunPlayground()}
              className="fb-btn-primary h-9 w-full px-4 text-[13px]"
            >
              {pgRunning ? 'Simulando...' : 'Simular resposta'}
            </button>
          </div>

          {pgError && <Notice tone="error">{pgError}</Notice>}

          {pgResult && (
            <div className="fb-card space-y-3 p-3.5 text-[13px]">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <StatusDot
                    tone={
                      pgResult.guard.finalAction === 'reply'
                        ? 'success'
                        : pgResult.guard.finalAction === 'escalate'
                          ? 'warning'
                          : 'neutral'
                    }
                  />
                  <span className="font-bold text-fb-primary">
                    {pgResult.guard.finalAction === 'reply'
                      ? 'Responderia automaticamente'
                      : pgResult.guard.finalAction === 'escalate'
                        ? 'Encaminharia para revisão'
                        : 'Ignoraria'}
                  </span>
                </div>
                <span className="font-mono text-[11px] text-fb-secondary-text tabular-nums">
                  {pgResult.latencyMs}ms · {Math.round(pgResult.decision.confidence * 100)}%
                </span>
              </div>

              <div className="text-[12px] text-fb-secondary-text">
                {pgResult.decision.intent} ·{' '}
                {pgResult.matchedProductTitle ?? 'Sem cadastro (Perfil Global)'}
              </div>

              {pgResult.deliveryAssessment && (
                <div className="flex items-start gap-2 rounded-xl border border-fb-blue/20 bg-fb-active px-3 py-2 text-[12px] leading-snug text-fb-blue-text tabular-nums">
                  <MapPin className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                  <span>{pgResult.deliveryAssessment.uiSummary}</span>
                </div>
              )}

              <p className="text-[12px] leading-relaxed text-fb-secondary-text">
                {pgResult.guard.reason}
                {pgResult.guard.guardCode && (
                  <span className="ml-1.5 font-mono text-[11px] text-fb-muted">
                    [{pgResult.guard.guardCode}]
                  </span>
                )}
              </p>

              {pgResult.guard.replyMessages.length > 1 ? (
                <div className="space-y-2 pt-1">
                  <div className="text-[11px] font-semibold text-fb-blue-text">
                    {pgResult.guard.replyMessages.length} mensagens separadas em sequência
                  </div>
                  <div className="flex flex-col items-end space-y-1.5">
                    {pgResult.guard.replyMessages.map((msg, idx) => (
                      <div
                        key={idx}
                        className="max-w-[92%] rounded-[18px] rounded-br-[4px] bg-fb-blue px-3.5 py-2 text-[13px] leading-snug text-white whitespace-pre-wrap"
                      >
                        {msg}
                      </div>
                    ))}
                  </div>
                </div>
              ) : (
                pgResult.guard.replyText && (
                  <div className="flex justify-end pt-1">
                    <div className="max-w-[92%] rounded-[18px] rounded-br-[4px] bg-fb-blue px-3.5 py-2 text-[13px] leading-snug text-white whitespace-pre-wrap">
                      {pgResult.guard.replyText}
                    </div>
                  </div>
                )
              )}
            </div>
          )}
        </main>
      )}
    </div>
  );
}
