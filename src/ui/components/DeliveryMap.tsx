import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import { MapPin } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { describePolicyShort, normalizeDeliveryTiers } from '../../core/geo/deliveryZoneEngine';
import type {
  DeliveryAssessmentSummary,
  DeliveryPolicyType,
  DeliveryZoneTier,
  GeoCoordinates,
} from '../../shared/types';

interface DeliveryMapProps {
  originCoords: GeoCoordinates | null;
  originLabel: string;
  tiers: DeliveryZoneTier[];
  simulatedAssessment?: DeliveryAssessmentSummary | null;
  onOriginDragEnd?: (coords: GeoCoordinates) => void;
}

const POLICY_COLOR: Record<DeliveryPolicyType, string> = {
  free: '#24832c',
  fixed_fee: '#0866ff',
  per_km: '#0866ff',
  split_ride: '#d97706',
  seller_subsidy_cap: '#d97706',
  buyer_pays_delivery: '#65686c',
  pickup_only: '#dd2334',
  no_delivery: '#dd2334',
  custom: '#7e22ce',
};

function createOriginIcon(): L.DivIcon {
  return L.divIcon({
    className: 'fb-map-pin-wrapper',
    html: `<div style="width:20px;height:20px;border-radius:9999px;background:#0866ff;border:3px solid #ffffff;box-shadow:0 2px 8px rgba(0,0,0,0.35);"></div>`,
    iconSize: [20, 20],
    iconAnchor: [10, 10],
  });
}

function createDestinationIcon(color: string): L.DivIcon {
  return L.divIcon({
    className: 'fb-map-pin-wrapper',
    html: `<div style="width:16px;height:16px;border-radius:9999px;background:${color};border:2.5px solid #ffffff;box-shadow:0 2px 8px rgba(0,0,0,0.35);"></div>`,
    iconSize: [16, 16],
    iconAnchor: [8, 8],
  });
}

export function DeliveryMap({
  originCoords,
  originLabel,
  tiers,
  simulatedAssessment,
  onOriginDragEnd,
}: DeliveryMapProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<L.Map | null>(null);
  const overlayLayerRef = useRef<L.LayerGroup | null>(null);
  const [tileError, setTileError] = useState(false);

  const onDragEndRef = useRef(onOriginDragEnd);
  onDragEndRef.current = onOriginDragEnd;

  // Detecta tema escuro dinamicamente via atributo data-theme do root
  const [isDark, setIsDark] = useState(() =>
    typeof document !== 'undefined'
      ? document.documentElement.getAttribute('data-theme') === 'dark'
      : false
  );

  useEffect(() => {
    if (typeof document === 'undefined' || typeof MutationObserver === 'undefined') return;
    const obs = new MutationObserver(() => {
      setIsDark(document.documentElement.getAttribute('data-theme') === 'dark');
    });
    obs.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
    return () => obs.disconnect();
  }, []);

  // Inicializa o mapa Leaflet uma única vez
  useEffect(() => {
    if (!containerRef.current || mapRef.current) return;
    const initialCenter: L.LatLngExpression = originCoords
      ? [originCoords.lat, originCoords.lng]
      : [-23.5505, -46.6333];

    const map = L.map(containerRef.current, {
      center: initialCenter,
      zoom: originCoords ? 12 : 10,
      zoomControl: true,
      attributionControl: true,
    });

    const tileLayer = L.tileLayer('https://{s}.tile.openstreetmap.fr/osmfr/{z}/{x}/{y}.png', {
      maxZoom: 18,
      subdomains: ['a', 'b', 'c'],
      attribution:
        '&copy; OpenStreetMap France | &copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>',
    });
    tileLayer.on('tileerror', () => setTileError(true));
    tileLayer.on('tileload', () => setTileError(false));
    tileLayer.addTo(map);

    const group = L.layerGroup().addTo(map);
    mapRef.current = map;
    overlayLayerRef.current = group;

    // Garante cálculo correto de tamanho após render inicial
    const resizeTimer = window.setTimeout(() => {
      map.invalidateSize();
    }, 80);

    return () => {
      window.clearTimeout(resizeTimer);
      map.remove();
      mapRef.current = null;
      overlayLayerRef.current = null;
    };
  }, []);

  // Atualiza círculos, marcador de origem e simulação
  useEffect(() => {
    const map = mapRef.current;
    const group = overlayLayerRef.current;
    if (!map || !group) return;

    group.clearLayers();
    if (!originCoords) return;

    const boundsPoints: L.LatLngExpression[] = [[originCoords.lat, originCoords.lng]];
    let maxFiniteRadiusKm = 0;

    // Desenha círculos do maior para o menor para não cobrir tooltips internos
    const ordered = normalizeDeliveryTiers(tiers).filter(
      (t) => typeof t.maxKm === 'number' && Number.isFinite(t.maxKm) && t.maxKm > 0
    );
    const largestFirst = [...ordered].sort((a, b) => (b.maxKm ?? 0) - (a.maxKm ?? 0));

    for (const tier of largestFirst) {
      const radiusKm = tier.maxKm!;
      if (radiusKm > maxFiniteRadiusKm) maxFiniteRadiusKm = radiusKm;
      const color = POLICY_COLOR[tier.policyType] ?? '#0866ff';
      const circle = L.circle([originCoords.lat, originCoords.lng], {
        radius: radiusKm * 1000,
        color,
        weight: 2,
        opacity: 0.78,
        fillColor: color,
        fillOpacity: 0.11,
      });
      const labelDesc = describePolicyShort({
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
      circle.bindTooltip(`${tier.minKm}–${radiusKm} km · ${labelDesc}`, {
        sticky: true,
      });
      circle.addTo(group);
    }

    const originMarker = L.marker([originCoords.lat, originCoords.lng], {
      icon: createOriginIcon(),
      draggable: Boolean(onOriginDragEnd),
      title: originLabel || 'Seu ponto base',
    });
    originMarker.bindTooltip(
      `<strong>Seu ponto base</strong>${originLabel ? `<br/>${originLabel}` : ''}`,
      { direction: 'top', offset: [0, -10] }
    );
    originMarker.on('dragend', () => {
      const pos = originMarker.getLatLng();
      onDragEndRef.current?.({
        lat: Number(pos.lat.toFixed(6)),
        lng: Number(pos.lng.toFixed(6)),
      });
    });
    originMarker.addTo(group);

    // Marcador + linha do simulador quando houver destino resolvido
    const destCoords = simulatedAssessment?.resolvedCoords;
    if (destCoords) {
      const destColor =
        simulatedAssessment.effectivePolicy
          ? POLICY_COLOR[simulatedAssessment.effectivePolicy] ?? '#0866ff'
          : '#0866ff';
      const line = L.polyline(
        [
          [originCoords.lat, originCoords.lng],
          [destCoords.lat, destCoords.lng],
        ],
        {
          color: destColor,
          weight: 2.5,
          dashArray: '6, 6',
          opacity: 0.9,
        }
      );
      line.addTo(group);

      const destMarker = L.marker([destCoords.lat, destCoords.lng], {
        icon: createDestinationIcon(destColor),
      });
      destMarker
        .bindPopup(
          `<div style="font-size:12px;line-height:1.35;"><strong>${simulatedAssessment.resolvedLabel ?? 'Destino'}</strong><br/>${simulatedAssessment.uiSummary}</div>`
        )
        .addTo(group);
      boundsPoints.push([destCoords.lat, destCoords.lng]);
    }

    if (destCoords) {
      const bounds = L.latLngBounds(boundsPoints);
      map.fitBounds(bounds, { padding: [44, 44], maxZoom: 14 });
    } else if (maxFiniteRadiusKm > 0) {
      const outer = L.circle([originCoords.lat, originCoords.lng], {
        radius: maxFiniteRadiusKm * 1000,
      });
      map.fitBounds(outer.getBounds(), { padding: [24, 24], maxZoom: 14 });
    } else {
      map.setView([originCoords.lat, originCoords.lng], 12);
    }
  }, [originCoords, originLabel, tiers, simulatedAssessment, Boolean(onOriginDragEnd)]);

  return (
    <div className="space-y-2">
      <div
        className={`relative h-[320px] w-full overflow-hidden rounded-xl border border-fb-divider-subtle bg-fb-surface-alt ${
          isDark ? 'fb-leaflet-dark' : ''
        }`}
      >
        <div
          ref={containerRef}
          className="fb-leaflet-container h-full w-full"
          aria-label="Mapa de cobertura de entrega"
        />

        {!originCoords && (
          <div className="absolute inset-0 z-[500] flex flex-col items-center justify-center bg-fb-surface-alt/90 px-6 text-center backdrop-blur-[2px]">
            <div className="flex h-11 w-11 items-center justify-center rounded-full bg-fb-active text-fb-blue">
              <MapPin className="h-5 w-5" />
            </div>
            <p className="mt-2.5 text-[14px] font-semibold text-fb-primary">
              Defina seu ponto base no mapa
            </p>
            <p className="mt-1 max-w-xs text-[12px] leading-snug text-fb-secondary-text">
              Digite seu CEP ou bairro + cidade acima e clique em <strong>Localizar no mapa</strong>{' '}
              para desenhar seus raios de cobertura.
            </p>
          </div>
        )}
      </div>

      {tileError && originCoords && (
        <p className="text-[11px] text-fb-secondary-text">
          Tiles do OpenStreetMap indisponíveis no momento (offline ou rede bloqueada). Os raios e o
          cálculo GPS continuam funcionando normalmente.
        </p>
      )}
    </div>
  );
}
