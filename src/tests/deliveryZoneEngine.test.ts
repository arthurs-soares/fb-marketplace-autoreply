import { describe, expect, it } from 'vitest';
import {
  evaluateDeliveryAssessment,
  formatDeliveryPolicyForSystemPrompt,
} from '../core/geo/deliveryZoneEngine';
import { DEFAULT_DELIVERY_GPS_CONFIG } from '../shared/defaults';
import type { DeliveryGpsConfig } from '../shared/types';

function makeConfig(overrides: Partial<DeliveryGpsConfig> = {}): DeliveryGpsConfig {
  return {
    ...structuredClone(DEFAULT_DELIVERY_GPS_CONFIG),
    enabled: true,
    origin: {
      publicLabel: 'Pinheiros, São Paulo - SP',
      queryText: 'Pinheiros, São Paulo - SP',
      cep: '05422-000',
      city: 'São Paulo',
      state: 'SP',
      countryCode: 'BR',
      coords: { lat: -23.5666, lng: -46.6908 },
    },
    ...overrides,
  };
}

describe('deliveryZoneEngine', () => {
  it('aplica exceção nominal bloqueada com precedência sobre faixas', () => {
    const config = makeConfig({
      placeRules: [
        {
          id: 'p1',
          kind: 'blocked',
          placeName: 'Osasco',
          aliases: [],
          policyType: 'no_delivery',
          quoteBehavior: 'explain_rule',
          action: 'reply',
        },
      ],
    });
    const res = evaluateDeliveryAssessment({
      config,
      signal: {
        kind: 'place_rule',
        rawQuery: 'Osasco',
        matchedPlaceRule: config.placeRules[0],
        isDeliveryContext: true,
      },
      geocoded: null,
      distance: null,
    });
    expect(res?.summary.status).toBe('matched_place_rule');
    expect(res?.summary.effectivePolicy).toBe('no_delivery');
    expect(res?.promptBlock).toContain('NÃO realiza entrega');
  });

  it('divide corrida 50%/50% sem chutar preço quando quoteBehavior=explain_rule', () => {
    const config = makeConfig();
    const res = evaluateDeliveryAssessment({
      config,
      signal: { kind: 'extracted_place', rawQuery: 'Vila Mariana', isDeliveryContext: true },
      geocoded: {
        displayLabel: 'Vila Mariana, São Paulo - SP',
        coords: { lat: -23.5895, lng: -46.6347 },
        source: 'photon',
        confidence: 'high',
      },
      distance: {
        straightLineKm: 6.2,
        drivingKm: 8.5,
        effectiveKm: 8.5,
        estimatedMinutes: 19,
        distanceSource: 'osrm_driving',
      },
    });
    expect(res?.summary.effectivePolicy).toBe('split_ride');
    expect(res?.summary.estimatedBuyerCostBrl).toBeUndefined();
    expect(res?.promptBlock).toContain('NÃO chute');
    expect(res?.recommendedAction).toBe('reply');
  });

  it('calcula estimativa de split_ride quando show_estimate + fórmula ativa', () => {
    const config = makeConfig({
      rideEstimate: {
        enabled: true,
        baseFareBrl: 8,
        perKmBrl: 2.2,
        minFareBrl: 12,
        serviceLabel: 'Uber Flash',
      },
      tiers: [
        {
          id: 't1',
          label: 'Divide 50%',
          minKm: 0,
          maxKm: 15,
          policyType: 'split_ride',
          sellerSharePercent: 50,
          quoteBehavior: 'show_estimate',
          action: 'reply',
        },
      ],
    });
    const res = evaluateDeliveryAssessment({
      config,
      signal: { kind: 'extracted_place', rawQuery: 'Moema', isDeliveryContext: true },
      geocoded: {
        displayLabel: 'Moema, São Paulo - SP',
        coords: { lat: -23.6008, lng: -46.6634 },
        source: 'photon',
        confidence: 'high',
      },
      distance: {
        straightLineKm: 7,
        drivingKm: 10,
        effectiveKm: 10,
        estimatedMinutes: 20,
        distanceSource: 'osrm_driving',
      },
    });
    expect(res?.summary.estimatedTotalRideBrl).toBe(30); // 8 + 10*2.2
    expect(res?.summary.estimatedSellerCostBrl).toBe(15);
    expect(res?.summary.estimatedBuyerCostBrl).toBe(15);
  });

  it('aplica teto de subsídio do vendedor corretamente', () => {
    const config = makeConfig({
      rideEstimate: {
        enabled: true,
        baseFareBrl: 10,
        perKmBrl: 3,
        minFareBrl: 15,
        serviceLabel: 'Motoboy',
      },
      tiers: [
        {
          id: 't1',
          label: 'Cobre até R$ 15',
          minKm: 0,
          maxKm: 20,
          policyType: 'seller_subsidy_cap',
          sellerSubsidyCapBrl: 15,
          quoteBehavior: 'show_estimate',
          action: 'reply',
        },
      ],
    });
    const res = evaluateDeliveryAssessment({
      config,
      signal: { kind: 'extracted_place', rawQuery: 'Santana', isDeliveryContext: true },
      geocoded: {
        displayLabel: 'Santana, São Paulo - SP',
        coords: { lat: -23.501, lng: -46.625 },
        source: 'photon',
        confidence: 'high',
      },
      distance: {
        straightLineKm: 8,
        drivingKm: 10,
        effectiveKm: 10,
        estimatedMinutes: 22,
        distanceSource: 'osrm_driving',
      },
    });
    expect(res?.summary.estimatedTotalRideBrl).toBe(40);
    expect(res?.summary.estimatedSellerCostBrl).toBe(15);
    expect(res?.summary.estimatedBuyerCostBrl).toBe(25);
  });

  it('escala com DELIVERY_QUOTE_REQUIRED quando quoteBehavior=escalate_to_quote', () => {
    const config = makeConfig({
      tiers: [
        {
          id: 't1',
          label: 'Cotar corrida',
          minKm: 0,
          maxKm: 15,
          policyType: 'split_ride',
          sellerSharePercent: 50,
          quoteBehavior: 'escalate_to_quote',
          action: 'reply',
        },
      ],
    });
    const res = evaluateDeliveryAssessment({
      config,
      signal: { kind: 'extracted_place', rawQuery: 'Lapa', isDeliveryContext: true },
      geocoded: {
        displayLabel: 'Lapa, São Paulo - SP',
        coords: { lat: -23.528, lng: -46.704 },
        source: 'photon',
        confidence: 'high',
      },
      distance: {
        straightLineKm: 4,
        drivingKm: 5,
        effectiveKm: 5,
        estimatedMinutes: 14,
        distanceSource: 'osrm_driving',
      },
    });
    expect(res?.recommendedAction).toBe('escalate');
    expect(res?.guardCode).toBe('DELIVERY_QUOTE_REQUIRED');
  });

  it('não expõe CEP ou coordenadas no bloco estático do systemPrompt', () => {
    const config = makeConfig();
    const block = formatDeliveryPolicyForSystemPrompt(config);
    expect(block).toContain('Pinheiros, São Paulo - SP');
    expect(block).not.toContain('05422-000');
    expect(block).not.toContain('-23.5666');
  });
});
