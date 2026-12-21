import type { GeoCoordinates } from '../../shared/types';

export const GEO_CACHE_STORAGE_KEY = 'fb_marketplace_geo_cache_v1';
const MAX_PLACE_ENTRIES = 300;
const MAX_ROUTE_ENTRIES = 300;
const PLACE_TTL_MS = 30 * 24 * 60 * 60 * 1000; // 30 dias
const ROUTE_TTL_MS = 14 * 24 * 60 * 60 * 1000; // 14 dias

export interface CachedPlaceRecord {
  displayLabel: string;
  neighborhood?: string;
  city?: string;
  state?: string;
  cep?: string;
  coords: GeoCoordinates;
  source: 'viacep_photon' | 'viacep_nominatim' | 'photon' | 'nominatim';
  confidence: 'high' | 'medium' | 'low';
  cachedAt: number;
}

export interface CachedRouteRecord {
  drivingKm: number;
  estimatedMinutes: number;
  cachedAt: number;
}

interface GeoCacheStore {
  places: Record<string, CachedPlaceRecord>;
  routes: Record<string, CachedRouteRecord>;
}

const memoryFallback: GeoCacheStore = {
  places: {},
  routes: {},
};

function hasChromeLocalStorage(): boolean {
  return typeof chrome !== 'undefined' && Boolean(chrome.storage?.local?.get);
}

async function readStore(): Promise<GeoCacheStore> {
  if (!hasChromeLocalStorage()) {
    return memoryFallback;
  }
  try {
    const res = await chrome.storage.local.get(GEO_CACHE_STORAGE_KEY);
    const raw = res[GEO_CACHE_STORAGE_KEY] as Partial<GeoCacheStore> | undefined;
    return {
      places: raw?.places && typeof raw.places === 'object' ? raw.places : {},
      routes: raw?.routes && typeof raw.routes === 'object' ? raw.routes : {},
    };
  } catch {
    return memoryFallback;
  }
}

async function writeStore(store: GeoCacheStore): Promise<void> {
  if (!hasChromeLocalStorage()) {
    memoryFallback.places = store.places;
    memoryFallback.routes = store.routes;
    return;
  }
  try {
    await chrome.storage.local.set({ [GEO_CACHE_STORAGE_KEY]: store });
  } catch {
    // Falha silenciosa se storage estiver indisponível/cheio
  }
}

function pruneMap<T extends { cachedAt: number }>(
  map: Record<string, T>,
  maxEntries: number,
  ttlMs: number,
  now: number
): Record<string, T> {
  const valid = Object.entries(map).filter(([, entry]) => now - entry.cachedAt < ttlMs);
  if (valid.length <= maxEntries) {
    return Object.fromEntries(valid);
  }
  valid.sort((a, b) => b[1].cachedAt - a[1].cachedAt);
  return Object.fromEntries(valid.slice(0, maxEntries));
}

export function buildRouteCacheKey(origin: GeoCoordinates, dest: GeoCoordinates): string {
  return `${origin.lat.toFixed(3)},${origin.lng.toFixed(3)}->${dest.lat.toFixed(3)},${dest.lng.toFixed(3)}`;
}

export async function getCachedPlace(key: string, now = Date.now()): Promise<CachedPlaceRecord | null> {
  const store = await readStore();
  const entry = store.places[key];
  if (!entry) return null;
  if (now - entry.cachedAt >= PLACE_TTL_MS) return null;
  return entry;
}

export async function setCachedPlace(
  key: string,
  record: Omit<CachedPlaceRecord, 'cachedAt'>,
  now = Date.now()
): Promise<void> {
  const store = await readStore();
  store.places[key] = { ...record, cachedAt: now };
  store.places = pruneMap(store.places, MAX_PLACE_ENTRIES, PLACE_TTL_MS, now);
  await writeStore(store);
}

export async function getCachedRoute(
  origin: GeoCoordinates,
  dest: GeoCoordinates,
  now = Date.now()
): Promise<CachedRouteRecord | null> {
  const store = await readStore();
  const key = buildRouteCacheKey(origin, dest);
  const entry = store.routes[key];
  if (!entry) return null;
  if (now - entry.cachedAt >= ROUTE_TTL_MS) return null;
  return entry;
}

export async function setCachedRoute(
  origin: GeoCoordinates,
  dest: GeoCoordinates,
  drivingKm: number,
  estimatedMinutes: number,
  now = Date.now()
): Promise<void> {
  const store = await readStore();
  const key = buildRouteCacheKey(origin, dest);
  store.routes[key] = { drivingKm, estimatedMinutes, cachedAt: now };
  store.routes = pruneMap(store.routes, MAX_ROUTE_ENTRIES, ROUTE_TTL_MS, now);
  await writeStore(store);
}

export async function clearGeoCache(): Promise<void> {
  memoryFallback.places = {};
  memoryFallback.routes = {};
  if (!hasChromeLocalStorage()) return;
  try {
    await chrome.storage.local.remove(GEO_CACHE_STORAGE_KEY);
  } catch {
    // ignora erro
  }
}

export async function getGeoCacheStats(): Promise<{ placesCount: number; routesCount: number }> {
  const store = await readStore();
  return {
    placesCount: Object.keys(store.places).length,
    routesCount: Object.keys(store.routes).length,
  };
}
