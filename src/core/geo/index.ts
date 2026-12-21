import type { ChatMessage, DeliveryGpsConfig } from '../../shared/types';
import {
  evaluateDeliveryAssessment,
  type FullDeliveryAssessment,
} from './deliveryZoneEngine';
import {
  computeDistanceAndDuration,
  geocodeLocation,
  hasGeoHostPermission,
  type DistanceResult,
  type GeocodedPlace,
} from './geoService';
import {
  extractBuyerLocationSignal,
  extractCepFromText,
  findMatchingPlaceRuleInText,
  formatCep,
  type BuyerLocationSignal,
} from './locationExtractor';

export {
  evaluateDeliveryAssessment,
  formatDeliveryPolicyForSystemPrompt,
  describePolicyShort,
  normalizeDeliveryTiers,
  findTierForDistance,
  estimateRideFareBrl,
  calculatePolicyCosts,
  type FullDeliveryAssessment,
} from './deliveryZoneEngine';
export {
  buildOriginFromGeocode,
  computeDistanceAndDuration,
  computeHaversineKm,
  geocodeLocation,
  GEO_OPTIONAL_HOST_ORIGINS,
  hasGeoHostPermission,
  requestGeoHostPermission,
  type DistanceResult,
  type GeocodedPlace,
} from './geoService';
export {
  extractBuyerLocationSignal,
  extractCepFromText,
  formatCep,
  normalizePlaceText,
  findMatchingPlaceRuleInText,
  type BuyerLocationSignal,
} from './locationExtractor';
export { clearGeoCache, getGeoCacheStats } from './geoCache';

export interface AnalyzeDeliveryOptions {
  fetchImpl?: typeof fetch;
  skipCache?: boolean;
  skipPermissionCheck?: boolean;
}

async function resolveSignalAndAssess(
  config: DeliveryGpsConfig,
  signal: BuyerLocationSignal,
  options: AnalyzeDeliveryOptions = {}
): Promise<FullDeliveryAssessment | null> {
  if (!config.enabled || signal.kind === 'none') return null;

  if (signal.kind === 'delivery_asked_no_location') {
    return evaluateDeliveryAssessment({ config, signal, geocoded: null, distance: null });
  }

  let geocoded: GeocodedPlace | null = null;
  let distance: DistanceResult | null = null;

  const canUseNetwork = options.skipPermissionCheck ? true : await hasGeoHostPermission();

  if (canUseNetwork && signal.rawQuery) {
    try {
      geocoded = await geocodeLocation(signal.rawQuery, {
        biasOrigin: config.origin,
        fetchImpl: options.fetchImpl,
        skipCache: options.skipCache,
      });
      if (geocoded && config.origin.coords) {
        distance = await computeDistanceAndDuration(
          config.origin.coords,
          geocoded.coords,
          config.distanceMode,
          config.urbanDetourFactor,
          {
            fetchImpl: options.fetchImpl,
            skipCache: options.skipCache,
          }
        );
      }
    } catch {
      // Degradação graciosa: se a rede falhar, ainda avalia exceções nominais ou pede CEP
    }
  }

  return evaluateDeliveryAssessment({ config, signal, geocoded, distance });
}

export async function analyzeConversationDelivery(
  config: DeliveryGpsConfig,
  messages: ChatMessage[],
  options: AnalyzeDeliveryOptions = {}
): Promise<FullDeliveryAssessment | null> {
  if (!config.enabled) return null;
  const signal = extractBuyerLocationSignal(messages, config);
  if (signal.kind === 'none') return null;
  return resolveSignalAndAssess(config, signal, options);
}

export async function testDeliveryLocationQuery(
  config: DeliveryGpsConfig,
  rawQuery: string,
  options: AnalyzeDeliveryOptions = {}
): Promise<FullDeliveryAssessment> {
  const trimmed = rawQuery.trim();
  const cep = extractCepFromText(trimmed);
  const placeRule = findMatchingPlaceRuleInText(trimmed, config.placeRules);

  const signal: BuyerLocationSignal = cep
    ? {
        kind: 'cep',
        rawQuery: formatCep(cep),
        cep,
        isDeliveryContext: true,
        sourceMessageText: trimmed,
      }
    : placeRule
      ? {
          kind: 'place_rule',
          rawQuery: trimmed,
          matchedPlaceRule: placeRule,
          isDeliveryContext: true,
          sourceMessageText: trimmed,
        }
      : {
          kind: 'extracted_place',
          rawQuery: trimmed,
          isDeliveryContext: true,
          sourceMessageText: trimmed,
        };

  // No simulador, sempre avalia mesmo que config.enabled esteja temporariamente false no rascunho
  const forcedConfig: DeliveryGpsConfig = { ...config, enabled: true };
  const result = await resolveSignalAndAssess(forcedConfig, signal, options);
  if (result) return result;

  return {
    summary: {
      status: 'location_unresolved',
      buyerQueryRaw: trimmed,
      matchConfidence: 'none',
      uiSummary: `"${trimmed}" não localizado no mapa`,
    },
    recommendedAction: 'reply',
    buyerQueryRaw: trimmed,
    promptBlock: 'Não foi possível localizar o endereço informado.',
  };
}
