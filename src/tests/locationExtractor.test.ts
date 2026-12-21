import { describe, expect, it } from 'vitest';
import {
  extractBuyerLocationSignal,
  extractCepFromText,
  findMatchingPlaceRuleInText,
} from '../core/geo/locationExtractor';
import type { DeliveryPlaceRule } from '../shared/types';

const SAMPLE_RULES: DeliveryPlaceRule[] = [
  {
    id: 'r1',
    kind: 'blocked',
    placeName: 'Osasco',
    aliases: ['osasco sp'],
    policyType: 'no_delivery',
    quoteBehavior: 'explain_rule',
    action: 'reply',
  },
  {
    id: 'r2',
    kind: 'custom_policy',
    placeName: 'Shopping Eldorado',
    aliases: ['eldorado'],
    policyType: 'free',
    quoteBehavior: 'explain_rule',
    action: 'reply',
  },
];

describe('locationExtractor', () => {
  it('extrai CEP com ou sem hífen e ignora telefone', () => {
    expect(extractCepFromText('Meu CEP é 04538-132, quanto fica?')).toBe('04538132');
    expect(extractCepFromText('cep: 05422000')).toBe('05422000');
    expect(extractCepFromText('Me chama no (11) 99999-8888')).toBeNull();
    expect(extractCepFromText('Faço por R$ 1500')).toBeNull();
  });

  it('prioriza CEP detectado na conversa', () => {
    const signal = extractBuyerLocationSignal(
      [{ role: 'buyer', text: 'Oi, entrega no 04538-132?' }],
      { placeRules: SAMPLE_RULES }
    );
    expect(signal.kind).toBe('cep');
    expect(signal.cep).toBe('04538132');
    expect(signal.rawQuery).toBe('04538-132');
  });

  it('detecta exceções nominais e aliases sem acento/caixa', () => {
    const hit = findMatchingPlaceRuleInText('vc entrega perto do eldorado?', SAMPLE_RULES);
    expect(hit?.id).toBe('r2');

    const signal = extractBuyerLocationSignal(
      [{ role: 'buyer', text: 'Traz aqui em osasco hoje?' }],
      { placeRules: SAMPLE_RULES }
    );
    expect(signal.kind).toBe('place_rule');
    expect(signal.matchedPlaceRule?.placeName).toBe('Osasco');
  });

  it('extrai bairro/cidade de frases naturais PT-BR', () => {
    const s1 = extractBuyerLocationSignal(
      [{ role: 'buyer', text: 'Moro no Tatuapé, vc entrega?' }],
      { placeRules: [] }
    );
    expect(s1.kind).toBe('extracted_place');
    expect(s1.rawQuery).toBe('Tatuapé');

    const s2 = extractBuyerLocationSignal(
      [{ role: 'buyer', text: 'Entrega na Vila Mariana quanto fica?' }],
      { placeRules: [] }
    );
    expect(s2.kind).toBe('extracted_place');
    expect(s2.rawQuery).toBe('Vila Mariana');
  });

  it('entende resposta curta após vendedor perguntar bairro', () => {
    const signal = extractBuyerLocationSignal(
      [
        { role: 'buyer', text: 'Oi, faz entrega?' },
        { role: 'seller', text: 'Faço sim, qual seu bairro?' },
        { role: 'buyer', text: 'Moema' },
      ],
      { placeRules: [] }
    );
    expect(signal.kind).toBe('reply_to_location_question');
    expect(signal.rawQuery).toBe('Moema');
  });

  it('sinaliza pergunta de entrega sem local', () => {
    const signal = extractBuyerLocationSignal(
      [{ role: 'buyer', text: 'Vocês mandam por motoboy?' }],
      { placeRules: [] }
    );
    expect(signal.kind).toBe('delivery_asked_no_location');
  });

  it('retorna none para mensagens fora do contexto de entrega', () => {
    const signal = extractBuyerLocationSignal(
      [{ role: 'buyer', text: 'Ainda está disponível? Aceita Pix?' }],
      { placeRules: SAMPLE_RULES }
    );
    expect(signal.kind).toBe('none');
  });
});
