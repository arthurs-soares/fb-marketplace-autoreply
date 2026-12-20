import { describe, expect, it } from 'vitest';
import { checkThreadEligibility, isWithinActiveHours } from '../core/rateLimiter';
import { buildExtensionSentKey, createMessageOriginRecord } from '../core/styleCollector';
import { createDefaultState } from '../shared/defaults';
import type { ThreadSnapshot } from '../shared/types';

function makeSnapshot(overrides: Partial<ThreadSnapshot> = {}): ThreadSnapshot {
  return {
    threadId: 't_100',
    threadUrl: 'https://www.facebook.com/marketplace/inbox',
    isMarketplace: true,
    marketplaceSignal: 'marketplace_inbox_url',
    listingTitle: 'iPhone 13',
    buyerName: 'Lucas',
    messages: [{ role: 'buyer', text: 'Oi, ainda disponível?' }],
    lastBuyerMessageText: 'Oi, ainda disponível?',
    lastBuyerMessageHash: 'hash_buyer_1',
    lastBuyerHasOnlyMedia: false,
    lastMessageRole: 'buyer',
    capturedAt: Date.now(),
    ...overrides,
  };
}

describe('rateLimiter', () => {
  it('valida janela de horário normal e atravessando meia-noite', () => {
    const state = createDefaultState();
    state.rules.activeHoursEnabled = true;
    state.rules.activeHoursStart = '08:00';
    state.rules.activeHoursEnd = '22:00';

    const at14h = new Date(2026, 5, 10, 14, 0).getTime();
    const at23h = new Date(2026, 5, 10, 23, 0).getTime();
    expect(isWithinActiveHours(state.rules, at14h)).toBe(true);
    expect(isWithinActiveHours(state.rules, at23h)).toBe(false);

    // Faixa cruzando meia-noite (20:00 -> 02:00)
    state.rules.activeHoursStart = '20:00';
    state.rules.activeHoursEnd = '02:00';
    const at01h = new Date(2026, 5, 10, 1, 0).getTime();
    expect(isWithinActiveHours(state.rules, at23h)).toBe(true);
    expect(isWithinActiveHours(state.rules, at01h)).toBe(true);
    expect(isWithinActiveHours(state.rules, at14h)).toBe(false);
  });

  it('detecta deduplicação, cooldown global e Handoff Humano', () => {
    const state = createDefaultState();
    state.rules.enabled = true;
    state.rules.mode = 'auto_with_triage';
    state.rules.globalCooldownSeconds = 30;

    const now = 1_000_000;
    const snap = makeSnapshot();

    expect(checkThreadEligibility(state, snap, now).eligible).toBe(true);

    // Deduplicação
    state.processedHashes[snap.lastBuyerMessageHash] = now - 5000;
    expect(checkThreadEligibility(state, snap, now).eligible).toBe(false);
    delete state.processedHashes[snap.lastBuyerMessageHash];

    // Cooldown global
    state.watchdog.globalLastSentAt = now - 10_000;
    expect(checkThreadEligibility(state, snap, now).eligible).toBe(false);
    state.watchdog.globalLastSentAt = now - 40_000;
    expect(checkThreadEligibility(state, snap, now).eligible).toBe(true);

    // Handoff humano: extensão enviou hash_ext_1, mas agora última msg do vendedor é hash_manual_2
    state.threadStates['t_100'] = {
      threadId: 't_100',
      autoReplyCount: 1,
      lastExtensionSentHash: 'hash_ext_1',
      lastUpdatedAt: now - 50_000,
    };
    const manualSnap = makeSnapshot({
      lastSellerMessageHash: 'hash_manual_2',
      lastBuyerMessageHash: 'hash_buyer_2',
    });
    const res = checkThreadEligibility(state, manualSnap, now);
    expect(res.eligible).toBe(false);
    expect(res.markHumanTakeover).toBe(true);

    // Janela de estabilização pós-envio na mesma thread (10s)
    state.threadStates['t_100'] = {
      threadId: 't_100',
      autoReplyCount: 1,
      lastAutoReplyAt: now - 3000,
      lastUpdatedAt: now - 3000,
    };
    const stabilized = checkThreadEligibility(state, makeSnapshot({ lastBuyerMessageHash: 'h_new' }), now);
    expect(stabilized.eligible).toBe(false);
    expect(stabilized.skipReason).toMatch(/estabilização/i);
  });

  it('não ativa pausa falsa quando o DOM agrupa bolhas da IA ou altera espaços/aspas e auto-cura pausas falsas', () => {
    const state = createDefaultState();
    state.rules.enabled = true;
    state.rules.mode = 'auto_with_triage';

    const now = 2_000_000;
    const bubble1 = 'opa, tá disponível sim!';
    const bubble2 = 'fica aqui em Pinheiros';
    const combined = `${bubble1}\n${bubble2}`;

    state.extensionSentHashes[buildExtensionSentKey('t_200', bubble1)] = now - 60_000;
    state.extensionSentHashes[buildExtensionSentKey('t_200', bubble2)] = now - 60_000;
    state.extensionSentHashes[buildExtensionSentKey('t_200', combined)] = now - 60_000;
    state.messageOrigins.push(
      createMessageOriginRecord({
        threadId: 't_200',
        author: 'ai_auto',
        text: combined,
        timestamp: now - 60_000,
      })
    );

    // lastExtensionSentHash tem só a última bolha, mas DOM agrupou as 2 bolhas com espaços extras
    state.threadStates['t_200'] = {
      threadId: 't_200',
      autoReplyCount: 1,
      lastAutoReplyAt: now - 60_000,
      lastExtensionSentHash: buildExtensionSentKey('t_200', bubble2),
      lastExtensionSentText: combined,
      lastUpdatedAt: now - 60_000,
    };

    const groupedSnap = makeSnapshot({
      threadId: 't_200',
      lastBuyerMessageHash: 'buyer_msg_2',
      messages: [
        { role: 'seller', text: `${bubble1}\n  ${bubble2} ` },
        { role: 'buyer', text: 'qual horário posso buscar?' },
      ],
      lastSellerMessageHash: buildExtensionSentKey('t_200', `${bubble1}\n  ${bubble2} `),
    });

    const res = checkThreadEligibility(state, groupedSnap, now);
    expect(res.eligible).toBe(true);
    expect(res.markHumanTakeover).toBeUndefined();

    // Mesmo se uma pausa falsa anterior estava gravada, auto-cura quando a última msg do vendedor é da IA
    state.threadStates['t_200'].humanPausedUntil = now + 3600_000;
    const healed = checkThreadEligibility(state, groupedSnap, now);
    expect(healed.eligible).toBe(true);
    expect(healed.clearFalsePause).toBe(true);

    // Se o vendedor realmente mandou outra mensagem manualmente, mantém bloqueado
    const realManualSnap = makeSnapshot({
      threadId: 't_200',
      lastBuyerMessageHash: 'buyer_msg_3',
      messages: [
        { role: 'seller', text: 'vou confirmar aqui em casa e já te aviso' },
        { role: 'buyer', text: 'beleza fico no aguardo' },
      ],
      lastSellerMessageHash: buildExtensionSentKey(
        't_200',
        'vou confirmar aqui em casa e já te aviso'
      ),
    });
    const manualRes = checkThreadEligibility(state, realManualSnap, now);
    expect(manualRes.eligible).toBe(false);
    expect(manualRes.skipReason).toMatch(/assumiu manualmente/i);
  });

  it('bloqueia conversa quando IA é desligada manualmente (aiDisabled) mesmo com última msg da IA', () => {
    const state = createDefaultState();
    state.rules.enabled = true;
    state.rules.mode = 'auto_with_triage';

    const now = 3_000_000;
    const snap = makeSnapshot({ threadId: 't_disabled' });

    state.threadStates['t_disabled'] = {
      threadId: 't_disabled',
      autoReplyCount: 1,
      aiDisabled: true,
      humanPausedUntil: now + 3600_000,
      lastExtensionSentText: 'ok',
      lastUpdatedAt: now - 10_000,
    };

    const res = checkThreadEligibility(state, snap, now);
    expect(res.eligible).toBe(false);
    expect(res.clearFalsePause).toBeUndefined();
    expect(res.skipReason).toMatch(/desligada manualmente/i);

    state.threadStates['t_disabled'].aiDisabled = false;
    state.threadStates['t_disabled'].humanPausedUntil = undefined;
    expect(checkThreadEligibility(state, snap, now).eligible).toBe(true);
  });

  it('bloqueia conversas no modo compra, conflito de papel e resposta típica de vendedor quando papel é indefinido', () => {
    const state = createDefaultState();
    state.rules.enabled = true;
    state.rules.mode = 'auto_with_triage';
    const now = 4_000_000;

    // 1. Modo compra confirmado pelo DOM
    const buyerSnap = makeSnapshot({
      marketplaceRole: 'buyer',
      marketplaceRoleSignal: 'buyer_control:ver vendedor',
    });
    const buyerRes = checkThreadEligibility(state, buyerSnap, now);
    expect(buyerRes.eligible).toBe(false);
    expect(buyerRes.skipReason).toMatch(/modo compra/i);

    // 2. Conflito de papel
    const conflictSnap = makeSnapshot({
      marketplaceRole: 'unknown',
      marketplaceRoleSignal: 'role_conflict:buyer_control:ver vendedor|seller_control:ver comprador',
    });
    const conflictRes = checkThreadEligibility(state, conflictSnap, now);
    expect(conflictRes.eligible).toBe(false);
    expect(conflictRes.skipReason).toMatch(/ambíguo/i);

    // 3. Papel desconhecido + outra pessoa respondeu "está disponível sim" (caso do print)
    const unknownSellerReplySnap = makeSnapshot({
      marketplaceRole: 'unknown',
      marketplaceRoleSignal: 'role_unknown',
      listingId: '888777666555',
      messages: [
        { role: 'seller', text: 'Boa noite, está disponível sim' },
        { role: 'buyer', text: 'boa noite' },
        { role: 'buyer', text: 'está disponível sim' },
      ],
      lastBuyerMessageText: 'boa noite\nestá disponível sim',
    });
    const unknownRes = checkThreadEligibility(state, unknownSellerReplySnap, now);
    expect(unknownRes.eligible).toBe(false);
    expect(unknownRes.skipReason).toMatch(/respondeu como vendedor/i);

    // 4. Papel desconhecido, mas listingId pertence ao catálogo do vendedor -> libera
    state.products.push({
      id: 'prod_1',
      title: 'Kit Panelas',
      listingUrlOrId: 'https://www.facebook.com/marketplace/item/888777666555/',
      matchKeywords: [],
      status: 'available',
      minPricePolicy: 'never_reveal_auto',
      description: '',
      pickupOverride: '',
      deliveryOverride: '',
      faqs: [],
      updatedAt: now,
    });
    expect(checkThreadEligibility(state, unknownSellerReplySnap, now).eligible).toBe(true);

    // 5. Papel vendedor confirmado pelo DOM -> sempre libera mesmo sem cadastro
    const sellerSnap = makeSnapshot({
      marketplaceRole: 'seller',
      marketplaceRoleSignal: 'seller_control:ver comprador',
      listingId: '111222333444',
      messages: [{ role: 'buyer', text: 'sim, ainda está disponível?' }],
    });
    expect(checkThreadEligibility(state, sellerSnap, now).eligible).toBe(true);
  });
});
