import { fastStableHash } from '../shared/hash';
import type { ProductItem, ProductStatus } from '../shared/types';
import { buildSmartKeywords } from './pdf/kitAnuncioParser';
import { extractListingId, normalizeText } from './productMatcher';

export interface ListingAttribute {
  label: string;
  value: string;
}

export interface RawSellerListingSummary {
  listingId: string;
  listingUrl: string;
  title: string;
  priceText?: string;
  listedPrice?: number;
  status: ProductStatus;
  isDraft?: boolean;
  isRejected?: boolean;
  statusText?: string;
}

export interface RawSellerListingDetail extends RawSellerListingSummary {
  description: string;
  condition?: string;
  attributes?: ListingAttribute[];
  locationText?: string;
  hasRelayData?: boolean;
}

export interface ListingMergeOutcome {
  products: ProductItem[];
  productId: string;
  outcome: 'created' | 'updated' | 'unchanged';
  shouldStudyWithAI: boolean;
}

export function buildCanonicalListingUrl(listingId: string): string {
  return `https://www.facebook.com/marketplace/item/${listingId}/`;
}

export function cleanMarketplaceText(raw: string): string {
  return raw
    .replace(/[\u2800\u200B-\u200F\u202A-\u202E\u2060\uFEFF\u00AD]/g, '')
    .replace(/\u00A0/g, ' ')
    .replace(/\r\n?/g, '\n')
    .split('\n')
    .map((line) => line.replace(/[ \t]+/g, ' ').trim())
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function decodeHtmlEntities(raw: string): string {
  return raw
    .replace(/&quot;/g, '"')
    .replace(/&#34;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#39;/g, "'")
    .replace(/&#x27;/gi, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&');
}

export function parseMarketplacePrice(
  raw?: string | number | null,
  isApiAmount = false
): number | undefined {
  if (typeof raw === 'number') {
    return Number.isFinite(raw) && raw >= 0 ? raw : undefined;
  }
  if (typeof raw !== 'string') return undefined;

  const cleaned = raw.replace(/\u00A0/g, ' ').trim();
  if (!cleaned) return undefined;

  if (/^(?:gratuito|gr[aá]tis|free)$/i.test(cleaned)) {
    return 0;
  }

  // Valor numérico vindo diretamente de campos como `listing_price.amount` ("230.00")
  if (isApiAmount && /^\d+(?:\.\d{1,2})?$/.test(cleaned)) {
    const num = Number(cleaned);
    return Number.isFinite(num) && num >= 0 ? num : undefined;
  }

  const match = cleaned.match(/(\d{1,3}(?:[.,]\d{3})*(?:[.,]\d{1,2})?|\d+(?:[.,]\d{1,2})?)/);
  if (!match) return undefined;

  let numStr = match[1];
  const lastComma = numStr.lastIndexOf(',');
  const lastDot = numStr.lastIndexOf('.');

  if (lastComma >= 0 && lastDot >= 0) {
    // Ex.: "1.250,50" vs "1,250.50"
    if (lastComma > lastDot) {
      numStr = numStr.replace(/\./g, '').replace(',', '.');
    } else {
      numStr = numStr.replace(/,/g, '');
    }
  } else if (lastComma >= 0) {
    const decimals = numStr.slice(lastComma + 1);
    if (decimals.length <= 2) {
      numStr = numStr.replace(',', '.');
    } else {
      numStr = numStr.replace(/,/g, '');
    }
  } else if (lastDot >= 0) {
    const decimals = numStr.slice(lastDot + 1);
    // No BR, "R$ 1.250" usa ponto como separador de milhar
    if (decimals.length === 3 && !isApiAmount) {
      numStr = numStr.replace(/\./g, '');
    }
  }

  const value = Number(numStr);
  if (!Number.isFinite(value) || value < 0) return undefined;
  return Number.isInteger(value) ? value : Number(value.toFixed(2));
}

export function normalizeListingStatus(input: {
  isSold?: boolean;
  isPending?: boolean;
  isDraft?: boolean;
  isLive?: boolean;
  isRejected?: boolean;
  statusText?: string;
}): { status: ProductStatus; isDraft: boolean; isRejected: boolean } {
  const txt = normalizeText(input.statusText ?? '');

  const isDraft =
    Boolean(input.isDraft) ||
    /\b(?:rascunho|draft)\b/.test(txt);

  const isRejected =
    Boolean(input.isRejected) ||
    /(?:rejeitam|rejeitad|violar nossas regras|violat|rejected|not approved|nao aprovado|listing was removed|classificado removido|negad[oa]|desativad[oa]|expirad[oa]|expired)/.test(
      txt
    );

  if (
    input.isSold ||
    /\b(?:vendido|vendida|sold|esgotado|out of stock)\b/.test(txt)
  ) {
    return { status: 'sold', isDraft, isRejected };
  }

  if (
    input.isPending ||
    /\b(?:pendente|reservado|reservada|pending)\b/.test(txt)
  ) {
    return { status: 'reserved', isDraft, isRejected };
  }

  if (input.isLive === false && !isDraft && /\b(?:unavailable|indisponivel)\b/.test(txt)) {
    return { status: 'sold', isDraft, isRejected };
  }

  return { status: 'available', isDraft, isRejected };
}

function readStringField(obj: Record<string, unknown>, keys: string[]): string | undefined {
  for (const key of keys) {
    const val = obj[key];
    if (typeof val === 'string' && val.trim()) {
      return cleanMarketplaceText(val);
    }
    if (val && typeof val === 'object' && !Array.isArray(val)) {
      const nestedText = (val as Record<string, unknown>).text;
      if (typeof nestedText === 'string' && nestedText.trim()) {
        return cleanMarketplaceText(nestedText);
      }
    }
  }
  return undefined;
}

function readBoolField(obj: Record<string, unknown>, keys: string[]): boolean | undefined {
  for (const key of keys) {
    if (typeof obj[key] === 'boolean') return obj[key] as boolean;
  }
  return undefined;
}

function extractPriceFromNode(obj: Record<string, unknown>): {
  priceText?: string;
  listedPrice?: number;
} {
  const priceObj =
    (obj.listing_price as Record<string, unknown> | undefined) ??
    (obj.formatted_price as Record<string, unknown> | undefined) ??
    (obj.price as Record<string, unknown> | undefined);

  if (priceObj && typeof priceObj === 'object') {
    const formatted =
      typeof priceObj.formatted_amount === 'string'
        ? priceObj.formatted_amount
        : typeof priceObj.text === 'string'
          ? priceObj.text
          : typeof priceObj.formatted_amount_zeros_stripped === 'string'
            ? priceObj.formatted_amount_zeros_stripped
            : undefined;
    const rawAmount =
      typeof priceObj.amount === 'string' || typeof priceObj.amount === 'number'
        ? priceObj.amount
        : typeof priceObj.amount_with_offset_in_currency === 'string'
          ? priceObj.amount_with_offset_in_currency
          : undefined;

    const parsed =
      parseMarketplacePrice(formatted, false) ??
      parseMarketplacePrice(rawAmount, true);
    return {
      priceText: formatted?.trim(),
      listedPrice: parsed,
    };
  }

  if (typeof obj.formatted_price === 'string') {
    return {
      priceText: obj.formatted_price.trim(),
      listedPrice: parseMarketplacePrice(obj.formatted_price, false),
    };
  }

  if (typeof obj.price === 'string' || typeof obj.price === 'number') {
    return {
      priceText: String(obj.price).trim(),
      listedPrice: parseMarketplacePrice(obj.price, typeof obj.price === 'number'),
    };
  }

  return {};
}

function extractAttributesFromNode(obj: Record<string, unknown>): ListingAttribute[] {
  const attrs: ListingAttribute[] = [];
  const seen = new Set<string>();

  const pushAttr = (label?: string, value?: string) => {
    const l = label ? cleanMarketplaceText(label) : '';
    const v = value ? cleanMarketplaceText(value) : '';
    if (!l || !v) return;
    const key = `${l.toLowerCase()}::${v.toLowerCase()}`;
    if (seen.has(key)) return;
    seen.add(key);
    attrs.push({ label: l, value: v });
  };

  const candidates = [obj.attribute_data, obj.listing_details, obj.attributes];
  for (const list of candidates) {
    if (!Array.isArray(list)) continue;
    for (const item of list) {
      if (!item || typeof item !== 'object') continue;
      const rec = item as Record<string, unknown>;
      const label = readStringField(rec, ['attribute_name', 'label', 'name', 'title']);
      const value = readStringField(rec, ['value', 'attribute_value', 'display_value', 'text']);
      pushAttr(label, value);
    }
  }

  return attrs;
}

const CONDITION_MAP: Record<string, string> = {
  new: 'Novo',
  used_like_new: 'Usado - estado de novo',
  used_good: 'Usado - bom estado',
  used_fair: 'Usado - estado razoável',
  refurbished: 'Recondicionado',
};

function normalizeConditionText(raw?: string): string | undefined {
  if (!raw) return undefined;
  const trimmed = cleanMarketplaceText(raw);
  if (!trimmed) return undefined;
  const mapped = CONDITION_MAP[trimmed.toLowerCase()];
  return mapped ?? trimmed;
}

export interface RelayExtractedListing extends RawSellerListingDetail {
  hasRichDescription: boolean;
}

function scoreRelayCandidate(item: RelayExtractedListing): number {
  let score = 0;
  if (item.hasRichDescription) score += 20;
  if (item.title && item.title !== 'Anúncio Marketplace') score += 8;
  if (item.listedPrice !== undefined) score += 4;
  if (item.condition) score += 3;
  if ((item.attributes?.length ?? 0) > 0) score += 3;
  if (item.locationText) score += 1;
  return score;
}

export function extractListingsFromRelayJson(root: unknown): RelayExtractedListing[] {
  const byId = new Map<string, RelayExtractedListing>();
  const visited = new Set<object>();
  let visitedNodes = 0;
  const MAX_VISITED_NODES = 150_000;

  const walk = (node: unknown, depth: number) => {
    if (!node || typeof node !== 'object' || depth > 28 || visitedNodes >= MAX_VISITED_NODES) return;
    if (visited.has(node)) return;
    visited.add(node);
    visitedNodes++;

    if (Array.isArray(node)) {
      for (const child of node) {
        walk(child, depth + 1);
      }
      return;
    }

    const obj = node as Record<string, unknown>;
    const rawId =
      typeof obj.id === 'string' && /^\d{8,}$/.test(obj.id.trim())
        ? obj.id.trim()
        : typeof obj.listing_id === 'string' && /^\d{8,}$/.test(obj.listing_id.trim())
          ? obj.listing_id.trim()
          : undefined;

    const hasMarketplaceMarker =
      'marketplace_listing_title' in obj ||
      'redacted_description' in obj ||
      'listing_price' in obj ||
      'is_sold' in obj ||
      'is_pending' in obj ||
      'is_draft' in obj ||
      'marketplace_listing_seller' in obj ||
      (typeof obj.__typename === 'string' && /marketplace|commerce/i.test(obj.__typename));

    if (rawId && hasMarketplaceMarker) {
      const title =
        readStringField(obj, ['marketplace_listing_title', 'custom_title', 'title', 'name']) ?? '';
      const description =
        readStringField(obj, [
          'redacted_description',
          'marketplace_listing_description',
          'description',
        ]) ?? '';
      const { priceText, listedPrice } = extractPriceFromNode(obj);

      const statusText = readStringField(obj, ['status_text', 'availability', 'delivery_type']);
      // IMPORTANTE: NÃO usar `is_hidden` (no Facebook Marketplace isso significa "Ocultar dos amigos")
      const isRejectedFlag = readBoolField(obj, ['is_rejected', 'listing_is_rejected', 'is_removed']);
      const { status, isDraft, isRejected } = normalizeListingStatus({
        isSold: readBoolField(obj, ['is_sold']),
        isPending: readBoolField(obj, ['is_pending']),
        isDraft: readBoolField(obj, ['is_draft']),
        isLive: readBoolField(obj, ['is_live']),
        isRejected: isRejectedFlag,
        statusText,
      });

      const condition = normalizeConditionText(
        readStringField(obj, ['condition', 'item_condition'])
      );
      const attributes = extractAttributesFromNode(obj);
      const locationText = readStringField(obj, [
        'location_text',
        'reverse_geocode_detailed',
        'city',
      ]);

      if (title || description) {
        const candidate: RelayExtractedListing = {
          listingId: rawId,
          listingUrl: buildCanonicalListingUrl(rawId),
          title: title || 'Anúncio Marketplace',
          priceText,
          listedPrice,
          status,
          isDraft,
          isRejected: isRejected || undefined,
          statusText,
          description,
          condition,
          attributes: attributes.length > 0 ? attributes : undefined,
          locationText,
          hasRichDescription: description.length > 0,
        };

        const existing = byId.get(rawId);
        if (!existing || scoreRelayCandidate(candidate) > scoreRelayCandidate(existing)) {
          byId.set(rawId, {
            ...(existing ?? {}),
            ...candidate,
            title:
              candidate.title !== 'Anúncio Marketplace'
                ? candidate.title
                : existing?.title ?? candidate.title,
            status: candidate.status,
            isDraft: Boolean(existing?.isDraft || candidate.isDraft),
            isRejected: Boolean(existing?.isRejected || candidate.isRejected) || undefined,
            description: candidate.description || existing?.description || '',
            listedPrice: candidate.listedPrice ?? existing?.listedPrice,
            priceText: candidate.priceText ?? existing?.priceText,
            condition: candidate.condition ?? existing?.condition,
            attributes: candidate.attributes ?? existing?.attributes,
            locationText: candidate.locationText ?? existing?.locationText,
            hasRichDescription: Boolean(candidate.description || existing?.description),
          });
        }
      }
    }

    for (const value of Object.values(obj)) {
      if (value && typeof value === 'object') {
        walk(value, depth + 1);
      }
    }
  };

  walk(root, 0);
  return Array.from(byId.values());
}

function extractMetaTagContent(html: string, key: string): string | undefined {
  const headEnd = html.indexOf('</head>');
  const scope =
    headEnd > 0 ? html.slice(0, Math.min(headEnd + 7, 65_536)) : html.slice(0, 65_536);
  const keyLower = key.toLowerCase();
  const metaRegex = /<meta\b[^>]*>/gi;
  let m: RegExpExecArray | null;
  while ((m = metaRegex.exec(scope)) !== null) {
    const tag = m[0];
    const nameMatch = tag.match(/\b(?:property|name)\s*=\s*(?:"([^"]*)"|'([^']*)')/i);
    const attrName = (nameMatch?.[1] ?? nameMatch?.[2] ?? '').trim().toLowerCase();
    if (attrName !== keyLower) continue;
    const contentMatch = tag.match(/\bcontent\s*=\s*(?:"([^"]*)"|'([^']*)')/i);
    const rawContent = contentMatch?.[1] ?? contentMatch?.[2];
    if (rawContent) {
      const decoded = cleanMarketplaceText(decodeHtmlEntities(rawContent));
      if (decoded) return decoded;
    }
  }
  return undefined;
}

export function parseMarketplaceItemHtml(
  html: string,
  listingId: string
): RawSellerListingDetail | null {
  if (!html || typeof html !== 'string') return null;

  const cleanId = extractListingId(listingId) ?? listingId.trim();
  const candidates: RelayExtractedListing[] = [];

  // Varredura linear sem regex de backtracking sobre blocos <script type="application/json">
  let cursor = 0;
  const lowerHtml = html.toLowerCase();
  while (cursor < html.length) {
    const scriptStart = lowerHtml.indexOf('<script', cursor);
    if (scriptStart === -1) break;
    const openEnd = html.indexOf('>', scriptStart);
    if (openEnd === -1) break;
    const closeStart = lowerHtml.indexOf('</script>', openEnd + 1);
    if (closeStart === -1) break;
    cursor = closeStart + 9;

    const openTag = lowerHtml.slice(scriptStart, openEnd + 1);
    if (!openTag.includes('application/json')) continue;

    const rawJson = html.slice(openEnd + 1, closeStart).trim();
    if (!rawJson || !rawJson.startsWith('{')) continue;
    // Ignora scripts que claramente não mencionam Marketplace ou descrição/preço
    if (
      !rawJson.includes(cleanId) &&
      !rawJson.includes('redacted_description') &&
      !rawJson.includes('marketplace_listing_title')
    ) {
      continue;
    }
    try {
      const parsed = JSON.parse(rawJson) as unknown;
      candidates.push(...extractListingsFromRelayJson(parsed));
    } catch {
      // Ignora blocos JSON malformados
    }
  }

  const exact = candidates.find((c) => c.listingId === cleanId && c.hasRichDescription);
  const exactAny = candidates.find((c) => c.listingId === cleanId);
  const bestWithDesc = candidates.find((c) => c.hasRichDescription);
  const picked = exact ?? exactAny ?? bestWithDesc;

  const ogTitleRaw = extractMetaTagContent(html, 'og:title');
  const ogDescRaw = extractMetaTagContent(html, 'og:description');
  const ogTitle = ogTitleRaw
    ? ogTitleRaw.replace(/\s*\|\s*Facebook\s*$/i, '').replace(/\s*-\s*Marketplace\s*$/i, '').trim()
    : undefined;

  if (picked && (picked.hasRichDescription || picked.title !== 'Anúncio Marketplace')) {
    return {
      listingId: cleanId,
      listingUrl: buildCanonicalListingUrl(cleanId),
      title:
        picked.title && picked.title !== 'Anúncio Marketplace'
          ? picked.title
          : ogTitle || 'Anúncio Marketplace',
      priceText: picked.priceText,
      listedPrice: picked.listedPrice,
      status: picked.status,
      isDraft: picked.isDraft,
      isRejected: picked.isRejected,
      statusText: picked.statusText,
      description: picked.description || ogDescRaw || '',
      condition: picked.condition,
      attributes: picked.attributes,
      locationText: picked.locationText,
      hasRelayData: true,
    };
  }

  if (ogTitle || ogDescRaw) {
    return {
      listingId: cleanId,
      listingUrl: buildCanonicalListingUrl(cleanId),
      title: ogTitle || 'Anúncio Marketplace',
      listedPrice: parseMarketplacePrice(ogTitleRaw ?? '', false),
      status: 'available',
      description: ogDescRaw || '',
    };
  }

  return null;
}

export function buildRawListingDescription(detail: RawSellerListingDetail): string {
  const parts: string[] = [];
  if (detail.condition) {
    parts.push(`Condição: ${detail.condition}`);
  }
  if (detail.attributes && detail.attributes.length > 0) {
    for (const attr of detail.attributes) {
      if (attr.label && attr.value) {
        if (detail.condition && /^(?:condi[cç][aã]o|condition|estado)$/i.test(attr.label)) {
          continue;
        }
        parts.push(`${attr.label}: ${attr.value}`);
      }
    }
  }

  const cleanDesc = cleanMarketplaceText(detail.description);
  if (cleanDesc) {
    if (parts.length > 0) parts.push('');
    parts.push(cleanDesc);
  }

  return parts.join('\n').trim().slice(0, 6000);
}

export function computeListingContentHash(detail: RawSellerListingDetail): string {
  const attrStr = (detail.attributes ?? [])
    .map((a) => `${normalizeText(a.label)}:${normalizeText(a.value)}`)
    .sort()
    .join('|');
  const payload = [
    normalizeText(detail.title),
    normalizeText(detail.condition ?? ''),
    attrStr,
    cleanMarketplaceText(detail.description).toLowerCase(),
  ].join('||');
  return fastStableHash(payload);
}

export function mergeListingIntoProducts(
  products: ProductItem[],
  detail: RawSellerListingDetail,
  now = Date.now()
): ListingMergeOutcome {
  const nextList = [...products];
  const canonicalUrl = buildCanonicalListingUrl(detail.listingId);
  const contentHash = computeListingContentHash(detail);
  const rawDescription = buildRawListingDescription(detail);
  const cleanTitle = cleanMarketplaceText(detail.title) || 'Anúncio Marketplace';

  // 1. Correspondência exata pelo ID do anúncio
  let idx = nextList.findIndex(
    (p) => extractListingId(p.listingUrlOrId) === detail.listingId
  );

  // 2. Vinculação por título exato (normalizado) apenas em produtos ainda sem listingId
  if (idx < 0) {
    const normIncomingTitle = normalizeText(cleanTitle);
    if (normIncomingTitle.length >= 3) {
      idx = nextList.findIndex(
        (p) =>
          !extractListingId(p.listingUrlOrId) &&
          normalizeText(p.title) === normIncomingTitle
      );
    }
  }

  if (idx < 0) {
    const created: ProductItem = {
      id: crypto.randomUUID(),
      title: cleanTitle,
      listingUrlOrId: canonicalUrl,
      matchKeywords: buildSmartKeywords(cleanTitle, undefined, undefined, []),
      status: detail.status,
      listedPrice: detail.listedPrice,
      minPrice: undefined,
      minPricePolicy: 'never_reveal_auto',
      description: rawDescription,
      pickupOverride: '',
      deliveryOverride: '',
      faqs: [],
      pdfDocuments: [],
      listingCondition: detail.condition,
      syncedFromMarketplaceAt: now,
      syncedListingHash: contentHash,
      updatedAt: now,
    };

    return {
      products: [created, ...nextList],
      productId: created.id,
      outcome: 'created',
      shouldStudyWithAI: true,
    };
  }

  const existing = nextList[idx];
  const wasPreviouslySynced = Boolean(existing.syncedListingHash);
  const hasPdf = (existing.pdfDocuments?.length ?? 0) > 0;
  const contentChangedOnFb = wasPreviouslySynced && existing.syncedListingHash !== contentHash;

  const updated: ProductItem = {
    ...existing,
    listingUrlOrId: canonicalUrl,
    status: detail.status,
    listedPrice: detail.listedPrice !== undefined ? detail.listedPrice : existing.listedPrice,
    listingCondition: detail.condition ?? existing.listingCondition,
    syncedFromMarketplaceAt: now,
    syncedListingHash: contentHash,
  };

  let shouldStudyWithAI = false;

  if (!wasPreviouslySynced) {
    // Produto pré-existente (ex.: importado via PDF ou manual) sendo vinculado agora ao anúncio do FB
    if (!existing.description.trim() && rawDescription) {
      updated.description = rawDescription;
      shouldStudyWithAI = !hasPdf && !existing.lastStudiedAt;
    } else if (!existing.lastStudiedAt && !hasPdf) {
      shouldStudyWithAI = true;
    }
    if (existing.matchKeywords.length === 0) {
      updated.matchKeywords = buildSmartKeywords(cleanTitle, undefined, undefined, []);
    }
  } else if (contentChangedOnFb) {
    // Título, condição ou descrição mudou no Facebook: atualiza e agenda re-estudo com IA
    updated.title = cleanTitle;
    if (rawDescription) {
      updated.description = rawDescription;
    }
    shouldStudyWithAI = true;
  }

  const metaChanged =
    existing.listingUrlOrId !== updated.listingUrlOrId ||
    existing.status !== updated.status ||
    existing.listedPrice !== updated.listedPrice ||
    existing.listingCondition !== updated.listingCondition ||
    existing.title !== updated.title ||
    existing.description !== updated.description ||
    !wasPreviouslySynced;

  if (metaChanged) {
    updated.updatedAt = now;
  }

  nextList[idx] = updated;

  return {
    products: nextList,
    productId: updated.id,
    outcome: metaChanged ? 'updated' : 'unchanged',
    shouldStudyWithAI,
  };
}
