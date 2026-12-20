import type { ProductItem } from '../shared/types';

export interface ProductMatchResult {
  product: ProductItem | null;
  score: number;
  matchSource: 'listing_id' | 'keyword' | 'title_similarity' | 'none';
}

const STOPWORDS = new Set([
  'de',
  'da',
  'do',
  'das',
  'dos',
  'e',
  'em',
  'no',
  'na',
  'nos',
  'nas',
  'para',
  'pra',
  'com',
  'sem',
  'por',
  'um',
  'uma',
  'uns',
  'umas',
  'o',
  'a',
  'os',
  'as',
  'vendo',
  'vende',
  'novo',
  'nova',
  'usado',
  'usada',
  'seminovo',
  'seminova',
  'otimo',
  'estado',
]);

export function extractListingId(input?: string | null): string | undefined {
  if (!input) return undefined;
  const trimmed = input.trim();
  const urlMatch = trimmed.match(/\/marketplace\/item\/(\d{6,})/i);
  if (urlMatch) return urlMatch[1];
  const pureDigits = trimmed.match(/^(\d{8,})$/);
  if (pureDigits) return pureDigits[1];
  return undefined;
}

export function cleanTextBlock(raw: string): string {
  return raw
    // Remove caracteres invisíveis (Braille blank, zero-width, BOM, soft hyphen)
    .replace(/[\u2800\u200B-\u200F\u202A-\u202E\u2060\uFEFF\u00AD]/g, '')
    .replace(/\u00A0/g, ' ')
    .replace(/\r\n?/g, '\n')
    .split('\n')
    .map((line) => line.replace(/[ \t]+/g, ' ').trim())
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

export function normalizeText(text: string): string {
  return text
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function tokenizeSignificant(text: string): string[] {
  const norm = normalizeText(text);
  if (!norm) return [];
  return norm
    .split(' ')
    .filter((token) => token.length >= 2 && !STOPWORDS.has(token));
}

function tokenDiceSimilarity(aTokens: string[], bTokens: string[]): number {
  if (aTokens.length === 0 || bTokens.length === 0) return 0;
  const setA = new Set(aTokens);
  const setB = new Set(bTokens);
  let overlap = 0;
  for (const token of setA) {
    if (setB.has(token)) overlap++;
  }
  return (2 * overlap) / (setA.size + setB.size);
}

export function matchProduct(
  products: ProductItem[],
  listingTitle: string,
  listingId?: string
): ProductMatchResult {
  if (products.length === 0) {
    return { product: null, score: 0, matchSource: 'none' };
  }

  const targetListingId = extractListingId(listingId);

  // 1. Correspondência exata por ID do anúncio no Facebook Marketplace
  if (targetListingId) {
    for (const product of products) {
      const productListingId = extractListingId(product.listingUrlOrId);
      if (productListingId && productListingId === targetListingId) {
        return { product, score: 1, matchSource: 'listing_id' };
      }
    }
  }

  const normalizedTitle = normalizeText(listingTitle);
  if (!normalizedTitle) {
    return { product: null, score: 0, matchSource: 'none' };
  }

  // 2. Correspondência por palavras-chave cadastradas no produto
  let bestKeywordMatch: { product: ProductItem; score: number } | null = null;
  for (const product of products) {
    const keywords = product.matchKeywords
      .map((kw) => normalizeText(kw))
      .filter((kw) => kw.length >= 2);
    if (keywords.length === 0) continue;

    let matchedCount = 0;
    let longestMatchLen = 0;
    for (const kw of keywords) {
      if (normalizedTitle.includes(kw)) {
        matchedCount++;
        if (kw.length > longestMatchLen) longestMatchLen = kw.length;
      }
    }
    if (matchedCount > 0) {
      const ratio = matchedCount / keywords.length;
      const score = Math.min(0.98, 0.72 + ratio * 0.2 + Math.min(0.06, longestMatchLen / 200));
      if (!bestKeywordMatch || score > bestKeywordMatch.score) {
        bestKeywordMatch = { product, score };
      }
    }
  }

  if (bestKeywordMatch) {
    return {
      product: bestKeywordMatch.product,
      score: Number(bestKeywordMatch.score.toFixed(3)),
      matchSource: 'keyword',
    };
  }

  // 3. Similaridade fuzzy por tokens do título do produto
  const listingTokens = tokenizeSignificant(listingTitle);
  let bestTitleMatch: { product: ProductItem; score: number } | null = null;

  for (const product of products) {
    const productTokens = tokenizeSignificant(product.title);
    const dice = tokenDiceSimilarity(listingTokens, productTokens);
    const exactSubstring =
      normalizedTitle.includes(normalizeText(product.title)) ||
      normalizeText(product.title).includes(normalizedTitle);
    const score = exactSubstring ? Math.max(dice, 0.85) : dice;

    if (score >= 0.55 && (!bestTitleMatch || score > bestTitleMatch.score)) {
      bestTitleMatch = { product, score };
    }
  }

  if (bestTitleMatch) {
    return {
      product: bestTitleMatch.product,
      score: Number(bestTitleMatch.score.toFixed(3)),
      matchSource: 'title_similarity',
    };
  }

  return { product: null, score: 0, matchSource: 'none' };
}
