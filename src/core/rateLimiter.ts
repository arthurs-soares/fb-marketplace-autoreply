import type {
  AutomationRules,
  ExtensionStorageState,
  ThreadSnapshot,
} from '../shared/types';
import {
  buildExtensionSentKey,
  isAiOriginatedMessage,
  normalizeForStyleHash,
} from './styleCollector';

export interface EligibilityCheckResult {
  eligible: boolean;
  skipReason?: string;
  markHumanTakeover?: boolean;
  clearFalsePause?: boolean;
}

function parseTimeToMinutes(hhmm: string): number | null {
  const match = hhmm.trim().match(/^(\d{1,2}):(\d{2})$/);
  if (!match) return null;
  const h = Number(match[1]);
  const m = Number(match[2]);
  if (h < 0 || h > 23 || m < 0 || m > 59) return null;
  return h * 60 + m;
}

export function isWithinActiveHours(rules: AutomationRules, now = Date.now()): boolean {
  if (!rules.activeHoursEnabled) return true;
  const start = parseTimeToMinutes(rules.activeHoursStart);
  const end = parseTimeToMinutes(rules.activeHoursEnd);
  if (start === null || end === null || start === end) return true;

  const d = new Date(now);
  const current = d.getHours() * 60 + d.getMinutes();

  if (start < end) {
    return current >= start && current <= end;
  }
  // Faixa que atravessa meia-noite (ex.: 20:00 até 02:00)
  return current >= start || current <= end;
}

function isLastSellerMessageFromExtension(
  state: ExtensionStorageState,
  snapshot: ThreadSnapshot
): boolean {
  const threadState = state.threadStates[snapshot.threadId];
  if (
    threadState?.lastExtensionSentHash &&
    snapshot.lastSellerMessageHash &&
    snapshot.lastSellerMessageHash === threadState.lastExtensionSentHash
  ) {
    return true;
  }

  const lastSellerMsg = [...snapshot.messages].reverse().find((m) => m.role === 'seller');
  const rawSellerText = lastSellerMsg?.text?.trim() ?? '';
  if (!rawSellerText) return false;

  const normSeller = normalizeForStyleHash(rawSellerText);
  const normLastExt = normalizeForStyleHash(threadState?.lastExtensionSentText ?? '');
  if (normSeller && normLastExt && normSeller === normLastExt) {
    return true;
  }

  // Verifica nas 4 camadas de autoria da IA (inclui múltiplas bolhas combinadas ou separadas)
  if (
    isAiOriginatedMessage({
      threadId: snapshot.threadId,
      buyerName: snapshot.buyerName,
      listingTitle: snapshot.listingTitle,
      text: rawSellerText,
      extensionSentHashes: state.extensionSentHashes,
      messageOrigins: state.messageOrigins,
    })
  ) {
    return true;
  }

  const lines = rawSellerText
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean);
  if (
    lines.length > 0 &&
    lines.every((line) =>
      isAiOriginatedMessage({
        threadId: snapshot.threadId,
        buyerName: snapshot.buyerName,
        listingTitle: snapshot.listingTitle,
        text: line,
        extensionSentHashes: state.extensionSentHashes,
        messageOrigins: state.messageOrigins,
      })
    )
  ) {
    return true;
  }

  // Se o DOM agrupou várias bolhas da extensão e só parte delas correspondeu em extensionSentHashes
  if (threadState?.lastExtensionSentText) {
    const extLines = threadState.lastExtensionSentText
      .split('\n')
      .map((l) => normalizeForStyleHash(l))
      .filter(Boolean);
    if (extLines.length > 0 && lines.every((l) => extLines.includes(normalizeForStyleHash(l)))) {
      return true;
    }
  }

  if (state.extensionSentHashes[buildExtensionSentKey(snapshot.threadId, rawSellerText)]) {
    return true;
  }

  return false;
}

export function checkThreadEligibility(
  state: ExtensionStorageState,
  snapshot: ThreadSnapshot,
  now = Date.now()
): EligibilityCheckResult {
  const { rules } = state;

  if (!rules.enabled) {
    return { eligible: false, skipReason: 'Automação está pausada.' };
  }

  const threadState = state.threadStates[snapshot.threadId];
  if (threadState?.aiDisabled) {
    return {
      eligible: false,
      skipReason: 'IA desligada manualmente nesta conversa.',
    };
  }

  if (!snapshot.isMarketplace) {
    return { eligible: false, skipReason: 'Conversa não confirmada como Facebook Marketplace.' };
  }

  if (!isWithinActiveHours(rules, now)) {
    return {
      eligible: false,
      skipReason: `Fora do horário ativo (${rules.activeHoursStart}–${rules.activeHoursEnd}).`,
    };
  }

  if (snapshot.lastMessageRole !== 'buyer') {
    return { eligible: false, skipReason: 'Última mensagem não é do comprador.' };
  }

  if (!snapshot.lastBuyerMessageHash) {
    return { eligible: false, skipReason: 'Sem mensagem válida do comprador para processar.' };
  }

  if (state.processedHashes[snapshot.lastBuyerMessageHash]) {
    return { eligible: false, skipReason: 'Mensagem já processada anteriormente.' };
  }

  // Janela mínima de estabilização pós-envio na mesma conversa (evita reenvio enquanto DOM renderiza a bolha)
  if (threadState?.lastAutoReplyAt && now - threadState.lastAutoReplyAt < 10_000) {
    return {
      eligible: false,
      skipReason: 'Aguardando estabilização após envio recente nesta conversa.',
    };
  }

  let clearFalsePause = false;

  // Verifica se conversa está pausada por Handoff Humano (auto-cura pausas falsas causadas por bolhas da própria IA)
  if (threadState?.humanPausedUntil && now < threadState.humanPausedUntil) {
    if (
      threadState.lastExtensionSentText &&
      isLastSellerMessageFromExtension(state, snapshot)
    ) {
      clearFalsePause = true;
    } else {
      return {
        eligible: false,
        skipReason: 'Conversa pausada porque você assumiu manualmente.',
      };
    }
  }

  // Detecta se o vendedor respondeu manualmente após a última ação da extensão
  if (
    rules.pauseOnHumanTakeover &&
    threadState?.lastExtensionSentHash &&
    snapshot.lastSellerMessageHash &&
    snapshot.lastSellerMessageHash !== threadState.lastExtensionSentHash &&
    !isLastSellerMessageFromExtension(state, snapshot)
  ) {
    return {
      eligible: false,
      skipReason: 'Resposta manual do vendedor detectada; ativando pausa de Handoff Humano.',
      markHumanTakeover: true,
    };
  }

  // Verifica cooldown global entre envios automáticos (apenas quando modo automático ativo)
  if (
    rules.mode === 'auto_with_triage' &&
    state.watchdog.globalLastSentAt !== null
  ) {
    const elapsedSec = (now - state.watchdog.globalLastSentAt) / 1000;
    if (elapsedSec < rules.globalCooldownSeconds) {
      return {
        eligible: false,
        skipReason: `Aguardando cooldown global (${Math.ceil(rules.globalCooldownSeconds - elapsedSec)}s).`,
      };
    }
  }

  return { eligible: true, clearFalsePause };
}
