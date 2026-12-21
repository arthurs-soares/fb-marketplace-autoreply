import type {
  DeliveryAssessmentSummary,
  DeliveryGpsConfig,
  DeliveryPlaceRule,
  DeliveryPolicyType,
  DeliveryZoneTier,
  RideEstimateFormula,
  RideQuoteBehavior,
} from '../../shared/types';
import type { DistanceResult, GeocodedPlace } from './geoService';
import {
  findMatchingPlaceRuleInText,
  normalizePlaceText,
  type BuyerLocationSignal,
} from './locationExtractor';

export interface FullDeliveryAssessment {
  summary: DeliveryAssessmentSummary;
  recommendedAction: 'reply' | 'escalate';
  guardCode?: 'DELIVERY_ZONE_ESCALATE' | 'DELIVERY_QUOTE_REQUIRED' | 'LOCATION_UNRESOLVED';
  buyerQueryRaw?: string;
  promptBlock: string;
}

interface PolicyFields {
  label: string;
  policyType: DeliveryPolicyType;
  deliveryMethod?: string;
  fixedFeeBrl?: number;
  perKmBrl?: number;
  baseFeeBrl?: number;
  sellerSharePercent?: number;
  sellerSubsidyCapBrl?: number;
  quoteBehavior: RideQuoteBehavior;
  action: 'reply' | 'escalate';
  notes?: string;
}

export function formatBrl(value: number): string {
  return `R$ ${value.toLocaleString('pt-BR', { minimumFractionDigits: 0, maximumFractionDigits: 2 })}`;
}

export function normalizeDeliveryTiers(tiers: DeliveryZoneTier[]): DeliveryZoneTier[] {
  return [...tiers].sort((a, b) => {
    if (a.minKm !== b.minKm) return a.minKm - b.minKm;
    const maxA = a.maxKm ?? Number.POSITIVE_INFINITY;
    const maxB = b.maxKm ?? Number.POSITIVE_INFINITY;
    return maxA - maxB;
  });
}

export function findTierForDistance(
  tiers: DeliveryZoneTier[],
  distanceKm: number
): DeliveryZoneTier | null {
  const ordered = normalizeDeliveryTiers(tiers);
  for (let i = 0; i < ordered.length; i++) {
    const t = ordered[i];
    if (distanceKm < t.minKm) continue;
    if (t.maxKm === null) return t;
    // A faixa que contém o valor inclui o limite superior quando for a única ou exata
    const isUpperBoundary = distanceKm <= t.maxKm;
    if (isUpperBoundary) return t;
  }
  return null;
}

export function matchPlaceRule(
  config: DeliveryGpsConfig,
  signal: BuyerLocationSignal,
  geocoded: GeocodedPlace | null
): DeliveryPlaceRule | null {
  if (signal.matchedPlaceRule) return signal.matchedPlaceRule;
  if (signal.rawQuery) {
    const fromRaw = findMatchingPlaceRuleInText(signal.rawQuery, config.placeRules);
    if (fromRaw) return fromRaw;
  }
  if (geocoded) {
    const fields = [geocoded.neighborhood, geocoded.city, geocoded.displayLabel]
      .filter(Boolean)
      .join(' ');
    const fromGeo = findMatchingPlaceRuleInText(fields, config.placeRules);
    if (fromGeo) return fromGeo;

    // Match exato por cidade/UF se o vendedor cadastrou cidade na exceção
    for (const rule of config.placeRules) {
      if (rule.city && geocoded.city) {
        const sameCity = normalizePlaceText(rule.city) === normalizePlaceText(geocoded.city);
        const sameState =
          !rule.state || !geocoded.state || rule.state.toUpperCase() === geocoded.state.toUpperCase();
        if (
          sameCity &&
          sameState &&
          normalizePlaceText(rule.placeName) === normalizePlaceText(geocoded.city)
        ) {
          return rule;
        }
      }
    }
  }
  return null;
}

export function estimateRideFareBrl(
  distanceKm: number,
  formula: RideEstimateFormula
): number {
  const raw = formula.baseFareBrl + distanceKm * formula.perKmBrl;
  return Math.round(Math.max(formula.minFareBrl, raw) * 100) / 100;
}

export function describePolicyShort(policy: PolicyFields): string {
  const method = policy.deliveryMethod ? ` (${policy.deliveryMethod})` : '';
  switch (policy.policyType) {
    case 'free':
      return `Entrega grátis${method}`;
    case 'fixed_fee':
      return policy.fixedFeeBrl !== undefined
        ? `Taxa fixa ${formatBrl(policy.fixedFeeBrl)}${method}`
        : `Taxa fixa${method}`;
    case 'per_km': {
      const base = policy.baseFeeBrl ? `${formatBrl(policy.baseFeeBrl)} + ` : '';
      const rate = policy.perKmBrl !== undefined ? `${formatBrl(policy.perKmBrl)}/km` : 'valor/km';
      return `${base}${rate}${method}`;
    }
    case 'split_ride': {
      const sellerPct = policy.sellerSharePercent ?? 50;
      const buyerPct = 100 - sellerPct;
      return `Divide corrida: vendedor ${sellerPct}% / comprador ${buyerPct}%${method}`;
    }
    case 'seller_subsidy_cap':
      return policy.sellerSubsidyCapBrl !== undefined
        ? `Vendedor cobre até ${formatBrl(policy.sellerSubsidyCapBrl)} da corrida${method}`
        : `Vendedor subsidia parte da corrida${method}`;
    case 'buyer_pays_delivery':
      return `Frete 100% por conta do comprador${method}`;
    case 'pickup_only':
      return 'Somente retirada no local';
    case 'no_delivery':
      return 'Não realiza entrega';
    case 'custom':
      return policy.notes || policy.label || 'Regra personalizada';
  }
}

export function calculatePolicyCosts(
  policy: PolicyFields,
  effectiveKm: number | undefined,
  rideEstimate: RideEstimateFormula
): {
  estimatedTotalRideBrl?: number;
  estimatedBuyerCostBrl?: number;
  estimatedSellerCostBrl?: number;
  costInstruction: string;
} {
  if (policy.policyType === 'free') {
    return {
      estimatedTotalRideBrl: 0,
      estimatedBuyerCostBrl: 0,
      estimatedSellerCostBrl: 0,
      costInstruction: 'Custo para o comprador: R$ 0 (grátis).',
    };
  }

  if (policy.policyType === 'fixed_fee' && policy.fixedFeeBrl !== undefined) {
    return {
      estimatedBuyerCostBrl: policy.fixedFeeBrl,
      costInstruction: `Valor fixo de entrega para o comprador: ${formatBrl(policy.fixedFeeBrl)}.`,
    };
  }

  if (policy.policyType === 'per_km' && effectiveKm !== undefined && policy.perKmBrl !== undefined) {
    const total = Math.round(((policy.baseFeeBrl ?? 0) + effectiveKm * policy.perKmBrl) * 100) / 100;
    return {
      estimatedTotalRideBrl: total,
      estimatedBuyerCostBrl: total,
      costInstruction: `Valor calculado por km (${effectiveKm.toFixed(1).replace('.', ',')} km): ~${formatBrl(total)}.`,
    };
  }

  if (policy.policyType === 'split_ride') {
    const sellerPct = policy.sellerSharePercent ?? 50;
    const buyerPct = 100 - sellerPct;
    if (policy.quoteBehavior === 'show_estimate' && rideEstimate.enabled && effectiveKm !== undefined) {
      const total = estimateRideFareBrl(effectiveKm, rideEstimate);
      const sellerCost = Math.round((total * sellerPct) / 100);
      const buyerCost = Math.round(total - sellerCost);
      return {
        estimatedTotalRideBrl: total,
        estimatedSellerCostBrl: sellerCost,
        estimatedBuyerCostBrl: buyerCost,
        costInstruction: `Estimativa (${rideEstimate.serviceLabel}): ~${formatBrl(total)} no total → vendedor cobre ~${formatBrl(sellerCost)} (${sellerPct}%) e comprador paga ~${formatBrl(buyerCost)} (${buyerPct}%). Deixe claro que é estimativa aproximada e que vale o valor do app na hora.`,
      };
    }
    if (policy.quoteBehavior === 'escalate_to_quote') {
      return {
        costInstruction: `Regra: vendedor paga ${sellerPct}% e comprador paga ${buyerPct}%. O vendedor configurou para encaminhar para revisão humana para cotar o valor exato no app antes de enviar.`,
      };
    }
    return {
      costInstruction: `Regra: vendedor paga ${sellerPct}% e comprador paga ${buyerPct}% da corrida. NÃO chute nem invente preço em reais; explique apenas a divisão e que vocês conferem o valor real no app na hora.`,
    };
  }

  if (policy.policyType === 'seller_subsidy_cap') {
    const cap = policy.sellerSubsidyCapBrl ?? 0;
    if (policy.quoteBehavior === 'show_estimate' && rideEstimate.enabled && effectiveKm !== undefined) {
      const total = estimateRideFareBrl(effectiveKm, rideEstimate);
      const sellerCost = Math.min(cap, total);
      const buyerCost = Math.max(0, Math.round((total - sellerCost) * 100) / 100);
      return {
        estimatedTotalRideBrl: total,
        estimatedSellerCostBrl: sellerCost,
        estimatedBuyerCostBrl: buyerCost,
        costInstruction: `Estimativa (${rideEstimate.serviceLabel}): ~${formatBrl(total)} no total → vendedor cobre até ${formatBrl(cap)} (cobre ~${formatBrl(sellerCost)}) e comprador paga a diferença (~${formatBrl(buyerCost)}). Informe que é estimativa aproximada.`,
      };
    }
    if (policy.quoteBehavior === 'escalate_to_quote') {
      return {
        costInstruction: `Regra: vendedor cobre até ${formatBrl(cap)} da corrida e comprador paga o restante. Encaminhe para revisão humana para cotar o valor exato no app.`,
      };
    }
    return {
      costInstruction: `Regra: vendedor cobre até ${formatBrl(cap)} da corrida e comprador paga o que passar disso. NÃO chute o valor da corrida; explique a regra e diga que conferem no app na hora.`,
    };
  }

  if (policy.policyType === 'buyer_pays_delivery') {
    if (policy.quoteBehavior === 'show_estimate' && rideEstimate.enabled && effectiveKm !== undefined) {
      const total = estimateRideFareBrl(effectiveKm, rideEstimate);
      return {
        estimatedTotalRideBrl: total,
        estimatedBuyerCostBrl: total,
        estimatedSellerCostBrl: 0,
        costInstruction: `Frete por conta do comprador. Estimativa (${rideEstimate.serviceLabel}): ~${formatBrl(total)} (deixe claro que é estimativa e vale o app na hora).`,
      };
    }
    if (policy.quoteBehavior === 'escalate_to_quote') {
      return {
        costInstruction:
          'Frete por conta do comprador. Encaminhe para revisão humana para o vendedor cotar o valor exato no app.',
      };
    }
    return {
      costInstruction:
        'Frete 100% por conta do comprador. NÃO chute valor do app; diga que pode simular/conferir na hora pelo app.',
    };
  }

  if (policy.policyType === 'pickup_only') {
    return {
      costInstruction: 'NÃO ofereça entrega para este local. Informe educadamente que é somente retirada.',
    };
  }

  if (policy.policyType === 'no_delivery') {
    return {
      costInstruction:
        'NÃO realiza entrega para este local. Recuse educadamente a entrega e ofereça retirada no ponto público do vendedor.',
    };
  }

  return {
    costInstruction: policy.notes
      ? `Siga a instrução: ${policy.notes}`
      : 'Explique a condição personalizada configurada pelo vendedor.',
  };
}

function buildDistanceText(
  distance: DistanceResult | null,
  allowMention: boolean
): string {
  if (!distance) return '';
  const kmStr = distance.effectiveKm.toFixed(1).replace('.', ',');
  const srcLabel =
    distance.distanceSource === 'osrm_driving'
      ? `rota real de carro/moto (${kmStr} km, ~${distance.estimatedMinutes} min)`
      : `estimativa urbana (~${kmStr} km, ~${distance.estimatedMinutes} min)`;
  const mentionHint = allowMention
    ? 'Pode mencionar a distância aproximada de forma natural se ajudar.'
    : 'NÃO mencione o número exato de km/minutos para o comprador; use apenas para escolher a regra correta.';
  return `Distância calculada: ${srcLabel}. ${mentionHint}`;
}

export function evaluateDeliveryAssessment(params: {
  config: DeliveryGpsConfig;
  signal: BuyerLocationSignal;
  geocoded: GeocodedPlace | null;
  distance: DistanceResult | null;
}): FullDeliveryAssessment | null {
  const { config, signal, geocoded, distance } = params;
  if (!config.enabled) return null;
  if (signal.kind === 'none') return null;

  // Caso 1: Comprador perguntou sobre entrega sem informar bairro/CEP
  if (signal.kind === 'delivery_asked_no_location') {
    const promptLines = [
      '=== ANÁLISE GPS DETECTADA NESTA CONVERSA ===',
      'Status: O comprador perguntou sobre entrega/frete, mas ainda NÃO informou bairro, cidade ou CEP.',
      config.askLocationWhenMissing
        ? 'Ação recomendada: pergunte de forma curta e natural qual o bairro/cidade ou CEP do comprador para confirmar disponibilidade e condição exata de entrega (sem chutar valores).'
        : 'Ação recomendada: resuma brevemente as condições gerais de entrega sem chutar valores.',
    ];
    return {
      summary: {
        status: 'delivery_asked_no_location',
        matchConfidence: 'none',
        uiSummary: 'Perguntou entrega sem informar bairro/CEP',
      },
      recommendedAction: 'reply',
      promptBlock: promptLines.join('\n'),
    };
  }

  // Caso 2: Precedência máxima para exceção nominal por lugar/bairro/cidade
  const placeRule = matchPlaceRule(config, signal, geocoded);
  if (placeRule) {
    const policy: PolicyFields = {
      label: placeRule.placeName,
      policyType: placeRule.policyType,
      deliveryMethod: placeRule.deliveryMethod,
      fixedFeeBrl: placeRule.fixedFeeBrl,
      sellerSharePercent: placeRule.sellerSharePercent,
      sellerSubsidyCapBrl: placeRule.sellerSubsidyCapBrl,
      quoteBehavior: placeRule.quoteBehavior,
      action: placeRule.action,
      notes: placeRule.notes,
    };
    const costs = calculatePolicyCosts(policy, distance?.effectiveKm, config.rideEstimate);
    const shouldEscalate =
      placeRule.action === 'escalate' || placeRule.quoteBehavior === 'escalate_to_quote';
    const guardCode =
      placeRule.quoteBehavior === 'escalate_to_quote'
        ? 'DELIVERY_QUOTE_REQUIRED'
        : shouldEscalate
          ? 'DELIVERY_ZONE_ESCALATE'
          : undefined;
    const ruleTag = placeRule.kind === 'blocked' ? 'Local bloqueado' : 'Exceção configurada';
    const kmBadge = distance ? ` · ${distance.effectiveKm.toFixed(1).replace('.', ',')} km` : '';
    const policyText = describePolicyShort(policy);

    const promptLines = [
      '=== ANÁLISE GPS DETECTADA NESTA CONVERSA ===',
      `Local citado pelo comprador: ${geocoded?.displayLabel ?? signal.rawQuery ?? placeRule.placeName}`,
      distance ? buildDistanceText(distance, config.allowMentionDistanceInReply) : 'Distância: regra nominal direta.',
      `Regra aplicada (EXCEÇÃO — prevalece sobre faixas de km): ${ruleTag} "${placeRule.placeName}" → ${policyText}.`,
      costs.costInstruction,
      placeRule.notes ? `Observação do vendedor: ${placeRule.notes}` : '',
      shouldEscalate
        ? 'Ação recomendada: retorne action="escalate" com rascunho educado para o vendedor revisar.'
        : 'Ação recomendada: responda naturalmente seguindo exatamente a regra acima.',
    ].filter(Boolean);

    return {
      summary: {
        status: 'matched_place_rule',
        buyerQueryRaw: signal.rawQuery ?? placeRule.placeName,
        resolvedLabel: geocoded?.displayLabel ?? placeRule.placeName,
        resolvedCoords: geocoded?.coords,
        matchConfidence: 'high',
        straightLineKm: distance?.straightLineKm,
        drivingKm: distance?.drivingKm,
        effectiveKm: distance?.effectiveKm,
        estimatedMinutes: distance?.estimatedMinutes,
        distanceSource: distance ? distance.distanceSource : 'place_rule_only',
        matchedRuleLabel: `${ruleTag}: ${placeRule.placeName}`,
        effectivePolicy: placeRule.policyType,
        estimatedTotalRideBrl: costs.estimatedTotalRideBrl,
        estimatedBuyerCostBrl: costs.estimatedBuyerCostBrl,
        estimatedSellerCostBrl: costs.estimatedSellerCostBrl,
        uiSummary: `${geocoded?.displayLabel ?? placeRule.placeName}${kmBadge} · ${policyText}`,
      },
      recommendedAction: shouldEscalate ? 'escalate' : 'reply',
      guardCode,
      buyerQueryRaw: signal.rawQuery ?? placeRule.placeName,
      promptBlock: promptLines.join('\n'),
    };
  }

  // Caso 3: Não conseguiu resolver coordenadas/distância
  if (!geocoded || !distance) {
    const mustEscalate = config.onUnresolvedLocation === 'escalate';
    const raw = signal.rawQuery ?? 'local não identificado';
    const promptLines = [
      '=== ANÁLISE GPS DETECTADA NESTA CONVERSA ===',
      `Local citado pelo comprador: "${raw}".`,
      'Status: NÃO foi possível localizar este ponto no mapa/GPS com segurança.',
      mustEscalate
        ? 'Ação recomendada: retorne action="escalate" com rascunho educado pedindo CEP ou bairro correto.'
        : 'Ação recomendada: NÃO chute distância nem taxa. Peça educadamente o CEP ou o nome do bairro/cidade para confirmar.',
    ];
    return {
      summary: {
        status: 'location_unresolved',
        buyerQueryRaw: raw,
        matchConfidence: 'none',
        uiSummary: `"${raw}" não localizado no mapa`,
      },
      recommendedAction: mustEscalate ? 'escalate' : 'reply',
      guardCode: mustEscalate ? 'LOCATION_UNRESOLVED' : undefined,
      buyerQueryRaw: raw,
      promptBlock: promptLines.join('\n'),
    };
  }

  // Caso 4: Localização ambígua / baixa confiança (ex.: homônimo em outro estado)
  if (geocoded.confidence === 'low') {
    const mustEscalate = config.onUnresolvedLocation === 'escalate';
    const promptLines = [
      '=== ANÁLISE GPS DETECTADA NESTA CONVERSA ===',
      `Local citado pelo comprador: "${signal.rawQuery}" (possível ambiguidade: "${geocoded.displayLabel}").`,
      'Status: Baixa confiança no local encontrado (pode existir bairro com mesmo nome em outra cidade/estado).',
      mustEscalate
        ? 'Ação recomendada: retorne action="escalate" pedindo cidade/CEP para confirmar.'
        : 'Ação recomendada: NÃO afirme distância nem taxa ainda; confirme educadamente qual a cidade ou CEP.',
    ];
    return {
      summary: {
        status: 'location_ambiguous',
        buyerQueryRaw: signal.rawQuery,
        resolvedLabel: geocoded.displayLabel,
        resolvedCoords: geocoded.coords,
        matchConfidence: 'low',
        straightLineKm: distance.straightLineKm,
        drivingKm: distance.drivingKm,
        effectiveKm: distance.effectiveKm,
        estimatedMinutes: distance.estimatedMinutes,
        distanceSource: distance.distanceSource,
        uiSummary: `"${signal.rawQuery}" ambíguo (${geocoded.displayLabel})`,
      },
      recommendedAction: mustEscalate ? 'escalate' : 'reply',
      guardCode: mustEscalate ? 'LOCATION_UNRESOLVED' : undefined,
      buyerQueryRaw: signal.rawQuery,
      promptBlock: promptLines.join('\n'),
    };
  }

  // Caso 5: Match com faixa de distância
  const tier = findTierForDistance(config.tiers, distance.effectiveKm);
  const kmLabel = distance.effectiveKm.toFixed(1).replace('.', ',');
  if (!tier) {
    const promptLines = [
      '=== ANÁLISE GPS DETECTADA NESTA CONVERSA ===',
      `Local do comprador: ${geocoded.displayLabel}`,
      buildDistanceText(distance, config.allowMentionDistanceInReply),
      'Status: Distância FORA de todas as faixas configuradas pelo vendedor.',
      'Ação recomendada: retorne action="escalate" com rascunho educado informando que vai verificar a possibilidade de entrega para essa distância.',
    ];
    return {
      summary: {
        status: 'outside_all_tiers',
        buyerQueryRaw: signal.rawQuery,
        resolvedLabel: geocoded.displayLabel,
        resolvedCoords: geocoded.coords,
        matchConfidence: geocoded.confidence,
        straightLineKm: distance.straightLineKm,
        drivingKm: distance.drivingKm,
        effectiveKm: distance.effectiveKm,
        estimatedMinutes: distance.estimatedMinutes,
        distanceSource: distance.distanceSource,
        uiSummary: `${geocoded.displayLabel} · ${kmLabel} km (~${distance.estimatedMinutes} min) · Fora das faixas`,
      },
      recommendedAction: 'escalate',
      guardCode: 'DELIVERY_ZONE_ESCALATE',
      buyerQueryRaw: signal.rawQuery,
      promptBlock: promptLines.join('\n'),
    };
  }

  const policy: PolicyFields = {
    label: tier.label,
    policyType: tier.policyType,
    deliveryMethod: tier.deliveryMethod,
    fixedFeeBrl: tier.fixedFeeBrl,
    perKmBrl: tier.perKmBrl,
    baseFeeBrl: tier.baseFeeBrl,
    sellerSharePercent: tier.sellerSharePercent,
    sellerSubsidyCapBrl: tier.sellerSubsidyCapBrl,
    quoteBehavior: tier.quoteBehavior,
    action: tier.action,
    notes: tier.customInstruction,
  };
  const costs = calculatePolicyCosts(policy, distance.effectiveKm, config.rideEstimate);
  const shouldEscalate = tier.action === 'escalate' || tier.quoteBehavior === 'escalate_to_quote';
  const guardCode =
    tier.quoteBehavior === 'escalate_to_quote'
      ? 'DELIVERY_QUOTE_REQUIRED'
      : shouldEscalate
        ? 'DELIVERY_ZONE_ESCALATE'
        : undefined;
  const policyText = describePolicyShort(policy);

  const promptLines = [
    '=== ANÁLISE GPS DETECTADA NESTA CONVERSA ===',
    `Local do comprador: ${geocoded.displayLabel}`,
    buildDistanceText(distance, config.allowMentionDistanceInReply),
    `Faixa aplicada: "${tier.label}" (${tier.minKm} km a ${tier.maxKm === null ? '∞' : `${tier.maxKm} km`}) → ${policyText}.`,
    costs.costInstruction,
    tier.customInstruction ? `Instrução extra da faixa: ${tier.customInstruction}` : '',
    shouldEscalate
      ? 'Ação recomendada: retorne action="escalate" com rascunho educado para o vendedor revisar/cotar antes do envio.'
      : 'Ação recomendada: responda naturalmente seguindo exatamente a regra acima.',
  ].filter(Boolean);

  const costNote =
    costs.estimatedBuyerCostBrl !== undefined &&
    tier.policyType === 'split_ride' &&
    tier.quoteBehavior === 'show_estimate'
      ? ` (est. ~${formatBrl(costs.estimatedBuyerCostBrl)})`
      : '';

  return {
    summary: {
      status: 'matched_tier',
      buyerQueryRaw: signal.rawQuery,
      resolvedLabel: geocoded.displayLabel,
      resolvedCoords: geocoded.coords,
      matchConfidence: geocoded.confidence,
      straightLineKm: distance.straightLineKm,
      drivingKm: distance.drivingKm,
      effectiveKm: distance.effectiveKm,
      estimatedMinutes: distance.estimatedMinutes,
      distanceSource: distance.distanceSource,
      matchedRuleLabel: tier.label,
      effectivePolicy: tier.policyType,
      estimatedTotalRideBrl: costs.estimatedTotalRideBrl,
      estimatedBuyerCostBrl: costs.estimatedBuyerCostBrl,
      estimatedSellerCostBrl: costs.estimatedSellerCostBrl,
      uiSummary: `${geocoded.displayLabel} · ${kmLabel} km (~${distance.estimatedMinutes} min) · ${policyText}${costNote}`,
    },
    recommendedAction: shouldEscalate ? 'escalate' : 'reply',
    guardCode,
    buyerQueryRaw: signal.rawQuery,
    promptBlock: promptLines.join('\n'),
  };
}

export function formatDeliveryPolicyForSystemPrompt(config: DeliveryGpsConfig): string {
  const lines: string[] = [
    '=== POLÍTICA DE ENTREGA E COBERTURA GPS ===',
    `Ponto base público do vendedor: ${config.origin.publicLabel || 'Não informado (nunca invente endereço)'}.`,
    'REGRA DE PRIVACIDADE GPS: NUNCA revele coordenadas, CEP completo ou endereço residencial do vendedor — use apenas o ponto público acima.',
    'PRECEDÊNCIA: Se o PRODUTO CADASTRADO tiver "Entrega específica" (deliveryOverride), ela prevalece sobre as faixas globais abaixo.',
  ];

  const orderedTiers = normalizeDeliveryTiers(config.tiers);
  if (orderedTiers.length > 0) {
    lines.push('Faixas de cobertura por distância:');
    for (const tier of orderedTiers) {
      const range =
        tier.maxKm === null
          ? `acima de ${tier.minKm} km`
          : `de ${tier.minKm} km até ${tier.maxKm} km`;
      const desc = describePolicyShort({
        label: tier.label,
        policyType: tier.policyType,
        deliveryMethod: tier.deliveryMethod,
        fixedFeeBrl: tier.fixedFeeBrl,
        perKmBrl: tier.perKmBrl,
        baseFeeBrl: tier.baseFeeBrl,
        sellerSharePercent: tier.sellerSharePercent,
        sellerSubsidyCapBrl: tier.sellerSubsidyCapBrl,
        quoteBehavior: tier.quoteBehavior,
        action: tier.action,
        notes: tier.customInstruction,
      });
      const quoteTag =
        tier.quoteBehavior === 'escalate_to_quote'
          ? ' [cotar manualmente / escalar]'
          : tier.quoteBehavior === 'explain_rule' &&
              (tier.policyType === 'split_ride' ||
                tier.policyType === 'seller_subsidy_cap' ||
                tier.policyType === 'buyer_pays_delivery')
            ? ' [não chutar preço do app]'
            : '';
      lines.push(`- ${range}: ${desc}${quoteTag}${tier.action === 'escalate' ? ' [revisão humana]' : ''}`);
    }
  }

  if (config.placeRules.length > 0) {
    lines.push('Exceções por bairro/cidade/lugar (prevalecem sobre faixas):');
    for (const r of config.placeRules.slice(0, 20)) {
      const desc = describePolicyShort({
        label: r.placeName,
        policyType: r.policyType,
        deliveryMethod: r.deliveryMethod,
        fixedFeeBrl: r.fixedFeeBrl,
        sellerSharePercent: r.sellerSharePercent,
        sellerSubsidyCapBrl: r.sellerSubsidyCapBrl,
        quoteBehavior: r.quoteBehavior,
        action: r.action,
        notes: r.notes,
      });
      lines.push(`- ${r.placeName}${r.aliases.length > 0 ? ` (${r.aliases.join(', ')})` : ''}: ${desc}`);
    }
  }

  if (config.askLocationWhenMissing) {
    lines.push(
      'Se o comprador perguntar sobre entrega/frete sem informar onde mora, peça bairro ou CEP antes de fechar condição ou valor.'
    );
  }
  if (config.extraNotes.trim()) {
    lines.push(`Observações extras de entrega: ${config.extraNotes.trim()}`);
  }

  return lines.join('\n');
}
