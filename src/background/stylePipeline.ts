import { getActiveModelName, isProviderConfigured } from '../core/ai/provider';
import { hasMeaningfulStyleProfile, studySellerStyleWithAI } from '../core/ai/styleAnalyzer';
import {
  createMessageOriginRecord,
  createSampleFromReviewEdit,
  extractSellerSamplesFromSnapshot,
  filterOutAiSamples,
  mergeStyleSamples,
  upsertMessageOrigins,
} from '../core/styleCollector';
import type { StudyStyleResponseData } from '../shared/messages';
import { appendLog, loadState, updateState } from '../shared/storage';
import type {
  ExtensionStorageState,
  ReviewQueueItem,
  ThreadSnapshot,
} from '../shared/types';

export const AUTO_STUDY_COOLDOWN_MS = 15 * 60 * 1000; // 15 min entre re-estudos automáticos
export const FIRST_STUDY_RETRY_COOLDOWN_MS = 5 * 60 * 1000; // 5 min se 1º estudo falhar
export const MIN_MANUAL_STUDY_SAMPLES = 3;

let inFlightStyleStudy = false;

export function shouldTriggerAutoStyleStudy(
  state: ExtensionStorageState,
  now = Date.now(),
  inFlight = inFlightStyleStudy
): boolean {
  if (inFlight) return false;
  const sl = state.styleLearning;
  if (!sl.autoStudyEnabled) return false;
  if (sl.scanStatus.running) return false;
  if (!isProviderConfigured(state.provider)) return false;

  const hasProfile = hasMeaningfulStyleProfile(sl.profile);
  if (!hasProfile) {
    const minFirst = Math.max(3, sl.minSamplesForFirstStudy || 5);
    if (sl.samples.length < minFirst) return false;
    if (
      sl.lastAutoStudyAttemptAt &&
      now - sl.lastAutoStudyAttemptAt < FIRST_STUDY_RETRY_COOLDOWN_MS
    ) {
      return false;
    }
    return true;
  }

  const batchSize = Math.max(2, sl.reStudyEveryNSamples || 8);
  if (sl.newSamplesSinceLastStudy < batchSize) return false;
  if (sl.lastAutoStudyAttemptAt && now - sl.lastAutoStudyAttemptAt < AUTO_STUDY_COOLDOWN_MS) {
    return false;
  }
  return true;
}

export async function observeSnapshotForStyle(
  snapshot: ThreadSnapshot,
  source: 'passive_chat' | 'inbox_scan'
): Promise<number> {
  const state = await loadState();
  if (source === 'passive_chat' && !state.styleLearning.autoCaptureEnabled) {
    return 0;
  }

  const incoming = extractSellerSamplesFromSnapshot(
    snapshot,
    state.extensionSentHashes,
    source,
    Date.now(),
    state.messageOrigins
  );
  if (incoming.length === 0) return 0;

  let addedCount = 0;
  await updateState((draft) => {
    // Revalida contra o estado mais recente dentro da transação (garante visão de pré-gravações da IA)
    const safeIncoming = filterOutAiSamples(
      incoming,
      draft.extensionSentHashes,
      draft.messageOrigins
    );
    if (safeIncoming.length === 0) return;

    const merged = mergeStyleSamples(draft.styleLearning.samples, safeIncoming);
    addedCount = merged.addedCount;
    draft.styleLearning.samples = merged.samples;

    // Salva explicitamente no registro de autoria que essas mensagens foram do vendedor real
    const sellerOrigins = safeIncoming.map((s) =>
      createMessageOriginRecord({
        threadId: snapshot.threadId,
        buyerName: snapshot.buyerName,
        listingTitle: snapshot.listingTitle,
        author: 'seller_manual',
        text: s.sellerReply,
        timestamp: s.capturedAt,
      })
    );
    draft.messageOrigins = upsertMessageOrigins(draft.messageOrigins, sellerOrigins);

    if (addedCount > 0) {
      draft.styleLearning.newSamplesSinceLastStudy += addedCount;
      if (source === 'inbox_scan') {
        draft.styleLearning.scanStatus.capturedSamples += addedCount;
      }
    }
  });

  // Durante varredura em lote, deixamos o estudo disparar uma única vez ao terminar
  if (addedCount > 0 && source !== 'inbox_scan') {
    void maybeTriggerAutoStyleStudy();
  }

  return addedCount;
}

export async function recordReviewEditSample(
  item: Pick<ReviewQueueItem, 'threadId' | 'buyerName' | 'listingTitle' | 'lastBuyerMessage' | 'suggestedReply'>,
  editedText: string
): Promise<boolean> {
  const sample = createSampleFromReviewEdit(item, editedText);
  if (!sample) return false;

  let added = false;
  await updateState((draft) => {
    if (!draft.styleLearning.autoCaptureEnabled) return;
    const merged = mergeStyleSamples(draft.styleLearning.samples, [sample]);
    draft.styleLearning.samples = merged.samples;
    if (merged.addedCount > 0) {
      added = true;
      draft.styleLearning.newSamplesSinceLastStudy += merged.addedCount;
      appendLog(draft, {
        level: 'info',
        type: 'system',
        threadId: item.threadId,
        buyerName: item.buyerName,
        listingTitle: item.listingTitle,
        summary: 'Sua edição no rascunho foi salva para refinar o estilo da IA.',
      });
    }
  });

  if (added) {
    void maybeTriggerAutoStyleStudy();
  }
  return added;
}

export async function maybeTriggerAutoStyleStudy(): Promise<void> {
  const state = await loadState();
  if (!shouldTriggerAutoStyleStudy(state)) return;

  try {
    await runSellerStyleStudy('auto', false);
  } catch {
    // Erros de estudo automático já são registrados em activityLogs dentro de runSellerStyleStudy
  }
}

export async function runSellerStyleStudy(
  trigger: 'auto' | 'manual',
  force = false
): Promise<StudyStyleResponseData> {
  if (inFlightStyleStudy) {
    throw new Error('Já existe um estudo de estilo em andamento. Aguarde concluir.');
  }

  const state = await loadState();
  if (!isProviderConfigured(state.provider)) {
    throw new Error('Nenhum provedor de IA configurado. Conecte o OpenRouter ou Google Gemini primeiro.');
  }

  // Purga defensiva antes de estudar: garante que nenhuma mensagem da própria IA entre no prompt de estudo
  const samples = filterOutAiSamples(
    state.styleLearning.samples,
    state.extensionSentHashes,
    state.messageOrigins
  );
  if (samples.length !== state.styleLearning.samples.length) {
    await updateState((draft) => {
      draft.styleLearning.samples = filterOutAiSamples(
        draft.styleLearning.samples,
        draft.extensionSentHashes,
        draft.messageOrigins
      );
    });
  }

  const minRequired = force ? 1 : MIN_MANUAL_STUDY_SAMPLES;
  if (samples.length < minRequired) {
    throw new Error(
      `Colete pelo menos ${minRequired} mensagens reais suas antes de estudar o estilo (atual: ${samples.length}).`
    );
  }

  inFlightStyleStudy = true;
  const activeProvider = state.provider.activeProvider;
  const activeModel = getActiveModelName(state.provider);
  const started = performance.now();

  if (trigger === 'auto') {
    await updateState((draft) => {
      draft.styleLearning.lastAutoStudyAttemptAt = Date.now();
    });
  }

  try {
    const result = await studySellerStyleWithAI(
      state.provider,
      samples,
      state.sellerProfile,
      state.styleLearning.profile,
      activeModel
    );
    const latencyMs = Math.round(performance.now() - started);

    await updateState((draft) => {
      // Preserva customNotes mais recentes caso o usuário tenha editado durante a chamada
      const latestNotes = draft.styleLearning.profile?.customNotes ?? result.profile.customNotes;
      draft.styleLearning.profile = {
        ...result.profile,
        customNotes: latestNotes,
      };
      draft.styleLearning.newSamplesSinceLastStudy = 0;
      appendLog(draft, {
        level: 'success',
        type: 'system',
        provider: activeProvider,
        model: activeModel,
        tokensUsed: result.usage?.totalTokens,
        latencyMs,
        summary:
          trigger === 'auto'
            ? `Estilo do vendedor atualizado automaticamente pela IA (${result.analyzedSamples} amostras)`
            : `Estilo do vendedor estudado pela IA (${result.analyzedSamples} amostras)`,
        detail: result.profile.summary || 'Perfil comportamental salvo.',
      });
    });

    return {
      profile: result.profile,
      analyzedSamples: result.analyzedSamples,
      latencyMs,
      model: activeModel,
      tokensUsed: result.usage?.totalTokens,
    };
  } catch (err) {
    const latencyMs = Math.round(performance.now() - started);
    const errMsg = err instanceof Error ? err.message : 'Erro ao estudar estilo do vendedor.';
    await updateState((draft) => {
      appendLog(draft, {
        level: 'error',
        type: 'error',
        provider: activeProvider,
        model: activeModel,
        latencyMs,
        summary:
          trigger === 'auto'
            ? 'Falha no estudo automático de estilo do vendedor'
            : 'Falha ao estudar estilo do vendedor',
        detail: errMsg,
      });
    });
    throw err;
  } finally {
    inFlightStyleStudy = false;
  }
}
