import type {
  AutomationRules,
  ChatMessage,
  ExtensionStorageState,
  ProductItem,
  ThreadSnapshot,
} from '../shared/types';
import { extractListingId } from './productMatcher';
import {
  buildExtensionSentKey,
  isAiOriginatedTextOrLines,
  normalizeForStyleHash,
} from './styleCollector';

const OTHER_PARTY_SELLER_REPLY_PATTERNS = [
  /^\s*(?:oi|ol[aá]|opa|bom\s+dia|boa\s+tarde|boa\s+noite)[\s,!.]*(?:sim[\s,!.]*)?(?:ainda\s+)?(?:est[aá]|t[aá])\s+dispon[ií]vel\s+sim\b/i,
  /^\s*(?:sim[\s,!.]*)?(?:ainda\s+)?(?:est[aá]|t[aá])\s+dispon[ií]vel\s+sim\b/i,
  /\bsim\s*,?\s*ainda\s+(?:est[aá]|t[aá])\s+dispon[ií]vel\b/i,
  /\b(?:j[aá]\s+foi\s+vendid[oa]|j[aá]\s+vendi|acabei\s+de\s+vender|vendid[oa]\s+j[aá])\b/i,
  /\bs[oó]\s+retirada\b|\bn[aã]o\s+fa[cç]o\s+entrega\b/i,
];

/**
 * Heurística defensiva usada APENAS quando o DOM não confirma se o usuário é vendedor ou comprador.
 * Detecta respostas inequívocas de vendedor vindas da outra pessoa (ex.: "está disponível sim", "já vendi").
 */
export function hasOtherPartySellerIndicator(messages: ChatMessage[]): boolean {
  for (const msg of messages) {
    if (msg.role !== 'buyer') continue;
    const text = msg.text.replace(/\s+/g, ' ').trim();
    if (!text) continue;
    if (OTHER_PARTY_SELLER_REPLY_PATTERNS.some((rx) => rx.test(text))) {
      return true;
    }
  }
  return false;
}

function isOwnedListingId(products: ProductItem[], listingId?: string): boolean {
  if (!listingId) return false;
  return products.some((p) => extractListingId(p.listingUrlOrId) === listingId);
}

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

  // Verifica nas 4 camadas de autoria da IA (texto inteiro e bolhas individuais)
  if (
    isAiOriginatedTextOrLines({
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

  if (snapshot.marketplaceRole === 'buyer') {
    return {
      eligible: false,
      skipReason: `Conversa no modo compra (você é o comprador, não o vendedor)${
        snapshot.marketplaceRoleSignal ? ` · ${snapshot.marketplaceRoleSignal}` : ''
      }.`,
    };
  }

  if (snapshot.marketplaceRoleSignal?.startsWith('role_conflict:')) {
    return {
      eligible: false,
      skipReason: `Papel ambíguo entre vendedor e comprador (${snapshot.marketplaceRoleSignal}); bloqueado por segurança.`,
    };
  }

  if (
    snapshot.marketplaceRole !== 'seller' &&
    !isOwnedListingId(state.products, snapshot.listingId) &&
    hasOtherPartySellerIndicator(snapshot.messages)
  ) {
    return {
      eligible: false,
      skipReason:
        'Papel não confirmado no DOM e outra pessoa respondeu como vendedor; bloqueado por segurança.',
    };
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
