import { describe, expect, it } from 'vitest';
import { evaluateDecisionGuard, extractOfferedPrices } from '../core/decisionGuard';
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
});
