import { describe, expect, it } from 'vitest';
import {
  evaluateDecisionGuard,
  evaluatePreAiGuard,
  extractOfferedPrices,
  stripLeadingGreetingFromText,
} from '../core/decisionGuard';
import { DEFAULT_AUTOMATION_RULES } from '../shared/defaults';
import type { AIReplyDecision, AutomationRules, ProductItem } from '../shared/types';

const autoRules: AutomationRules = {
  ...DEFAULT_AUTOMATION_RULES,
  enabled: true,
  mode: 'auto_with_triage',
  confidenceThreshold: 0.78,
  maxAutoRepliesPerThread: 4,
};

const sampleProduct: ProductItem = {
  id: 'p1',
  title: 'iPhone 13 128GB',
  listingUrlOrId: '',
  matchKeywords: ['iphone 13'],
  status: 'available',
  listedPrice: 2300,
  minPrice: 2100,
  minPricePolicy: 'never_reveal_auto',
  description: 'Saúde da bateria 89%.',
  pickupOverride: '',
  deliveryOverride: '',
  faqs: [],
  updatedAt: 1,
};

const baseReply: AIReplyDecision = {
  action: 'reply',
  confidence: 0.92,
  intent: 'availability',
  replyText: 'Olá! Sim, ainda está disponível. Fico no bairro Pinheiros.',
  reason: 'Pergunta básica coberta pelo perfil.',
};

describe('decisionGuard', () => {
  it('permite envio automático quando tudo está válido e seguro', () => {
    const res = evaluateDecisionGuard({
      decision: baseReply,
      rules: autoRules,
      matchedProduct: sampleProduct,
      lastBuyerMessage: 'Oi, ainda está disponível?',
      lastBuyerHasOnlyMedia: false,
      threadAutoReplyCount: 0,
    });
    expect(res.finalAction).toBe('reply');
    expect(res.overriddenByGuard).toBe(false);
  });

  it('bloqueia envio em Modo Rascunho mantendo sugestão editável', () => {
    const res = evaluateDecisionGuard({
      decision: baseReply,
      rules: { ...autoRules, mode: 'draft_only' },
      matchedProduct: sampleProduct,
      lastBuyerMessage: 'Ainda está disponível?',
      lastBuyerHasOnlyMedia: false,
      threadAutoReplyCount: 0,
    });
    expect(res.finalAction).toBe('escalate');
    expect(res.guardCode).toBe('DRAFT_MODE');
    expect(res.replyText).toBe(baseReply.replyText);
  });

  it('anúncio não cadastrado: permite disponibilidade/local, mas escala specs e negociação', () => {
    const allowed = evaluateDecisionGuard({
      decision: { ...baseReply, intent: 'location_pickup' },
      rules: autoRules,
      matchedProduct: null,
      lastBuyerMessage: 'Onde fica para retirar?',
      lastBuyerHasOnlyMedia: false,
      threadAutoReplyCount: 0,
    });
    expect(allowed.finalAction).toBe('reply');

    const blockedSpecs = evaluateDecisionGuard({
      decision: { ...baseReply, intent: 'product_specs' },
      rules: autoRules,
      matchedProduct: null,
      lastBuyerMessage: 'Qual a voltagem e o tempo de uso?',
      lastBuyerHasOnlyMedia: false,
      threadAutoReplyCount: 0,
    });
    expect(blockedSpecs.finalAction).toBe('escalate');
    expect(blockedSpecs.guardCode).toBe('UNLISTED_RESTRICTED_INTENT');
  });

  it('escala oferta abaixo do valor mínimo e previne vazamento do mínimo', () => {
    expect(extractOfferedPrices('Faz por R$ 1.800 no pix?')).toEqual([1800]);

    const belowMin = evaluateDecisionGuard({
      decision: { ...baseReply, intent: 'price_negotiation' },
      rules: autoRules,
      matchedProduct: sampleProduct,
      lastBuyerMessage: 'Pago 1800 hoje',
      lastBuyerHasOnlyMedia: false,
      threadAutoReplyCount: 0,
    });
    expect(belowMin.finalAction).toBe('escalate');
    expect(belowMin.guardCode).toBe('BELOW_MIN_PRICE');

    const leaked = evaluateDecisionGuard({
      decision: {
        ...baseReply,
        intent: 'price_negotiation',
        replyText: 'O mínimo que consigo fazer é 2100.',
      },
      rules: autoRules,
      matchedProduct: sampleProduct,
      lastBuyerMessage: 'Tem desconto?',
      lastBuyerHasOnlyMedia: false,
      threadAutoReplyCount: 0,
    });
    expect(leaked.finalAction).toBe('escalate');
    expect(leaked.guardCode).toBe('MIN_PRICE_LEAK_PREVENTED');
  });

  it('escala mídia sem texto, links externos/WhatsApp, trocas e confiança baixa', () => {
    expect(
      evaluateDecisionGuard({
        decision: baseReply,
        rules: autoRules,
        matchedProduct: sampleProduct,
        lastBuyerMessage: '[Mídia recebida]',
        lastBuyerHasOnlyMedia: true,
        threadAutoReplyCount: 0,
      }).guardCode
    ).toBe('MEDIA_ONLY');

    expect(
      evaluateDecisionGuard({
        decision: baseReply,
        rules: autoRules,
        matchedProduct: sampleProduct,
        lastBuyerMessage: 'Me chama no WhatsApp wa.me/5511999999999',
        lastBuyerHasOnlyMedia: false,
        threadAutoReplyCount: 0,
      }).guardCode
    ).toBe('EXTERNAL_LINK_OR_RISK');

    expect(
      evaluateDecisionGuard({
        decision: { ...baseReply, intent: 'trade_offer' },
        rules: autoRules,
        matchedProduct: sampleProduct,
        lastBuyerMessage: 'Aceita troca em PS4?',
        lastBuyerHasOnlyMedia: false,
        threadAutoReplyCount: 0,
      }).guardCode
    ).toBe('TRADE_OFFER');

    expect(
      evaluateDecisionGuard({
        decision: { ...baseReply, confidence: 0.61 },
        rules: autoRules,
        matchedProduct: sampleProduct,
        lastBuyerMessage: 'Oi',
        lastBuyerHasOnlyMedia: false,
        threadAutoReplyCount: 0,
      }).guardCode
    ).toBe('LOW_CONFIDENCE');
  });

  it('escala quando atinge limite de turnos automáticos ou contém placeholder', () => {
    expect(
      evaluateDecisionGuard({
        decision: baseReply,
        rules: autoRules,
        matchedProduct: sampleProduct,
        lastBuyerMessage: 'Qual horário?',
        lastBuyerHasOnlyMedia: false,
        threadAutoReplyCount: 4,
      }).guardCode
    ).toBe('MAX_TURNS_REACHED');

    expect(
      evaluateDecisionGuard({
        decision: { ...baseReply, replyText: 'Fica no bairro [SEU BAIRRO].' },
        rules: autoRules,
        matchedProduct: sampleProduct,
        lastBuyerMessage: 'Onde fica?',
        lastBuyerHasOnlyMedia: false,
        threadAutoReplyCount: 0,
      }).guardCode
    ).toBe('INVALID_REPLY_TEXT');
  });

  it('valida todas as bolhas em replyMessages e colapsa para bloco único quando splitMessagesMode=never', () => {
    const multiOk = evaluateDecisionGuard({
      decision: {
        ...baseReply,
        replyText: 'opa, tá disponível sim!\nfico em pinheiros',
        replyMessages: ['opa, tá disponível sim!', 'fico em pinheiros'],
      },
      rules: autoRules,
      matchedProduct: sampleProduct,
      lastBuyerMessage: 'Ainda disponível? Qual bairro?',
      lastBuyerHasOnlyMedia: false,
      threadAutoReplyCount: 0,
      splitMessagesMode: 'auto_by_style',
    });
    expect(multiOk.finalAction).toBe('reply');
    expect(multiOk.replyMessages).toEqual(['opa, tá disponível sim!', 'fico em pinheiros']);

    // Vazamento do mínimo na 2ª bolha é bloqueado
    const leakInSecond = evaluateDecisionGuard({
      decision: {
        ...baseReply,
        intent: 'price_negotiation',
        replyText: 'opa, tá disponível sim!\nconsigo fazer 2100 no mínimo',
        replyMessages: ['opa, tá disponível sim!', 'consigo fazer 2100 no mínimo'],
      },
      rules: autoRules,
      matchedProduct: sampleProduct,
      lastBuyerMessage: 'Tem desconto?',
      lastBuyerHasOnlyMedia: false,
      threadAutoReplyCount: 0,
    });
    expect(leakInSecond.finalAction).toBe('escalate');
    expect(leakInSecond.guardCode).toBe('MIN_PRICE_LEAK_PREVENTED');

    // Modo bloco único junta em 1 item
    const forcedSingle = evaluateDecisionGuard({
      decision: {
        ...baseReply,
        replyText: 'opa, tá disponível sim! fico em pinheiros.',
        replyMessages: ['opa, tá disponível sim!', 'fico em pinheiros.'],
      },
      rules: autoRules,
      matchedProduct: sampleProduct,
      lastBuyerMessage: 'Ainda disponível?',
      lastBuyerHasOnlyMedia: false,
      threadAutoReplyCount: 0,
      splitMessagesMode: 'never',
    });
    expect(forcedSingle.finalAction).toBe('reply');
    expect(forcedSingle.replyMessages).toHaveLength(1);
  });

  it('permite responder pedidos de WhatsApp/número no chat quando allowWhatsappInChat=true, mantendo bloqueio a URLs e golpes', () => {
    const whatsappDecision: AIReplyDecision = {
      ...baseReply,
      intent: 'other',
      replyText: 'Claro! Pode chamar no meu WhatsApp (11) 99999-9999.',
    };

    // Bloqueado por padrão quando allowWhatsappInChat=false
    const blocked = evaluateDecisionGuard({
      decision: whatsappDecision,
      rules: autoRules,
      matchedProduct: null,
      lastBuyerMessage: 'Me passa seu whatsapp por favor',
      lastBuyerHasOnlyMedia: false,
      threadAutoReplyCount: 0,
      allowWhatsappInChat: false,
    });
    expect(blocked.finalAction).toBe('escalate');
    expect(blocked.guardCode).toBe('EXTERNAL_LINK_OR_RISK');

    // Permitido quando allowWhatsappInChat=true (mesmo em anúncio sem cadastro)
    const allowed = evaluateDecisionGuard({
      decision: whatsappDecision,
      rules: autoRules,
      matchedProduct: null,
      lastBuyerMessage: 'Me passa seu whatsapp por favor',
      lastBuyerHasOnlyMedia: false,
      threadAutoReplyCount: 0,
      allowWhatsappInChat: true,
    });
    expect(allowed.finalAction).toBe('reply');

    // Links externos e golpes continuam bloqueados mesmo com allowWhatsappInChat=true
    const phishing = evaluateDecisionGuard({
      decision: whatsappDecision,
      rules: autoRules,
      matchedProduct: sampleProduct,
      lastBuyerMessage: 'Enviei o código de verificação no seu celular',
      lastBuyerHasOnlyMedia: false,
      threadAutoReplyCount: 0,
      allowWhatsappInChat: true,
    });
    expect(phishing.finalAction).toBe('escalate');
    expect(phishing.guardCode).toBe('EXTERNAL_LINK_OR_RISK');
  });

  it('remove saudações repetidas em conversas em andamento e preserva texto natural', () => {
    const ongoingMessages = [
      { role: 'buyer' as const, text: 'Oi, ainda disponível?' },
      { role: 'seller' as const, text: 'Boa noite! Sim, está disponível.' },
      { role: 'buyer' as const, text: 'Qual bairro?' },
    ];

    const single = evaluateDecisionGuard({
      decision: {
        ...baseReply,
        replyText: 'Boa noite! Fico na Vila Mariana.',
        replyMessages: ['Boa noite! Fico na Vila Mariana.'],
      },
      rules: autoRules,
      matchedProduct: sampleProduct,
      lastBuyerMessage: 'Qual bairro?',
      lastBuyerHasOnlyMedia: false,
      threadAutoReplyCount: 1,
      messages: ongoingMessages,
      buyerName: 'João Silva',
    });
    expect(single.finalAction).toBe('reply');
    expect(single.replyText).toBe('Fico na Vila Mariana.');
    expect(single.replyMessages).toEqual(['Fico na Vila Mariana.']);

    // Multi-bolha onde a 1ª bolha é só saudação (+ nome/tudo bem)
    const multiDrop = evaluateDecisionGuard({
      decision: {
        ...baseReply,
        replyText: 'Boa noite, João! Tudo bem?\nFico na Vila Mariana.',
        replyMessages: ['Boa noite, João! Tudo bem?', 'Olá, fico na Vila Mariana.'],
      },
      rules: autoRules,
      matchedProduct: sampleProduct,
      lastBuyerMessage: 'Qual bairro?',
      lastBuyerHasOnlyMedia: false,
      threadAutoReplyCount: 1,
      messages: ongoingMessages,
      buyerName: 'João Silva',
    });
    expect(multiDrop.replyMessages).toEqual(['Fico na Vila Mariana.']);
    expect(multiDrop.replyText).toBe('Fico na Vila Mariana.');

    // Em modo rascunho também remove a saudação repetida
    const draftMode = evaluateDecisionGuard({
      decision: {
        ...baseReply,
        replyText: 'Olá, boa noite! Aceito Pix sim.',
        replyMessages: ['Olá, boa noite! Aceito Pix sim.'],
      },
      rules: { ...autoRules, mode: 'draft_only' },
      matchedProduct: sampleProduct,
      lastBuyerMessage: 'Aceita Pix?',
      lastBuyerHasOnlyMedia: false,
      threadAutoReplyCount: 0,
      messages: ongoingMessages,
    });
    expect(draftMode.guardCode).toBe('DRAFT_MODE');
    expect(draftMode.replyText).toBe('Aceito Pix sim.');

    // Também atua se threadAutoReplyCount > 0 mesmo sem seller em messages
    const truncatedHistory = evaluateDecisionGuard({
      decision: {
        ...baseReply,
        replyText: 'boa tarde, aceito pix sim',
        replyMessages: ['boa tarde, aceito pix sim'],
      },
      rules: autoRules,
      matchedProduct: sampleProduct,
      lastBuyerMessage: 'Aceita Pix?',
      lastBuyerHasOnlyMedia: false,
      threadAutoReplyCount: 2,
      messages: [{ role: 'buyer', text: 'Aceita Pix?' }],
    });
    expect(truncatedHistory.replyText).toBe('aceito pix sim');

    // Se a resposta for APENAS uma saudação, não zera o texto
    const greetingOnly = evaluateDecisionGuard({
      decision: {
        ...baseReply,
        replyText: 'Boa noite!',
        replyMessages: ['Boa noite!'],
      },
      rules: autoRules,
      matchedProduct: sampleProduct,
      lastBuyerMessage: 'Valeu!',
      lastBuyerHasOnlyMedia: false,
      threadAutoReplyCount: 1,
      messages: ongoingMessages,
    });
    expect(greetingOnly.replyText).toBe('Boa noite!');

    // Casos que NÃO devem ser corrompidos
    expect(stripLeadingGreetingFromText('Oito reais de frete.')).toBe('Oito reais de frete.');
    expect(stripLeadingGreetingFromText('Fala comigo no chat.')).toBe('Fala comigo no chat.');
    expect(stripLeadingGreetingFromText('Tudo bem, pode ser amanhã.')).toBe(
      'Tudo bem, pode ser amanhã.'
    );
    expect(stripLeadingGreetingFromText('Bom dia pra retirar é amanhã.')).toBe(
      'Bom dia pra retirar é amanhã.'
    );
    expect(stripLeadingGreetingFromText('Combinado, te espero lá. Boa noite!')).toBe(
      'Combinado, te espero lá. Boa noite!'
    );
    expect(stripLeadingGreetingFromText('Beleza, combinado!')).toBe('Beleza, combinado!');
  });

  it('mantém saudação na 1ª resposta, mas corrige período incompatível com Brasília', () => {
    const nightUtc = Date.parse('2026-12-19T21:10:00-03:00');
    const kept = evaluateDecisionGuard({
      decision: {
        ...baseReply,
        replyText: 'Boa noite! Sim, está disponível.',
        replyMessages: ['Boa noite! Sim, está disponível.'],
      },
      rules: autoRules,
      matchedProduct: sampleProduct,
      lastBuyerMessage: 'Oi, ainda disponível?',
      lastBuyerHasOnlyMedia: false,
      threadAutoReplyCount: 0,
      messages: [{ role: 'buyer', text: 'Oi, ainda disponível?' }],
      now: nightUtc,
    });
    expect(kept.replyText).toBe('Boa noite! Sim, está disponível.');

    const fixed = evaluateDecisionGuard({
      decision: {
        ...baseReply,
        replyText: 'Olá! Bom dia! Sim, está disponível.',
        replyMessages: ['Olá! Bom dia! Sim, está disponível.'],
      },
      rules: autoRules,
      matchedProduct: sampleProduct,
      lastBuyerMessage: 'Oi, ainda disponível?',
      lastBuyerHasOnlyMedia: false,
      threadAutoReplyCount: 0,
      messages: [{ role: 'buyer', text: 'Oi, ainda disponível?' }],
      now: nightUtc,
    });
    expect(fixed.replyText).toBe('Olá! Boa noite! Sim, está disponível.');
  });

  it('evaluatePreAiGuard intercepta casos determinísticos sem gastar tokens de IA', () => {
    expect(
      evaluatePreAiGuard({
        rules: autoRules,
        lastBuyerMessage: 'Oi, ainda está disponível?',
        lastBuyerHasOnlyMedia: false,
        threadAutoReplyCount: 0,
      })
    ).toBeNull();

    expect(
      evaluatePreAiGuard({
        rules: autoRules,
        lastBuyerMessage: '[áudio]',
        lastBuyerHasOnlyMedia: true,
        threadAutoReplyCount: 0,
      })?.guardCode
    ).toBe('MEDIA_ONLY');

    expect(
      evaluatePreAiGuard({
        rules: autoRules,
        lastBuyerMessage: 'Clica aqui https://golpe.example.com',
        lastBuyerHasOnlyMedia: false,
        threadAutoReplyCount: 0,
      })?.guardCode
    ).toBe('EXTERNAL_LINK_OR_RISK');

    expect(
      evaluatePreAiGuard({
        rules: autoRules,
        lastBuyerMessage: 'Me passa seu whatsapp',
        lastBuyerHasOnlyMedia: false,
        threadAutoReplyCount: 0,
        allowWhatsappInChat: false,
      })?.guardCode
    ).toBe('EXTERNAL_LINK_OR_RISK');

    expect(
      evaluatePreAiGuard({
        rules: autoRules,
        lastBuyerMessage: 'Me passa seu whatsapp',
        lastBuyerHasOnlyMedia: false,
        threadAutoReplyCount: 0,
        allowWhatsappInChat: true,
      })
    ).toBeNull();

    expect(
      evaluatePreAiGuard({
        rules: autoRules,
        lastBuyerMessage: 'Qual o bairro?',
        lastBuyerHasOnlyMedia: false,
        threadAutoReplyCount: 4,
      })?.guardCode
    ).toBe('MAX_TURNS_REACHED');
  });

  it('escala por regra GPS e bloqueia vazamento de CEP privado do vendedor', () => {
    const gpsEscalate = evaluateDecisionGuard({
      decision: {
        ...baseReply,
        intent: 'delivery',
        replyText: 'Consigo rachar 50%, vou confirmar o valor no app.',
      },
      rules: autoRules,
      matchedProduct: sampleProduct,
      lastBuyerMessage: 'Entrega na Lapa?',
      lastBuyerHasOnlyMedia: false,
      threadAutoReplyCount: 0,
      deliveryAssessment: {
        summary: {
          status: 'matched_tier',
          buyerQueryRaw: 'Lapa',
          resolvedLabel: 'Lapa, São Paulo - SP',
          matchConfidence: 'high',
          effectiveKm: 5.2,
          uiSummary: 'Lapa, São Paulo - SP · 5,2 km · Divide corrida 50%',
        },
        recommendedAction: 'escalate',
        guardCode: 'DELIVERY_QUOTE_REQUIRED',
        buyerQueryRaw: 'Lapa',
        promptBlock: 'Escalar para cotar.',
      },
    });
    expect(gpsEscalate.finalAction).toBe('escalate');
    expect(gpsEscalate.guardCode).toBe('DELIVERY_QUOTE_REQUIRED');

    const cepLeak = evaluateDecisionGuard({
      decision: {
        ...baseReply,
        intent: 'location_pickup',
        replyText: 'Estou perto do CEP 05422-000 em Pinheiros.',
      },
      rules: autoRules,
      matchedProduct: sampleProduct,
      lastBuyerMessage: 'Onde fica?',
      lastBuyerHasOnlyMedia: false,
      threadAutoReplyCount: 0,
      sellerOriginCep: '05422-000',
    });
    expect(cepLeak.finalAction).toBe('escalate');
    expect(cepLeak.guardCode).toBe('PRIVATE_ADDRESS_LEAK_PREVENTED');
  });
});
