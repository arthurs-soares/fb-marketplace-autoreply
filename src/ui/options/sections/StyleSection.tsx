import {
  Inbox,
  Plus,
  RotateCcw,
  Sparkles,
  Square,
  Trash2,
  Wand2,
} from 'lucide-react';
import { useEffect, useState } from 'react';
import { isProviderConfigured } from '../../../core/ai/provider';
import { hasMeaningfulStyleProfile } from '../../../core/ai/styleAnalyzer';
import { createManualStyleSample, mergeStyleSamples } from '../../../core/styleCollector';
import type { StudyStyleResponseData } from '../../../shared/messages';
import type {
  ExtensionStorageState,
  MessageOriginAuthor,
  SellerStyleProfile,
  SellerStyleWritingMechanics,
  SplitMessagesMode,
  StyleSampleSource,
} from '../../../shared/types';
import {
  Badge,
  CardHeader,
  Collapsible,
  EmptyState,
  Field,
  Notice,
  ProgressBar,
  SectionHeader,
  SegmentedControl,
  Select,
  StatusDot,
  Toggle,
} from '../../components/Primitives';
import { sendRuntimeMessage } from '../../hooks/useExtensionState';

interface StyleSectionProps {
  state: ExtensionStorageState;
  mutate: (
    updater: (draft: ExtensionStorageState) => ExtensionStorageState | void
  ) => Promise<ExtensionStorageState>;
  commitMutate?: (
    updater: (draft: ExtensionStorageState) => ExtensionStorageState | void
  ) => Promise<ExtensionStorageState>;
  hasUnsavedChanges?: boolean;
}

const SOURCE_LABELS: Record<StyleSampleSource, string> = {
  review_edit: 'Edição Revisão',
  passive_chat: 'Chat real',
  inbox_scan: 'Inbox',
  manual: 'Manual',
};

const ORIGIN_AUTHOR_LABELS: Record<MessageOriginAuthor, string> = {
  ai_auto: 'IA (auto)',
  ai_draft_approved: 'IA (rascunho sem edição)',
  seller_edited: 'Vendedor (edição)',
  seller_manual: 'Vendedor (manual)',
};

function parseCommaList(raw: string): string[] {
  return raw
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
}

function parseLineList(raw: string): string[] {
  return raw
    .split('\n')
    .map((s) => s.replace(/^[-•*]\s*/, '').trim())
    .filter(Boolean);
}

export function StyleSection({
  state,
  mutate,
  commitMutate,
  hasUnsavedChanges = false,
}: StyleSectionProps) {
  const persistMutate = commitMutate ?? mutate;
  const sl = state.styleLearning;
  const profile = sl.profile;
  const scan = sl.scanStatus;
  const aiReady = isProviderConfigured(state.provider);
  const hasProfile = hasMeaningfulStyleProfile(profile);

  const [studying, setStudying] = useState(false);
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'warning' | 'err'; text: string } | null>(
    null
  );
  const [samplesOpen, setSamplesOpen] = useState(false);
  const [samplesTab, setSamplesTab] = useState<'samples' | 'origins'>('samples');
  const [showAllSamples, setShowAllSamples] = useState(false);
  const [addingManual, setAddingManual] = useState(false);
  const [manualBuyer, setManualBuyer] = useState('');
  const [manualSeller, setManualSeller] = useState('');

  // Drafts locais para campos de lista (permitem digitar vírgulas/quebras de linha livremente)
  const [greetingsDraft, setGreetingsDraft] = useState('');
  const [closingsDraft, setClosingsDraft] = useState('');
  const [vocabDraft, setVocabDraft] = useState('');
  const [avoidDraft, setAvoidDraft] = useState('');
  const [emojisDraft, setEmojisDraft] = useState('');
  const [guidelinesDraft, setGuidelinesDraft] = useState('');

  useEffect(() => {
    setGreetingsDraft(profile?.greetings.join(', ') ?? '');
    setClosingsDraft(profile?.closings.join(', ') ?? '');
    setVocabDraft(profile?.vocabularyAndSlang.join(', ') ?? '');
    setAvoidDraft(profile?.avoidPhrases.join(', ') ?? '');
    setEmojisDraft(profile?.writingMechanics.favoriteEmojis.join(', ') ?? '');
    setGuidelinesDraft(profile?.styleGuidelines.join('\n') ?? '');
    // Ressincroniza quando a IA concluir um novo estudo, resetar ou ajustar via Chat IA
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [profile?.lastStudiedAt, profile?.lastUpdatedAt, Boolean(profile)]);

  const updateStyle = (fn: (draft: ExtensionStorageState['styleLearning']) => void) => {
    void mutate((draft) => {
      fn(draft.styleLearning);
    });
  };

  const updateProfile = (fn: (p: SellerStyleProfile) => void) => {
    void mutate((draft) => {
      if (draft.styleLearning.profile) {
        fn(draft.styleLearning.profile);
      }
    });
  };

  const handleStudyNow = async () => {
    if (hasUnsavedChanges) {
      setFeedback({
        type: 'warning',
        text: 'Salve as alterações no topo antes de estudar o estilo com IA.',
      });
      return;
    }
    setStudying(true);
    setFeedback(null);
    const resp = await sendRuntimeMessage<StudyStyleResponseData>({
      type: 'STUDY_SELLER_STYLE',
      payload: { force: false },
    });
    setStudying(false);
    if (resp.ok) {
      setFeedback({
        type: 'ok',
        text: `Perfil atualizado em ${resp.data.latencyMs}ms com base em ${resp.data.analyzedSamples} mensagens reais (${resp.data.model}).`,
      });
    } else {
      setFeedback({ type: 'err', text: resp.error });
    }
  };

  const handleStartScan = async () => {
    setFeedback(null);
    const resp = await sendRuntimeMessage({
      type: 'START_INBOX_STYLE_SCAN',
      payload: { maxThreads: 100 },
    });
    if (!resp.ok) {
      setFeedback({ type: 'err', text: resp.error });
    }
  };

  const handleStopScan = async () => {
    await sendRuntimeMessage({ type: 'STOP_INBOX_STYLE_SCAN' });
  };

  const handleAddManualSample = async () => {
    const sample = createManualStyleSample(manualBuyer, manualSeller);
    if (!sample) {
      setFeedback({ type: 'warning', text: 'Escreva uma resposta real sua antes de salvar.' });
      return;
    }
    await mutate((draft) => {
      const merged = mergeStyleSamples(draft.styleLearning.samples, [sample]);
      draft.styleLearning.samples = merged.samples;
      if (merged.addedCount > 0) {
        draft.styleLearning.newSamplesSinceLastStudy += merged.addedCount;
      }
    });
    setManualBuyer('');
    setManualSeller('');
    setAddingManual(false);
    setFeedback({
      type: 'ok',
      text: 'Exemplo manual adicionado. Clique em "Salvar alterações" no topo para gravar.',
    });
  };

  const handleDeleteSample = (sampleId: string) => {
    updateStyle((d) => {
      d.samples = d.samples.filter((s) => s.id !== sampleId);
    });
  };

  const handleClearSamples = () => {
    updateStyle((d) => {
      d.samples = [];
      d.newSamplesSinceLastStudy = 0;
    });
    setFeedback({ type: 'ok', text: 'Amostras coletadas limpas.' });
  };

  const handleResetProfile = () => {
    updateStyle((d) => {
      d.profile = null;
      d.newSamplesSinceLastStudy = d.samples.length;
    });
    setFeedback({ type: 'ok', text: 'Perfil comportamental resetado.' });
  };

  const batchTarget = hasProfile ? sl.reStudyEveryNSamples : sl.minSamplesForFirstStudy;
  const batchCurrent = hasProfile ? sl.newSamplesSinceLastStudy : sl.samples.length;
  const batchPct = Math.min(100, Math.round((batchCurrent / Math.max(1, batchTarget)) * 100));
  const visibleSamples = showAllSamples ? sl.samples : sl.samples.slice(0, 20);
  const visibleOrigins = showAllSamples ? state.messageOrigins : state.messageOrigins.slice(0, 25);
  const aiOriginCount = state.messageOrigins.filter((m) => !m.usedForStyle).length;
  const sellerOriginCount = state.messageOrigins.filter((m) => m.usedForStyle).length;

  return (
    <section className="space-y-5">
      <SectionHeader
        title="Estilo & Voz"
        actions={
          <>
            {scan.running ? (
              <button
                type="button"
                onClick={() => void handleStopScan()}
                className="fb-btn-warning-tint px-3 py-2 text-[13px]"
              >
                <Square className="h-3.5 w-3.5 fill-current" />
                Cancelar coleta
              </button>
            ) : (
              <button
                type="button"
                disabled={studying}
                onClick={() => void handleStartScan()}
                title="Abre todas as conversas do Inbox uma por vez, salva suas respostas reais e fecha cada bate-papo ao terminar"
                className="fb-btn-tint px-3.5 py-2 text-[13px]"
              >
                <Inbox className="h-4 w-4" />
                Coletar do Inbox
              </button>
            )}

            <button
              type="button"
              disabled={studying || scan.running || !aiReady || sl.samples.length < 3}
              title={
                !aiReady
                  ? 'Conecte um provedor de IA em IA & Modelos'
                  : sl.samples.length < 3
                    ? 'Colete pelo menos 3 mensagens reais suas primeiro'
                    : 'Analisa suas mensagens coletadas e atualiza seu perfil de estilo agora'
              }
              onClick={() => void handleStudyNow()}
              className="fb-btn-primary px-3.5 py-2 text-[13px]"
            >
              <Sparkles className="h-4 w-4" />
              {studying ? 'Estudando...' : 'Estudar estilo agora'}
            </button>
          </>
        }
      />

      {scan.running && (
        <Notice tone="info">
          <span className="font-medium">Coletando conversas no Inbox:</span> {scan.scannedThreads}/
          {scan.totalThreads} verificadas · {scan.capturedSamples} novas respostas reais capturadas.
          Clique ou digite na aba do Facebook para pausar a qualquer momento.
        </Notice>
      )}

      {!scan.running && scan.lastError && (
        <Notice
          tone="warning"
          onDismiss={() =>
            void persistMutate((d) => {
              d.styleLearning.scanStatus.lastError = null;
            })
          }
        >
          {scan.lastError}
        </Notice>
      )}

      {feedback && (
        <Notice
          tone={
            feedback.type === 'ok'
              ? 'success'
              : feedback.type === 'warning'
                ? 'warning'
                : 'error'
          }
          onDismiss={() => setFeedback(null)}
        >
          {feedback.text}
        </Notice>
      )}

      {/* Card 1: Automatic Learning Controls & Status */}
      <div className="fb-card space-y-4 p-5">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-fb-divider-subtle pb-3.5">
          <div className="flex items-center gap-2">
            <StatusDot
              tone={hasProfile && sl.applyToReplies ? 'success' : sl.samples.length > 0 ? 'warning' : 'neutral'}
              pulse={scan.running || studying}
            />
            <div className="text-[13px]">
              <span className="font-bold text-fb-primary">
                {hasProfile
                  ? sl.applyToReplies
                    ? 'Humanização ativa'
                    : 'Perfil pronto (desativado)'
                  : 'Aguardando 1º estudo'}
              </span>
              <span className="ml-2 text-fb-secondary-text tabular-nums">
                {sl.samples.length} {sl.samples.length === 1 ? 'amostra' : 'amostras'}
                {aiOriginCount > 0 && ` · ${aiOriginCount} da IA bloqueadas`}
              </span>
            </div>
          </div>

          {profile?.lastStudiedAt && (
            <span className="text-[12px] text-fb-secondary-text tabular-nums">
              {profile.lastStudiedModel ?? 'IA'} · {profile.analyzedSampleCount} msgs ·{' '}
              {new Date(profile.lastStudiedAt).toLocaleString('pt-BR', {
                day: '2-digit',
                month: '2-digit',
                hour: '2-digit',
                minute: '2-digit',
              })}
            </span>
          )}
        </div>

        {/* Batch progress */}
        {sl.autoStudyEnabled && (
          <div className="space-y-1.5">
            <div className="flex items-center justify-between text-[12px] text-fb-secondary-text">
              <span>
                {hasProfile
                  ? 'Próximo re-estudo automático'
                  : 'Progresso para o primeiro estudo automático'}
              </span>
              <span className="font-semibold tabular-nums text-fb-primary">
                {batchCurrent} / {batchTarget} msgs
              </span>
            </div>
            <ProgressBar
              value={batchPct}
              label={
                hasProfile
                  ? 'Progresso para o próximo re-estudo automático'
                  : 'Progresso para o primeiro estudo automático'
              }
            />
          </div>
        )}

        <div className="divide-y divide-fb-divider-subtle">
          <Toggle
            checked={sl.applyToReplies}
            onChange={(v) =>
              updateStyle((d) => {
                d.applyToReplies = v;
              })
            }
            label="Aplicar estilo aprendido nas respostas"
          />

          <Toggle
            checked={sl.autoCaptureEnabled}
            onChange={(v) =>
              updateStyle((d) => {
                d.autoCaptureEnabled = v;
              })
            }
            label="Capturar suas mensagens reais automaticamente"
            description="Ignora mensagens da IA e mascara CPF, telefone, Pix e e-mail."
          />

          <Toggle
            checked={sl.autoStudyEnabled}
            onChange={(v) =>
              updateStyle((d) => {
                d.autoStudyEnabled = v;
              })
            }
            label="Re-estudar automaticamente em lotes"
            description="Cooldown de 15 min."
          />
        </div>

        <div className="border-t border-fb-divider-subtle pt-4">
          <Field
            label="Mensagens separadas (bolhas de chat)"
            hint={
              sl.splitMessagesMode === 'auto_by_style'
                ? 'Segue o hábito detectado na sua personalidade.'
                : sl.splitMessagesMode === 'always'
                  ? 'Quebra respostas com várias ideias em 2–3 mensagens curtas.'
                  : 'Envia sempre em 1 único bloco.'
            }
          >
            <SegmentedControl<SplitMessagesMode>
              ariaLabel="Mensagens separadas"
              size="sm"
              value={sl.splitMessagesMode}
              onChange={(mode) =>
                updateStyle((d) => {
                  d.splitMessagesMode = mode;
                })
              }
              options={[
                { value: 'auto_by_style', label: 'Seguir personalidade' },
                { value: 'always', label: 'Sempre separar' },
                { value: 'never', label: 'Bloco único' },
              ]}
            />
          </Field>
        </div>

        {sl.autoStudyEnabled && (
          <div className="grid gap-3 border-t border-fb-divider-subtle pt-4 sm:grid-cols-2">
            <Field label="Mínimo para o 1º estudo (msgs)">
              {(id) => (
                <input
                  id={id}
                  type="number"
                  min={3}
                  max={30}
                  value={sl.minSamplesForFirstStudy}
                  onChange={(e) =>
                    updateStyle((d) => {
                      d.minSamplesForFirstStudy = Math.max(3, Math.min(30, Number(e.target.value) || 5));
                    })
                  }
                  className="w-full px-3 py-2 text-[13px] tabular-nums"
                />
              )}
            </Field>

            <Field label="Re-estudar a cada (novas msgs)">
              {(id) => (
                <input
                  id={id}
                  type="number"
                  min={2}
                  max={50}
                  value={sl.reStudyEveryNSamples}
                  onChange={(e) =>
                    updateStyle((d) => {
                      d.reStudyEveryNSamples = Math.max(2, Math.min(50, Number(e.target.value) || 8));
                    })
                  }
                  className="w-full px-3 py-2 text-[13px] tabular-nums"
                />
              )}
            </Field>
          </div>
        )}
      </div>

      {/* Card 2: Studied Behavioral Profile (Editable) */}
      {!profile ? (
        <EmptyState
          icon={<Wand2 className="h-6 w-6 text-fb-blue stroke-[1.75]" />}
          title="Perfil de estilo ainda não gerado"
          description={`Criado automaticamente ao juntar ${sl.minSamplesForFirstStudy} mensagens reais.`}
          action={
            <div className="flex flex-wrap items-center justify-center gap-2">
              <button
                type="button"
                disabled={scan.running}
                onClick={() => void handleStartScan()}
                className="fb-btn-primary px-4 py-2 text-[13px]"
              >
                <Inbox className="h-4 w-4" />
                Coletar do Inbox
              </button>
              <button
                type="button"
                onClick={() => {
                  setSamplesOpen(true);
                  setAddingManual(true);
                }}
                className="fb-btn-secondary px-4 py-2 text-[13px]"
              >
                <Plus className="h-4 w-4" />
                Adicionar exemplo manual
              </button>
            </div>
          }
        />
      ) : (
        <div className="fb-card space-y-5 p-5">
          <CardHeader
            bordered
            title="Perfil comportamental aprendido"
            actions={
              <button
                type="button"
                onClick={handleResetProfile}
                className="fb-btn-danger-tint px-2.5 py-1.5 text-[12px]"
              >
                <RotateCcw className="h-3.5 w-3.5" />
                Resetar perfil
              </button>
            }
          />

          <Field label="Resumo da sua forma de falar">
            {(id) => (
              <textarea
                id={id}
                rows={2}
                value={profile.summary}
                onChange={(e) =>
                  updateProfile((p) => {
                    p.summary = e.target.value;
                  })
                }
                className="w-full px-3 py-2 text-[13px] leading-relaxed"
              />
            )}
          </Field>

          {/* Writing Mechanics */}
          <div className="grid gap-4 sm:grid-cols-3">
            <Field label="Tamanho médio">
              {(id) => (
                <Select<SellerStyleWritingMechanics['avgLength']>
                  id={id}
                  value={profile.writingMechanics.avgLength}
                  onChange={(v) =>
                    updateProfile((p) => {
                      p.writingMechanics.avgLength = v;
                    })
                  }
                  options={[
                    { value: 'very_short', label: 'Muito curto (1 frase)' },
                    { value: 'short', label: 'Curto (1–2 frases)' },
                    { value: 'medium', label: 'Médio (2–3 frases)' },
                  ]}
                />
              )}
            </Field>

            <Field label="Maiúsculas / minúsculas">
              {(id) => (
                <Select<SellerStyleWritingMechanics['capitalization']>
                  id={id}
                  value={profile.writingMechanics.capitalization}
                  onChange={(v) =>
                    updateProfile((p) => {
                      p.writingMechanics.capitalization = v;
                    })
                  }
                  options={[
                    { value: 'standard', label: 'Padrão' },
                    { value: 'relaxed_lowercase', label: 'Minúsculas descontraídas' },
                    { value: 'mixed', label: 'Misto informal' },
                  ]}
                />
              )}
            </Field>

            <Field label="Uso de emojis">
              {(id) => (
                <Select<SellerStyleWritingMechanics['emojiUsage']>
                  id={id}
                  value={profile.writingMechanics.emojiUsage}
                  onChange={(v) =>
                    updateProfile((p) => {
                      p.writingMechanics.emojiUsage = v;
                    })
                  }
                  options={[
                    { value: 'none', label: 'Não usa' },
                    { value: 'rare', label: 'Raro (máx. 1)' },
                    { value: 'moderate', label: 'Moderado (1–2)' },
                  ]}
                />
              )}
            </Field>

            <Field label="Pontuação e ritmo" className="sm:col-span-2">
              {(id) => (
                <input
                  id={id}
                  type="text"
                  value={profile.writingMechanics.punctuationStyle}
                  onChange={(e) =>
                    updateProfile((p) => {
                      p.writingMechanics.punctuationStyle = e.target.value;
                    })
                  }
                  placeholder="Ex: raramente usa ponto final, usa ! em saudações"
                  className="w-full px-3 py-2 text-[13px]"
                />
              )}
            </Field>

            <Field
              label="Emojis favoritos (vírgula)"
              disabled={profile.writingMechanics.emojiUsage === 'none'}
            >
              {(id) => (
                <input
                  id={id}
                  type="text"
                  disabled={profile.writingMechanics.emojiUsage === 'none'}
                  value={emojisDraft}
                  onChange={(e) => {
                    setEmojisDraft(e.target.value);
                    updateProfile((p) => {
                      p.writingMechanics.favoriteEmojis = parseCommaList(e.target.value);
                    });
                  }}
                  placeholder="👍, 🙏"
                  className="w-full px-3 py-2 text-[13px]"
                />
              )}
            </Field>
          </div>

          <Toggle
            checked={profile.writingMechanics.usesShortBursts}
            disabled={sl.splitMessagesMode !== 'auto_by_style'}
            onChange={(v) =>
              updateProfile((p) => {
                p.writingMechanics.usesShortBursts = v;
              })
            }
            label="Enviar em mensagens curtas separadas (2–3 bolhas)"
          />

          {/* Vocabulary */}
          <div className="grid gap-4 border-t border-fb-divider-subtle pt-4 sm:grid-cols-2">
            <Field label="Saudações típicas (vírgula)">
              {(id) => (
                <input
                  id={id}
                  type="text"
                  value={greetingsDraft}
                  onChange={(e) => {
                    setGreetingsDraft(e.target.value);
                    updateProfile((p) => {
                      p.greetings = parseCommaList(e.target.value);
                    });
                  }}
                  placeholder="Opa, Oi tudo bem, Fala!"
                  className="w-full px-3 py-2 text-[13px]"
                />
              )}
            </Field>

            <Field label="Fechamentos típicos (vírgula)">
              {(id) => (
                <input
                  id={id}
                  type="text"
                  value={closingsDraft}
                  onChange={(e) => {
                    setClosingsDraft(e.target.value);
                    updateProfile((p) => {
                      p.closings = parseCommaList(e.target.value);
                    });
                  }}
                  placeholder="Qualquer coisa só chamar, Valeu!"
                  className="w-full px-3 py-2 text-[13px]"
                />
              )}
            </Field>

            <Field label="Vocabulário e abreviações (vírgula)">
              {(id) => (
                <input
                  id={id}
                  type="text"
                  value={vocabDraft}
                  onChange={(e) => {
                    setVocabDraft(e.target.value);
                    updateProfile((p) => {
                      p.vocabularyAndSlang = parseCommaList(e.target.value);
                    });
                  }}
                  placeholder="vc, pra, tá, blz, fechou, show"
                  className="w-full px-3 py-2 text-[13px]"
                />
              )}
            </Field>

            <Field label="Expressões a evitar (vírgula)">
              {(id) => (
                <input
                  id={id}
                  type="text"
                  value={avoidDraft}
                  onChange={(e) => {
                    setAvoidDraft(e.target.value);
                    updateProfile((p) => {
                      p.avoidPhrases = parseCommaList(e.target.value);
                    });
                  }}
                  placeholder="Prezado, Fico à disposição, Atenciosamente"
                  className="w-full px-3 py-2 text-[13px]"
                />
              )}
            </Field>
          </div>

          {/* Situational Patterns */}
          <div className="space-y-3 border-t border-fb-divider-subtle pt-4">
            <h4 className="text-[13px] font-bold text-fb-primary">Padrões por situação</h4>
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label="Disponibilidade">
                {(id) => (
                  <input
                    id={id}
                    type="text"
                    value={profile.situationalPatterns.availability}
                    onChange={(e) =>
                      updateProfile((p) => {
                        p.situationalPatterns.availability = e.target.value;
                      })
                    }
                    placeholder="Como costuma confirmar se ainda está disponível"
                    className="w-full px-3 py-2 text-[13px]"
                  />
                )}
              </Field>

              <Field label="Negociação / desconto">
                {(id) => (
                  <input
                    id={id}
                    type="text"
                    value={profile.situationalPatterns.negotiation}
                    onChange={(e) =>
                      updateProfile((p) => {
                        p.situationalPatterns.negotiation = e.target.value;
                      })
                    }
                    placeholder="Como costuma responder pedidos de desconto"
                    className="w-full px-3 py-2 text-[13px]"
                  />
                )}
              </Field>

              <Field label="Retirada / localização">
                {(id) => (
                  <input
                    id={id}
                    type="text"
                    value={profile.situationalPatterns.pickupAndLocation}
                    onChange={(e) =>
                      updateProfile((p) => {
                        p.situationalPatterns.pickupAndLocation = e.target.value;
                      })
                    }
                    placeholder="Como passa o bairro e combina retirada"
                    className="w-full px-3 py-2 text-[13px]"
                  />
                )}
              </Field>

              <Field label="Entrega / envio">
                {(id) => (
                  <input
                    id={id}
                    type="text"
                    value={profile.situationalPatterns.delivery}
                    onChange={(e) =>
                      updateProfile((p) => {
                        p.situationalPatterns.delivery = e.target.value;
                      })
                    }
                    placeholder="Como explica Uber Flash, motoboy ou entrega"
                    className="w-full px-3 py-2 text-[13px]"
                  />
                )}
              </Field>

              <Field label="Agendamento" className="sm:col-span-2">
                {(id) => (
                  <input
                    id={id}
                    type="text"
                    value={profile.situationalPatterns.scheduling}
                    onChange={(e) =>
                      updateProfile((p) => {
                        p.situationalPatterns.scheduling = e.target.value;
                      })
                    }
                    placeholder="Como combina dia e horário com o comprador"
                    className="w-full px-3 py-2 text-[13px]"
                  />
                )}
              </Field>
            </div>
          </div>

          {/* Guidelines & Fixed Notes */}
          <div className="space-y-4 border-t border-fb-divider-subtle pt-4">
            <Field label="Diretrizes comportamentais (1 por linha)">
              {(id) => (
                <textarea
                  id={id}
                  rows={4}
                  value={guidelinesDraft}
                  onChange={(e) => {
                    setGuidelinesDraft(e.target.value);
                    updateProfile((p) => {
                      p.styleGuidelines = parseLineList(e.target.value);
                    });
                  }}
                  className="w-full px-3 py-2 text-[13px] leading-relaxed"
                />
              )}
            </Field>

            <Field label="Notas fixas do vendedor (preservadas nos re-estudos)">
              {(id) => (
                <textarea
                  id={id}
                  rows={2}
                  value={profile.customNotes}
                  onChange={(e) =>
                    updateProfile((p) => {
                      p.customNotes = e.target.value;
                    })
                  }
                  placeholder="Ex: Nunca chame o comprador de 'amigo' ou 'senhor'. Prefiro responder bem curto."
                  className="w-full px-3 py-2 text-[13px] leading-relaxed"
                />
              )}
            </Field>
          </div>

          {/* Few-shot Examples */}
          <div className="space-y-3 border-t border-fb-divider-subtle pt-4">
            <div className="flex items-center justify-between gap-2">
              <div>
                <h4 className="text-[13px] font-bold text-fb-primary">
                  Exemplos de referência ({profile.fewShotExamples.length})
                </h4>
                <p className="text-[12px] text-fb-secondary-text">
                  Usados só como referência de ritmo e jeito de escrever (nunca copiam preços ou
                  fatos).
                </p>
              </div>
              <button
                type="button"
                onClick={() =>
                  updateProfile((p) => {
                    p.fewShotExamples.push({
                      id: crypto.randomUUID(),
                      situation: 'atendimento',
                      buyerMessage: '',
                      sellerReply: '',
                    });
                  })
                }
                className="fb-btn-secondary px-2.5 py-1.5 text-[12px]"
              >
                <Plus className="h-3.5 w-3.5" />
                Adicionar
              </button>
            </div>

            {profile.fewShotExamples.length === 0 ? (
              <p className="text-[12px] text-fb-secondary-text">Nenhum exemplo de referência salvo.</p>
            ) : (
              <div className="space-y-2.5">
                {profile.fewShotExamples.map((ex, idx) => (
                  <div
                    key={ex.id}
                    className="space-y-2 rounded-lg border border-fb-divider-subtle bg-fb-surface-alt p-3"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <input
                        type="text"
                        value={ex.situation}
                        onChange={(e) =>
                          updateProfile((p) => {
                            if (p.fewShotExamples[idx]) {
                              p.fewShotExamples[idx].situation = e.target.value;
                            }
                          })
                        }
                        placeholder="Situação (ex: disponibilidade)"
                        className="w-48 px-2.5 py-1 text-[12px] font-semibold"
                      />
                      <button
                        type="button"
                        title="Remover exemplo"
                        aria-label={`Remover exemplo ${idx + 1}`}
                        onClick={() =>
                          updateProfile((p) => {
                            p.fewShotExamples = p.fewShotExamples.filter((item) => item.id !== ex.id);
                          })
                        }
                        className="fb-icon-circle-danger h-7 w-7"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>

                    <div className="grid gap-2 sm:grid-cols-2">
                      <input
                        type="text"
                        value={ex.buyerMessage}
                        onChange={(e) =>
                          updateProfile((p) => {
                            if (p.fewShotExamples[idx]) {
                              p.fewShotExamples[idx].buyerMessage = e.target.value;
                            }
                          })
                        }
                        placeholder="Comprador disse..."
                        className="w-full px-2.5 py-1.5 text-[13px]"
                      />
                      <input
                        type="text"
                        value={ex.sellerReply}
                        onChange={(e) =>
                          updateProfile((p) => {
                            if (p.fewShotExamples[idx]) {
                              p.fewShotExamples[idx].sellerReply = e.target.value;
                            }
                          })
                        }
                        placeholder="Você respondeu..."
                        className="w-full px-2.5 py-1.5 text-[13px]"
                      />
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* Card 3: Collected Samples & AI vs Seller Authorship Ledger */}
      <Collapsible
        title={`Amostras e autoria (${sl.samples.length} suas · ${aiOriginCount} da IA bloqueadas)`}
        open={samplesOpen}
        onToggle={() => setSamplesOpen((v) => !v)}
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="w-72 max-w-full">
            <SegmentedControl<'samples' | 'origins'>
              ariaLabel="Visualizar amostras ou autoria"
              size="sm"
              value={samplesTab}
              onChange={setSamplesTab}
              options={[
                { value: 'samples', label: `Amostras (${sl.samples.length})` },
                {
                  value: 'origins',
                  label: `IA vs Vendedor (${state.messageOrigins.length})`,
                },
              ]}
            />
          </div>

          {samplesTab === 'samples' ? (
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setAddingManual((v) => !v)}
                className="fb-btn-secondary px-3 py-1.5 text-[12px]"
              >
                <Plus className="h-3.5 w-3.5" />
                {addingManual ? 'Fechar formulário' : 'Exemplo manual'}
              </button>

              {sl.samples.length > 0 && (
                <button
                  type="button"
                  onClick={handleClearSamples}
                  className="fb-btn-danger-tint px-2.5 py-1.5 text-[12px]"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                  Limpar
                </button>
              )}
            </div>
          ) : (
            <span className="text-[12px] font-medium text-fb-secondary-text tabular-nums">
              {sellerOriginCount} suas · {aiOriginCount} da IA
            </span>
          )}
        </div>

        {samplesTab === 'samples' && addingManual && (
          <div className="space-y-3 rounded-lg border border-fb-divider-subtle bg-fb-surface-alt p-3.5">
            <Field label="Pergunta do comprador (opcional)">
              {(id) => (
                <input
                  id={id}
                  type="text"
                  value={manualBuyer}
                  onChange={(e) => setManualBuyer(e.target.value)}
                  placeholder="Ex: Oi, ainda tá disponível? Faz menor valor?"
                  className="w-full px-3 py-2 text-[13px]"
                />
              )}
            </Field>
            <Field label="Como você responderia na prática">
              {(id) => (
                <textarea
                  id={id}
                  rows={2}
                  value={manualSeller}
                  onChange={(e) => setManualSeller(e.target.value)}
                  placeholder="Ex: Opa, tá disponível sim! Esse já tá bem no limite mas se retirar hj consigo ver"
                  className="w-full px-3 py-2 text-[13px] leading-relaxed"
                />
              )}
            </Field>
            <div className="flex justify-end">
              <button
                type="button"
                disabled={!manualSeller.trim()}
                onClick={() => void handleAddManualSample()}
                className="fb-btn-primary px-3.5 py-1.5 text-[13px]"
              >
                Salvar amostra
              </button>
            </div>
          </div>
        )}

        {samplesTab === 'samples' ? (
          sl.samples.length === 0 ? (
            <p className="text-[13px] text-fb-secondary-text">
              Nenhuma amostra capturada ainda. Abra conversas no Facebook Marketplace Inbox ou
              clique em "Coletar do Inbox".
            </p>
          ) : (
            <>
              <div className="divide-y divide-fb-divider-subtle overflow-hidden rounded-lg border border-fb-divider-subtle bg-fb-surface-alt">
                {visibleSamples.map((s) => (
                  <div key={s.id} className="space-y-1.5 px-3.5 py-2.5">
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-2">
                        <Badge
                          tone={
                            s.source === 'review_edit'
                              ? 'green'
                              : s.source === 'manual'
                                ? 'blue'
                                : 'neutral'
                          }
                        >
                          {SOURCE_LABELS[s.source]}
                        </Badge>
                        {s.wasMultiBubble && (
                          <span className="text-[11px] text-fb-secondary-text">· msgs seguidas</span>
                        )}
                        <span className="text-[11px] text-fb-muted tabular-nums">
                          {new Date(s.capturedAt).toLocaleDateString('pt-BR')}
                        </span>
                      </div>
                      <button
                        type="button"
                        title="Excluir amostra"
                        aria-label="Excluir amostra"
                        onClick={() => handleDeleteSample(s.id)}
                        className="fb-icon-circle-danger h-7 w-7 shrink-0"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>

                    {s.buyerMessage && (
                      <p className="text-[12px] text-fb-secondary-text">
                        <span className="font-semibold text-fb-muted">Comprador:</span>{' '}
                        {s.buyerMessage}
                      </p>
                    )}
                    {s.originalAiDraft && (
                      <p className="text-[12px] text-fb-muted line-through">
                        <span className="font-semibold no-underline">IA sugeriu:</span>{' '}
                        {s.originalAiDraft}
                      </p>
                    )}
                    <p className="whitespace-pre-wrap text-[13px] text-fb-primary">
                      {s.sellerReply}
                    </p>
                  </div>
                ))}
              </div>

              {sl.samples.length > 20 && (
                <button
                  type="button"
                  onClick={() => setShowAllSamples((v) => !v)}
                  className="text-[13px] font-semibold text-fb-blue-text hover:underline"
                >
                  {showAllSamples
                    ? 'Mostrar menos'
                    : `Mostrar todas as ${sl.samples.length} amostras`}
                </button>
              )}
            </>
          )
        ) : state.messageOrigins.length === 0 ? (
          <p className="text-[13px] text-fb-secondary-text">
            Nenhum registro de autoria salvo ainda. Assim que a IA ou você responderem no
            Marketplace, cada mensagem aparecerá aqui classificada.
          </p>
        ) : (
          <>
            <div className="divide-y divide-fb-divider-subtle overflow-hidden rounded-lg border border-fb-divider-subtle bg-fb-surface-alt">
              {visibleOrigins.map((rec) => (
                <div key={rec.id} className="space-y-1 px-3.5 py-2.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <Badge tone={rec.usedForStyle ? 'green' : 'amber'}>
                        {ORIGIN_AUTHOR_LABELS[rec.author]}
                      </Badge>
                      <span className="text-[11px] text-fb-secondary-text">
                        {rec.usedForStyle ? 'Usada p/ estudo' : 'Bloqueada p/ estudo'}
                      </span>
                      {rec.buyerName && (
                        <span className="text-[11px] text-fb-muted">· {rec.buyerName}</span>
                      )}
                    </div>
                    <span className="text-[11px] text-fb-muted tabular-nums">
                      {new Date(rec.timestamp).toLocaleString('pt-BR', {
                        day: '2-digit',
                        month: '2-digit',
                        hour: '2-digit',
                        minute: '2-digit',
                      })}
                    </span>
                  </div>
                  <p className="whitespace-pre-wrap text-[13px] text-fb-primary">
                    {rec.textPreview}
                  </p>
                </div>
              ))}
            </div>

            {state.messageOrigins.length > 25 && (
              <button
                type="button"
                onClick={() => setShowAllSamples((v) => !v)}
                className="text-[13px] font-semibold text-fb-blue-text hover:underline"
              >
                {showAllSamples
                  ? 'Mostrar menos'
                  : `Mostrar todos os ${state.messageOrigins.length} registros`}
              </button>
            )}
          </>
        )}
      </Collapsible>
    </section>
  );
}
