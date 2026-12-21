import type {
  DistanceCalculationMode,
  GeoCoordinates,
  SellerOriginLocation,
} from '../../shared/types';
import {
  getCachedPlace,
  getCachedRoute,
  setCachedPlace,
  setCachedRoute,
} from './geoCache';
import { extractCepFromText, formatCep, normalizePlaceText } from './locationExtractor';

export const GEO_OPTIONAL_HOST_ORIGINS = [
  'https://viacep.com.br/*',
  'https://photon.komoot.io/*',
  'https://nominatim.openstreetmap.org/*',
  'https://router.project-osrm.org/*',
] as const;

export interface GeocodedPlace {
  displayLabel: string;
  neighborhood?: string;
  city?: string;
  state?: string;
  cep?: string;
  coords: GeoCoordinates;
  source: 'viacep_photon' | 'viacep_nominatim' | 'photon' | 'nominatim';
  confidence: 'high' | 'medium' | 'low';
  fromCache?: boolean;
}

export interface DistanceResult {
  straightLineKm: number;
  drivingKm?: number;
  effectiveKm: number;
  estimatedMinutes: number;
  distanceSource: 'osrm_driving' | 'estimated_detour';
}

const REQUEST_TIMEOUT_MS = 4500;
const NOMINATIM_MIN_INTERVAL_MS = 1100;
const MAX_HOMONYM_DISTANCE_KM = 250;

let lastNominatimCallAt = 0;

function round1(val: number): number {
  return Math.round(val * 10) / 10;
}

export function computeHaversineKm(a: GeoCoordinates, b: GeoCoordinates): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const R = 6371;
  const dLat = toRad(b.lat - a.lat);
  const dLng = toRad(b.lng - a.lng);
  const sinLat = Math.sin(dLat / 2);
  const sinLng = Math.sin(dLng / 2);
  const h =
    sinLat * sinLat +
    Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * sinLng * sinLng;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(h)));
}

export async function hasGeoHostPermission(): Promise<boolean> {
  if (typeof chrome === 'undefined' || !chrome.permissions?.contains) {
    return true;
  }
  try {
    return await chrome.permissions.contains({ origins: [...GEO_OPTIONAL_HOST_ORIGINS] });
  } catch {
    return true;
  }
}

export async function requestGeoHostPermission(): Promise<boolean> {
  if (typeof chrome === 'undefined' || !chrome.permissions?.request) {
    return true;
  }
  try {
    const already = await chrome.permissions.contains({ origins: [...GEO_OPTIONAL_HOST_ORIGINS] });
    if (already) return true;
    return await chrome.permissions.request({ origins: [...GEO_OPTIONAL_HOST_ORIGINS] });
  } catch {
    return false;
  }
}

async function fetchJsonWithTimeout<T>(
  url: string,
  fetchImpl: typeof fetch,
  timeoutMs = REQUEST_TIMEOUT_MS
): Promise<T | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetchImpl(url, {
      signal: controller.signal,
      headers: { Accept: 'application/json' },
    });
    if (!res.ok) return null;
    return (await res.json()) as T;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

interface ViaCepResponse {
  erro?: boolean;
  cep?: string;
  logradouro?: string;
  bairro?: string;
  localidade?: string;
  uf?: string;
}

interface PhotonResponse {
  features?: Array<{
    geometry?: { coordinates?: [number, number] };
    properties?: {
      name?: string;
      district?: string;
      suburb?: string;
      city?: string;
      town?: string;
      state?: string;
      countrycode?: string;
      postcode?: string;
    };
  }>;
}

interface NominatimItem {
  lat?: string;
  lon?: string;
  display_name?: string;
  address?: {
    suburb?: string;
    neighbourhood?: string;
    quarter?: string;
    city_district?: string;
    city?: string;
    town?: string;
    municipality?: string;
    village?: string;
    state?: string;
    'ISO3166-2-lvl4'?: string;
    postcode?: string;
  };
}

const BR_STATE_MAP: Record<string, string> = {
  acre: 'AC',
  alagoas: 'AL',
  amapa: 'AP',
  amazonas: 'AM',
  bahia: 'BA',
  ceara: 'CE',
  'distrito federal': 'DF',
  'espirito santo': 'ES',
  goias: 'GO',
  maranhao: 'MA',
  'mato grosso': 'MT',
  'mato grosso do sul': 'MS',
  'minas gerais': 'MG',
  para: 'PA',
  paraiba: 'PB',
  parana: 'PR',
  pernambuco: 'PE',
  piaui: 'PI',
  'rio de janeiro': 'RJ',
  'rio grande do norte': 'RN',
  'rio grande do sul': 'RS',
  rondonia: 'RO',
  roraima: 'RR',
  'santa catarina': 'SC',
  'sao paulo': 'SP',
  sergipe: 'SE',
  tocantins: 'TO',
};

function toUf(raw?: string, iso?: string): string | undefined {
  if (iso && iso.startsWith('BR-') && iso.length === 5) {
    return iso.slice(3).toUpperCase();
  }
  if (!raw) return undefined;
  const trimmed = raw.trim();
  if (/^[A-Za-z]{2}$/.test(trimmed)) return trimmed.toUpperCase();
  return BR_STATE_MAP[normalizePlaceText(trimmed)];
}

function buildDisplayLabel(parts: {
  neighborhood?: string;
  city?: string;
  state?: string;
  fallback: string;
}): string {
  const unique: string[] = [];
  if (parts.neighborhood?.trim()) unique.push(parts.neighborhood.trim());
  if (
    parts.city?.trim() &&
    (!parts.neighborhood ||
      normalizePlaceText(parts.city) !== normalizePlaceText(parts.neighborhood))
  ) {
    unique.push(parts.city.trim());
  }
  const base = unique.join(', ');
  if (base && parts.state) return `${base} - ${parts.state}`;
  if (base) return base;
  return parts.fallback;
}

function hasExplicitState(query: string): boolean {
  return /(?:,|-|\s)(ac|al|ap|am|ba|ce|df|es|go|ma|mt|ms|mg|pa|pb|pr|pe|pi|rj|rn|rs|ro|rr|sc|sp|se|to)\s*$/i.test(
    query.trim()
  );
}

function assessHomonymConfidence(
  baseConfidence: 'high' | 'medium',
  rawQuery: string,
  resolvedCoords: GeoCoordinates,
  resolvedState: string | undefined,
  biasOrigin?: SellerOriginLocation
): 'high' | 'medium' | 'low' {
  if (!biasOrigin?.coords) return baseConfidence;
  if (hasExplicitState(rawQuery)) return baseConfidence;

  const dist = computeHaversineKm(biasOrigin.coords, resolvedCoords);
  if (
    biasOrigin.state &&
    resolvedState &&
    biasOrigin.state.toUpperCase() !== resolvedState.toUpperCase() &&
    dist > MAX_HOMONYM_DISTANCE_KM
  ) {
    return 'low';
  }
  if (dist > MAX_HOMONYM_DISTANCE_KM) {
    return 'low';
  }
  return baseConfidence;
}

async function queryPhoton(
  text: string,
  biasOrigin: SellerOriginLocation | undefined,
  fetchImpl: typeof fetch
): Promise<Omit<GeocodedPlace, 'source' | 'confidence'> | null> {
  const params = new URLSearchParams({
    q: text,
    limit: '5',
    lang: 'pt',
  });
  if (biasOrigin?.coords) {
    params.set('lat', String(biasOrigin.coords.lat));
    params.set('lon', String(biasOrigin.coords.lng));
  }
  const data = await fetchJsonWithTimeout<PhotonResponse>(
    `https://photon.komoot.io/api/?${params.toString()}`,
    fetchImpl
  );
  const features = (data?.features ?? []).filter((f) => {
    const cc = f.properties?.countrycode?.toUpperCase();
    return !cc || cc === 'BR';
  });
  const best = features[0];
  const coords = best?.geometry?.coordinates;
  if (!best || !coords || coords.length < 2) return null;

  const lng = Number(coords[0]);
  const lat = Number(coords[1]);
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;

  const p = best.properties ?? {};
  const city = p.city ?? p.town ?? p.name;
  const neighborhood = p.district ?? p.suburb ?? (p.city && p.name !== p.city ? p.name : undefined);
  const state = toUf(p.state);
  return {
    displayLabel: buildDisplayLabel({ neighborhood, city, state, fallback: text }),
    neighborhood,
    city,
    state,
    cep: p.postcode ? formatCep(p.postcode) : undefined,
    coords: { lat, lng },
  };
}

async function queryNominatim(
  text: string,
  fetchImpl: typeof fetch,
  skipThrottle = false
): Promise<Omit<GeocodedPlace, 'source' | 'confidence'> | null> {
  if (!skipThrottle) {
    const waitMs = lastNominatimCallAt + NOMINATIM_MIN_INTERVAL_MS - Date.now();
    if (waitMs > 0) {
      await new Promise((resolve) => setTimeout(resolve, waitMs));
    }
    lastNominatimCallAt = Date.now();
  }

  const params = new URLSearchParams({
    q: text,
    format: 'jsonv2',
    limit: '3',
    addressdetails: '1',
    countrycodes: 'br',
    'accept-language': 'pt-BR',
  });
  const items = await fetchJsonWithTimeout<NominatimItem[]>(
    `https://nominatim.openstreetmap.org/search?${params.toString()}`,
    fetchImpl
  );
  const best = items?.[0];
  if (!best?.lat || !best?.lon) return null;

  const lat = Number(best.lat);
  const lng = Number(best.lon);
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;

  const addr = best.address ?? {};
  const neighborhood = addr.suburb ?? addr.neighbourhood ?? addr.quarter ?? addr.city_district;
  const city = addr.city ?? addr.town ?? addr.municipality ?? addr.village;
  const state = toUf(addr.state, addr['ISO3166-2-lvl4']);
  return {
    displayLabel: buildDisplayLabel({
      neighborhood,
      city,
      state,
      fallback: best.display_name?.split(',').slice(0, 2).join(', ') || text,
    }),
    neighborhood,
    city,
    state,
    cep: addr.postcode ? formatCep(addr.postcode) : undefined,
    coords: { lat, lng },
  };
}

export async function geocodeLocation(
  rawQuery: string,
  options: {
    biasOrigin?: SellerOriginLocation;
    fetchImpl?: typeof fetch;
    skipCache?: boolean;
    skipNominatimThrottle?: boolean;
  } = {}
): Promise<GeocodedPlace | null> {
  const query = rawQuery.trim();
  if (!query) return null;

  const fetchImpl = options.fetchImpl ?? fetch;
  const biasOrigin = options.biasOrigin;
  const detectedCep = extractCepFromText(query);
  const cacheKey = detectedCep
    ? `cep:${detectedCep}`
    : `q:${normalizePlaceText(query)}|${normalizePlaceText(biasOrigin?.city ?? '')}|${(biasOrigin?.state ?? '').toUpperCase()}`;

  if (!options.skipCache) {
    const cached = await getCachedPlace(cacheKey);
    if (cached) {
      return { ...cached, fromCache: true };
    }
  }

  let resolved: GeocodedPlace | null = null;

  // 1. Se for CEP, consulta ViaCEP primeiro para obter bairro/cidade/UF exatos
  if (detectedCep) {
    const viaCep = await fetchJsonWithTimeout<ViaCepResponse>(
      `https://viacep.com.br/ws/${detectedCep}/json/`,
      fetchImpl
    );
    if (viaCep && !viaCep.erro && viaCep.localidade) {
      const addressParts = [
        viaCep.logradouro,
        viaCep.bairro,
        viaCep.localidade,
        viaCep.uf,
        'Brasil',
      ].filter(Boolean);
      const fullText = addressParts.join(', ');
      const fallbackText = [viaCep.bairro, viaCep.localidade, viaCep.uf, 'Brasil']
        .filter(Boolean)
        .join(', ');

      const photonRes =
        (await queryPhoton(fullText, biasOrigin, fetchImpl)) ??
        (fallbackText !== fullText ? await queryPhoton(fallbackText, biasOrigin, fetchImpl) : null);

      if (photonRes) {
        resolved = {
          displayLabel: buildDisplayLabel({
            neighborhood: viaCep.bairro || photonRes.neighborhood,
            city: viaCep.localidade || photonRes.city,
            state: viaCep.uf || photonRes.state,
            fallback: formatCep(detectedCep),
          }),
          neighborhood: viaCep.bairro || photonRes.neighborhood,
          city: viaCep.localidade || photonRes.city,
          state: viaCep.uf || photonRes.state,
          cep: formatCep(detectedCep),
          coords: photonRes.coords,
          source: 'viacep_photon',
          confidence: 'high',
        };
      } else {
        const nomRes =
          (await queryNominatim(fullText, fetchImpl, options.skipNominatimThrottle)) ??
          (fallbackText !== fullText
            ? await queryNominatim(fallbackText, fetchImpl, options.skipNominatimThrottle)
            : null);
        if (nomRes) {
          resolved = {
            displayLabel: buildDisplayLabel({
              neighborhood: viaCep.bairro || nomRes.neighborhood,
              city: viaCep.localidade || nomRes.city,
              state: viaCep.uf || nomRes.state,
              fallback: formatCep(detectedCep),
            }),
            neighborhood: viaCep.bairro || nomRes.neighborhood,
            city: viaCep.localidade || nomRes.city,
            state: viaCep.uf || nomRes.state,
            cep: formatCep(detectedCep),
            coords: nomRes.coords,
            source: 'viacep_nominatim',
            confidence: 'high',
          };
        }
      }
    }
  }

  // 2. Busca textual (bairro / cidade / referência) com viés na cidade/UF do vendedor
  if (!resolved) {
    const hasState = hasExplicitState(query);
    const hasCity =
      Boolean(biasOrigin?.city) &&
      normalizePlaceText(query).includes(normalizePlaceText(biasOrigin!.city));

    const searchQueries: string[] = [];
    if (!hasState && biasOrigin?.city && !hasCity) {
      searchQueries.push(
        [query, biasOrigin.city, biasOrigin.state, 'Brasil'].filter(Boolean).join(', ')
      );
    }
    if (!hasState && biasOrigin?.state) {
      searchQueries.push([query, biasOrigin.state, 'Brasil'].filter(Boolean).join(', '));
    }
    searchQueries.push(`${query}, Brasil`);

    const uniqueQueries = Array.from(new Set(searchQueries));

    // Tenta Photon primeiro (rápido e aceita viés lat/lon)
    for (let i = 0; i < uniqueQueries.length; i++) {
      const sq = uniqueQueries[i];
      const hit = await queryPhoton(sq, biasOrigin, fetchImpl);
      if (hit) {
        const confidence = assessHomonymConfidence(
          i === 0 ? 'high' : 'medium',
          query,
          hit.coords,
          hit.state,
          biasOrigin
        );
        // Se deu baixa confiança na busca com cidade restrita, tenta próxima query mais ampla
        if (confidence === 'low' && i < uniqueQueries.length - 1) {
          continue;
        }
        resolved = {
          ...hit,
          source: 'photon',
          confidence,
        };
        break;
      }
    }

    // Fallback Nominatim caso Photon falhe ou não encontre
    if (!resolved) {
      for (let i = 0; i < uniqueQueries.length; i++) {
        const sq = uniqueQueries[i];
        const hit = await queryNominatim(sq, fetchImpl, options.skipNominatimThrottle);
        if (hit) {
          const confidence = assessHomonymConfidence(
            i === 0 ? 'high' : 'medium',
            query,
            hit.coords,
            hit.state,
            biasOrigin
          );
          if (confidence === 'low' && i < uniqueQueries.length - 1) {
            continue;
          }
          resolved = {
            ...hit,
            source: 'nominatim',
            confidence,
          };
          break;
        }
      }
    }
  }

  if (resolved && !options.skipCache) {
    await setCachedPlace(cacheKey, {
      displayLabel: resolved.displayLabel,
      neighborhood: resolved.neighborhood,
      city: resolved.city,
      state: resolved.state,
      cep: resolved.cep,
      coords: resolved.coords,
      source: resolved.source,
      confidence: resolved.confidence,
    });
  }

  return resolved;
}

interface OsrmRouteResponse {
  code?: string;
  routes?: Array<{
    distance?: number; // metros
    duration?: number; // segundos
  }>;
}

export async function computeDistanceAndDuration(
  origin: GeoCoordinates,
  dest: GeoCoordinates,
  mode: DistanceCalculationMode,
  urbanDetourFactor = 1.32,
  options: { fetchImpl?: typeof fetch; skipCache?: boolean } = {}
): Promise<DistanceResult> {
  const straightLineKm = round1(computeHaversineKm(origin, dest));
  const safeFactor = Math.max(1.0, Math.min(2.0, urbanDetourFactor || 1.32));

  if (mode === 'driving_with_fallback') {
    if (!options.skipCache) {
      const cached = await getCachedRoute(origin, dest);
      if (cached) {
        return {
          straightLineKm,
          drivingKm: cached.drivingKm,
          effectiveKm: cached.drivingKm,
          estimatedMinutes: cached.estimatedMinutes,
          distanceSource: 'osrm_driving',
        };
      }
    }

    const fetchImpl = options.fetchImpl ?? fetch;
    const url = `https://router.project-osrm.org/route/v1/driving/${origin.lng},${origin.lat};${dest.lng},${dest.lat}?overview=false`;
    const osrm = await fetchJsonWithTimeout<OsrmRouteResponse>(url, fetchImpl);
    const route = osrm?.code === 'Ok' ? osrm.routes?.[0] : undefined;
    if (
      route &&
      typeof route.distance === 'number' &&
      Number.isFinite(route.distance) &&
      typeof route.duration === 'number' &&
      Number.isFinite(route.duration)
    ) {
      const drivingKm = round1(route.distance / 1000);
      const estimatedMinutes = Math.max(1, Math.round(route.duration / 60));
      if (!options.skipCache) {
        await setCachedRoute(origin, dest, drivingKm, estimatedMinutes);
      }
      return {
        straightLineKm,
        drivingKm,
        effectiveKm: drivingKm,
        estimatedMinutes,
        distanceSource: 'osrm_driving',
      };
    }
  }

  const effectiveKm = round1(straightLineKm * safeFactor);
  // Estimativa urbana média ~26 km/h quando OSRM não está disponível
  const estimatedMinutes = Math.max(2, Math.round((effectiveKm / 26) * 60));
  return {
    straightLineKm,
    effectiveKm,
    estimatedMinutes,
    distanceSource: 'estimated_detour',
  };
}

export function buildOriginFromGeocode(
  query: string,
  place: GeocodedPlace
): SellerOriginLocation {
  const publicLabel = buildDisplayLabel({
    neighborhood: place.neighborhood,
    city: place.city,
    state: place.state,
    fallback: place.displayLabel,
  });
  return {
    publicLabel,
    queryText: query.trim(),
    cep: place.cep,
    neighborhood: place.neighborhood,
    city: place.city ?? '',
    state: place.state ?? '',
    countryCode: 'BR',
    coords: place.coords,
    geocodedAt: Date.now(),
  };
}
