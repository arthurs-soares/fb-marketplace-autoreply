import { beforeEach, describe, expect, it, vi } from 'vitest';
import { clearGeoCache } from '../core/geo/geoCache';
import {
  computeDistanceAndDuration,
  computeHaversineKm,
  geocodeLocation,
} from '../core/geo/geoService';
import type { SellerOriginLocation } from '../shared/types';

const SP_ORIGIN: SellerOriginLocation = {
  publicLabel: 'Pinheiros, São Paulo - SP',
  queryText: 'Pinheiros, São Paulo - SP',
  city: 'São Paulo',
  state: 'SP',
  countryCode: 'BR',
  coords: { lat: -23.5666, lng: -46.6908 },
};

describe('geoService', () => {
  beforeEach(async () => {
    await clearGeoCache();
  });

  it('calcula distância Haversine coerente entre Pinheiros e Tatuapé', () => {
    const km = computeHaversineKm(
      { lat: -23.5666, lng: -46.6908 },
      { lat: -23.5403, lng: -46.5764 }
    );
    expect(km).toBeGreaterThan(10);
    expect(km).toBeLessThan(15);
  });

  it('resolve CEP via ViaCEP + Photon', async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes('viacep.com.br')) {
        return new Response(
          JSON.stringify({
            cep: '04538-132',
            logradouro: 'Avenida Brigadeiro Faria Lima',
            bairro: 'Itaim Bibi',
            localidade: 'São Paulo',
            uf: 'SP',
          }),
          { status: 200 }
        );
      }
      if (url.includes('photon.komoot.io')) {
        return new Response(
          JSON.stringify({
            features: [
              {
                geometry: { coordinates: [-46.6838, -23.5867] },
                properties: {
                  district: 'Itaim Bibi',
                  city: 'São Paulo',
                  state: 'São Paulo',
                  countrycode: 'BR',
                },
              },
            ],
          }),
          { status: 200 }
        );
      }
      return new Response('', { status: 404 });
    });

    const place = await geocodeLocation('04538-132', {
      biasOrigin: SP_ORIGIN,
      fetchImpl: fetchMock as unknown as typeof fetch,
      skipNominatimThrottle: true,
    });
    expect(place).not.toBeNull();
    expect(place?.source).toBe('viacep_photon');
    expect(place?.neighborhood).toBe('Itaim Bibi');
    expect(place?.state).toBe('SP');
    expect(place?.confidence).toBe('high');
  });

  it('faz fallback para Nominatim quando Photon falha', async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes('photon.komoot.io')) {
        return new Response('err', { status: 503 });
      }
      if (url.includes('nominatim.openstreetmap.org')) {
        return new Response(
          JSON.stringify([
            {
              lat: '-23.5403',
              lon: '-46.5764',
              address: {
                suburb: 'Tatuapé',
                city: 'São Paulo',
                state: 'São Paulo',
                'ISO3166-2-lvl4': 'BR-SP',
              },
            },
          ]),
          { status: 200 }
        );
      }
      return new Response('', { status: 404 });
    });

    const place = await geocodeLocation('Tatuapé', {
      biasOrigin: SP_ORIGIN,
      fetchImpl: fetchMock as unknown as typeof fetch,
      skipNominatimThrottle: true,
    });
    expect(place?.source).toBe('nominatim');
    expect(place?.neighborhood).toBe('Tatuapé');
    expect(place?.confidence).toBe('high');
  });

  it('rebaixa confiança para homônimo distante em outra UF', async () => {
    const fetchMock = vi.fn(async () =>
      new Response(
        JSON.stringify({
          features: [
            {
              geometry: { coordinates: [-38.5267, -3.7319] }, // Fortaleza - CE
              properties: {
                name: 'Centro',
                city: 'Fortaleza',
                state: 'Ceará',
                countrycode: 'BR',
              },
            },
          ],
        }),
        { status: 200 }
      )
    );

    const place = await geocodeLocation('Centro', {
      biasOrigin: SP_ORIGIN,
      fetchImpl: fetchMock as unknown as typeof fetch,
      skipNominatimThrottle: true,
    });
    expect(place?.confidence).toBe('low');
  });

  it('calcula rota real OSRM e faz fallback para Haversine × fator urbano se OSRM falhar', async () => {
    const dest = { lat: -23.5403, lng: -46.5764 };

    const okOsrm = vi.fn(async () =>
      new Response(
        JSON.stringify({
          code: 'Ok',
          routes: [{ distance: 15200, duration: 1740 }],
        }),
        { status: 200 }
      )
    );
    const route = await computeDistanceAndDuration(
      SP_ORIGIN.coords!,
      dest,
      'driving_with_fallback',
      1.32,
      { fetchImpl: okOsrm as unknown as typeof fetch }
    );
    expect(route.distanceSource).toBe('osrm_driving');
    expect(route.effectiveKm).toBe(15.2);
    expect(route.estimatedMinutes).toBe(29);

    // Segunda chamada sem rede deve acertar cache
    const cached = await computeDistanceAndDuration(
      SP_ORIGIN.coords!,
      dest,
      'driving_with_fallback',
      1.32,
      { fetchImpl: vi.fn(async () => new Response('', { status: 500 })) as unknown as typeof fetch }
    );
    expect(cached.distanceSource).toBe('osrm_driving');
    expect(cached.effectiveKm).toBe(15.2);

    // Fallback sem cache
    await clearGeoCache();
    const failOsrm = vi.fn(async () => new Response('', { status: 500 }));
    const fallback = await computeDistanceAndDuration(
      SP_ORIGIN.coords!,
      dest,
      'driving_with_fallback',
      1.3,
      { fetchImpl: failOsrm as unknown as typeof fetch, skipCache: true }
    );
    expect(fallback.distanceSource).toBe('estimated_detour');
    expect(fallback.effectiveKm).toBeCloseTo(fallback.straightLineKm * 1.3, 1);
  });
});
