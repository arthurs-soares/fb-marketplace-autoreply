import { describe, expect, it } from 'vitest';
import {
  buildExtensionSentKey,
  createManualStyleSample,
  createMessageOriginRecord,
  createSampleFromReviewEdit,
  extractSellerSamplesFromSnapshot,
  filterOutAiSamples,
  isAiOriginatedMessage,
  mergeStyleSamples,
  sanitizeStyleText,
  upsertMessageOrigins,
} from '../core/styleCollector';
import type { ThreadSnapshot } from '../shared/types';

function makeSnapshot(messages: ThreadSnapshot['messages']): ThreadSnapshot {
  return {
    threadId: 'thread_abc',
    threadUrl: 'https://www.facebook.com/marketplace/inbox',
    isMarketplace: true,
    marketplaceSignal: 'url:marketplace_inbox',
    listingTitle: 'Mouse Attack Shark X8 Plus',
    buyerName: 'João',
    messages,
    lastBuyerMessageText: '',
    lastBuyerMessageHash: '',
    lastBuyerHasOnlyMedia: false,
    lastMessageRole: messages[messages.length - 1]?.role ?? 'unknown',
    capturedAt: 1000,
  };
}

describe('styleCollector', () => {
  it('mascara CPF, telefone/WhatsApp, e-mail, CEP, URL e chave Pix UUID', () => {
    const raw =
      'Opa! Meu zap é (11) 98765-4321, cpf 123.456.789-00, cep 04101-300, email teste@gmail.com, pix 550e8400-e29b-41d4-a716-446655440000 e link https://wa.me/5511987654321';
    const clean = sanitizeStyleText(raw);

    expect(clean).not.toContain('98765-4321');
    expect(clean).not.toContain('123.456.789-00');
    expect(clean).not.toContain('04101-300');
    expect(clean).not.toContain('teste@gmail.com');
    expect(clean).not.toContain('550e8400-e29b-41d4-a716-446655440000');
    expect(clean).not.toContain('https://wa.me');
    expect(clean).toContain('[TELEFONE]');
    expect(clean).toContain('[CPF]');
    expect(clean).toContain('[CEP]');
    expect(clean).toContain('[EMAIL]');
    expect(clean).toContain('[CHAVE_PIX]');
    expect(clean).toContain('[LINK]');
  });

  it('filtra mensagens enviadas pela própria extensão (anti-loop) e captura apenas respostas humanas reais', () => {
    const aiReply = 'Olá! Sim, o produto ainda está disponível para retirada.';
    const extensionSentHashes: Record<string, number> = {
      [buildExtensionSentKey('thread_abc', aiReply)]: 500,
    };

    const snapshot = makeSnapshot([
      { role: 'buyer', text: 'Oi, ainda tá disponível?' },
      { role: 'seller', text: aiReply }, // deve ser ignorada!
      { role: 'buyer', text: 'Faz por 200 hoje?' },
      { role: 'seller', text: 'opa, nesse valor fica puxado' },
      { role: 'seller', text: 'consigo fechar em 220 no pix se buscar hj' },
    ]);

    const samples = extractSellerSamplesFromSnapshot(
      snapshot,
      extensionSentHashes,
      'passive_chat',
      2000
    );

    expect(samples).toHaveLength(1);
    expect(samples[0].buyerMessage).toBe('Faz por 200 hoje?');
    expect(samples[0].sellerReply).toBe(
      'opa, nesse valor fica puxado\nconsigo fechar em 220 no pix se buscar hj'
    );
    expect(samples[0].wasMultiBubble).toBe(true);
    expect(samples[0].source).toBe('passive_chat');
  });

  it('cria amostra review_edit apenas quando o vendedor realmente altera o rascunho da IA', () => {
    const item = {
      threadId: 'thread_1',
      lastBuyerMessage: 'Aceita 180?',
      suggestedReply: 'Olá! No momento não consigo fazer esse valor, o mínimo é R$ 220.',
    };

    // Sem edição -> retorna null
    expect(
      createSampleFromReviewEdit(
        item,
        '  Olá! No momento não consigo fazer esse valor, o mínimo é R$ 220.  '
      )
    ).toBeNull();

    // Com edição humana -> captura originalAiDraft + sellerReply
    const edited = createSampleFromReviewEdit(
      item,
      'opa, 180 não rola não, já tá bem abaixo, consigo 220 no máximo'
    );
    expect(edited).not.toBeNull();
    expect(edited?.source).toBe('review_edit');
    expect(edited?.originalAiDraft).toBe(item.suggestedReply);
    expect(edited?.sellerReply).toBe(
      'opa, 180 não rola não, já tá bem abaixo, consigo 220 no máximo'
    );
  });

  it('deduplica idempotentemente, limita repetições idênticas e prioriza review_edit no limite de amostras', () => {
    const baseSnap = makeSnapshot([
      { role: 'buyer', text: 'Disponível?' },
      { role: 'seller', text: 'Sim, tá disponível!' },
    ]);
    const s1 = extractSellerSamplesFromSnapshot(baseSnap, {}, 'passive_chat', 1000);
    const firstMerge = mergeStyleSamples([], s1, 100);
    expect(firstMerge.addedCount).toBe(1);

    // Reabrir a mesma conversa não deve duplicar nem somar addedCount
    const secondMerge = mergeStyleSamples(firstMerge.samples, s1, 100);
    expect(secondMerge.addedCount).toBe(0);
    expect(secondMerge.samples).toHaveLength(1);

    // 3 conversas diferentes com resposta idêntica -> mantém no máximo 2 para preservar diversidade
    const rep2 = extractSellerSamplesFromSnapshot(
      { ...baseSnap, threadId: 't2' },
      {},
      'passive_chat',
      2000
    );
    const rep3 = extractSellerSamplesFromSnapshot(
      { ...baseSnap, threadId: 't3' },
      {},
      'passive_chat',
      3000
    );
    const afterReps = mergeStyleSamples(firstMerge.samples, [...rep2, ...rep3], 100);
    expect(afterReps.samples).toHaveLength(2);
    expect(afterReps.addedCount).toBe(1);

    // Limite máximo preserva review_edit e manual mesmo quando mais antigos que passive_chat
    const reviewSample = createSampleFromReviewEdit(
      { threadId: 't_rev', lastBuyerMessage: 'Entrega?', suggestedReply: 'Entregamos sim.' },
      'mando por uber flash por sua conta',
      100
    )!;
    const manualSample = createManualStyleSample('Qual bairro?', 'tô na vila mariana', 150)!;
    const newerPassive = extractSellerSamplesFromSnapshot(
      {
        ...baseSnap,
        threadId: 't_new',
        messages: [
          { role: 'buyer', text: 'Tem caixa?' },
          { role: 'seller', text: 'tem sim, completinho na caixa' },
        ],
      },
      {},
      'passive_chat',
      9000
    );

    const capped = mergeStyleSamples(
      [reviewSample, manualSample],
      [...afterReps.samples, ...newerPassive],
      3
    );
    expect(capped.samples).toHaveLength(3);
    expect(capped.samples.some((s) => s.source === 'review_edit')).toBe(true);
    expect(capped.samples.some((s) => s.source === 'manual')).toBe(true);
  });

  it('bloqueia mensagens da própria IA mesmo quando threadId muda entre URLs e preserva bolhas humanas no mesmo turno', () => {
    const aiBubble1 = 'Olá! Sim, ainda está disponível para retirada na Vila Mariana.';
    const aiShort = 'Sim, disponível!';
    const aiOrigins = upsertMessageOrigins(
      [],
      [
        createMessageOriginRecord({
          threadId: 'thread_inbox_hash',
          buyerName: 'João',
          listingTitle: 'Mouse Attack Shark X8 Plus',
          author: 'ai_auto',
          text: aiBubble1,
          timestamp: 1000,
        }),
        createMessageOriginRecord({
          threadId: 'thread_inbox_hash',
          buyerName: 'João',
          listingTitle: 'Mouse Attack Shark X8 Plus',
          author: 'ai_draft_approved',
          text: aiShort,
          timestamp: 1001,
        }),
      ]
    );

    // Mesmo abrindo a conversa depois em /messages/t/999999 (threadId diferente!), ambos continuam bloqueados
    expect(
      isAiOriginatedMessage({
        threadId: '999999',
        buyerName: 'João',
        listingTitle: 'Mouse Attack Shark X8 Plus',
        text: aiBubble1,
        extensionSentHashes: {},
        messageOrigins: aiOrigins,
      })
    ).toBe(true);
    expect(
      isAiOriginatedMessage({
        threadId: '999999',
        buyerName: 'João',
        listingTitle: 'Mouse Attack Shark X8 Plus',
        text: aiShort,
        extensionSentHashes: {},
        messageOrigins: aiOrigins,
      })
    ).toBe(true);

    // Turno misto: 1ª bolha foi da IA, 2ª bolha foi complemento manual do vendedor -> captura SOMENTE a 2ª
    const mixedSnap = makeSnapshot([
      { role: 'buyer', text: 'Ainda disponível?' },
      { role: 'seller', text: aiBubble1 },
      { role: 'seller', text: 'mas hoje só depois das 18h blz' },
    ]);
    mixedSnap.threadId = '999999';

    const extracted = extractSellerSamplesFromSnapshot(
      mixedSnap,
      {},
      'passive_chat',
      3000,
      aiOrigins
    );
    expect(extracted).toHaveLength(1);
    expect(extracted[0].sellerReply).toBe('mas hoje só depois das 18h blz');

    // Purga defensiva remove amostra que coincida com IA, mas mantém edições humanas e manuais
    const dirtySamples = [
      {
        id: 'x1',
        threadId: 'outro_thread',
        source: 'passive_chat' as const,
        buyerMessage: 'Oi',
        sellerReply: aiBubble1,
        capturedAt: 1,
      },
      createManualStyleSample('Oi', 'opa tudo certo')!,
    ];
    const cleaned = filterOutAiSamples(dirtySamples, {}, aiOrigins);
    expect(cleaned).toHaveLength(1);
    expect(cleaned[0].source).toBe('manual');

    // upsertMessageOrigins nunca deixa registro manual sobrescrever registro ai_auto
    const mergedOrigins = upsertMessageOrigins(aiOrigins, [
      createMessageOriginRecord({
        threadId: 'thread_inbox_hash',
        buyerName: 'João',
        listingTitle: 'Mouse Attack Shark X8 Plus',
        author: 'seller_manual',
        text: aiBubble1,
        timestamp: 5000,
      }),
    ]);
    const matchingRecs = mergedOrigins.filter((r) => r.textPreview.includes('Vila Mariana'));
    expect(matchingRecs).toHaveLength(1);
    expect(matchingRecs[0].author).toBe('ai_auto');
    expect(matchingRecs[0].usedForStyle).toBe(false);
  });
});
