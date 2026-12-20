import { normalizeText } from '../productMatcher';
import type { ProductItem, ProductPdfDoc } from '../../shared/types';

export interface ParsedKitPdf {
  fileName: string;
  template: 'kit_v1' | 'kit_v2' | 'generic';
  title: string;
  sku?: string;
  brand?: string;
  description: string;
  rawTags: string[];
  matchKeywords: string[];
  pendingChecks: string[];
  cleanedFullText: string;
  pageCount: number;
}

const MAX_CONTEXT_CHARS = 6000;

const GENERIC_CATEGORY_WORDS = new Set([
  'mouse',
  'gamer',
  'sem',
  'fio',
  'wireless',
  'bluetooth',
  'fone',
  'ouvido',
  'headset',
  'in',
  'ear',
  'intra',
  'auricular',
  'teclado',
  'mecanico',
  'wired',
  'cabo',
  'monitor',
  'full',
  'hd',
  'ips',
  'tela',
  'pc',
  'computador',
  'notebook',
  'memoria',
  'ram',
  'ddr4',
  'ddr3',
  'ddr5',
  'panelas',
  'jogo',
  'kit',
  'berco',
  'colchao',
  'gavetao',
  'preto',
  'preta',
  'branco',
  'branca',
  'azul',
  'ciano',
  'fosco',
  'transparente',
  'bicolor',
  'novo',
  'nova',
  'original',
  'seminovo',
  'seminova',
  'usado',
  'usada',
  'com',
  'para',
  'pro',
  'plus',
  'tri',
  'mode',
  'fps',
  'setup',
  'competitivo',
  'perifericos',
  'recarregavel',
  'ultraleve',
  'ergonomico',
  'microfone',
  'mic',
  'p2',
  'usb',
  'usbc',
  'hdmi',
  'vesa',
  'borda',
  'fina',
  'bordas',
  'finas',
  'retorno',
  'palco',
  'hifi',
  'audio',
  'de',
  'da',
  'do',
  'das',
  'dos',
  'em',
  'por',
  'no',
  'na',
  'cor',
  'modelo',
  'pecas',
  'antiaderente',
  'home',
  'office',
  'informatica',
  'musica',
  'musico',
  'musicos',
  'igreja',
  'jogos',
  'celular',
  'alta',
  'definicao',
  'isolamento',
  'acustico',
  'profissional',
  'destacavel',
  'removivel',
  'padrao',
  'mercado',
  'marketplace',
  'facebook',
  'olx',
]);

export function cleanPdfText(raw: string): string {
  const stripped = raw
    // Remove caracteres invisíveis (Braille blank, zero-width, BOM, soft hyphen)
    .replace(/[\u2800\u200B-\u200F\u202A-\u202E\u2060\uFEFF\u00AD]/g, '')
    .replace(/\u00A0/g, ' ')
    .replace(/\r\n?/g, '\n');

  const lines = stripped.split('\n').map((line) => line.replace(/[ \t]+/g, ' ').trim());

  const filtered = lines.filter((line) => {
    if (!line) return true;
    // Remove rodapés de paginação gerados na exportação do PDF
    if (/^(?:kit de an[uú]ncios?\s*[—-].*(?:p[aá]gina|page)\s*\d+)/i.test(line)) return false;
    if (/^(?:p[aá]gina|page)\s*\d+\s*(?:de|of)\s*\d+$/i.test(line)) return false;
    return true;
  });

  // Colapsa múltiplas linhas em branco consecutivas
  return filtered
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function titleFromFileName(fileName: string): string {
  return fileName
    .replace(/\.pdf$/i, '')
    .replace(/^(?:kit[_\s]+(?:de[_\s]+)?an[uú]ncios?[_\s—-]*)/i, '')
    .replace(/[_]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function extractPendingChecks(text: string): string[] {
  const matches = text.match(/\[[^\]]*(?:conferir|verificar|confirmar|checar)[^\]]*\]/gi) ?? [];
  return Array.from(new Set(matches.map((m) => m.trim())));
}

function extractSection(text: string, startRegex: RegExp, endRegex?: RegExp): string {
  const startMatch = startRegex.exec(text);
  if (!startMatch) return '';
  const afterStart = text.slice(startMatch.index + startMatch[0].length).replace(/^\s+/, '');
  if (!endRegex) return afterStart.trim();
  const endMatch = endRegex.exec(afterStart);
  return (endMatch ? afterStart.slice(0, endMatch.index) : afterStart).trim();
}

function splitTagsList(raw: string): string[] {
  return raw
    .replace(/\n+/g, ' ')
    .split(',')
    .map((t) => t.replace(/\s+/g, ' ').trim())
    .filter((t) => t.length >= 2 && t.length <= 60);
}

function cleanMarketplaceTitle(raw: string): string {
  return raw
    .replace(/\s*[—–-]\s*(?:novo|nova|original(?:\s+e\s+novo)?)$/i, '')
    .replace(/\s+/g, ' ')
    .trim();
}

export function buildSmartKeywords(
  title: string,
  sku: string | undefined,
  brand: string | undefined,
  rawTags: string[]
): string[] {
  const keywords: string[] = [];
  const seen = new Set<string>();

  const add = (value: string) => {
    const trimmed = value.replace(/\s+/g, ' ').trim();
    const norm = normalizeText(trimmed);
    if (!norm || norm.length < 3 || seen.has(norm)) return;
    seen.add(norm);
    keywords.push(trimmed);
  };

  // Tokens de referência do próprio produto (usados para filtrar tags de concorrentes)
  const ownTokens = new Set(
    normalizeText(`${title} ${brand ?? ''} ${sku ?? ''}`)
      .split(' ')
      .filter((t) => t.length >= 2)
  );
  const distinctiveTokens = new Set(
    Array.from(ownTokens).filter((t) => !GENERIC_CATEGORY_WORDS.has(t) && (t.length >= 3 || /\d/.test(t)))
  );

  // 1. SKU exato (se houver)
  if (sku && sku.trim().length >= 4) {
    add(sku.trim());
  }

  // Remove stopwords/preposições soltas no final de uma frase
  const trimEdgeStopwords = (phrase: string): string =>
    phrase
      .split(/\s+/)
      .filter(Boolean)
      .reduce<string[]>((acc, w) => {
        acc.push(w);
        return acc;
      }, [])
      .join(' ')
      .replace(/\s+(?:com|sem|e|de|da|do|das|dos|para|no|na|em|por)$/i, '')
      .trim();

  // 2. Frases principais do próprio título (sem ruído de condição)
  const cleanTitle = cleanMarketplaceTitle(title);
  if (cleanTitle) {
    add(cleanTitle);
    const words = cleanTitle.split(/\s+/).filter(Boolean);
    if (words.length >= 4) {
      // Prefere começar na marca/primeiro token realmente distintivo (não "8GB", "14", "Infantil", "Magnético")
      const isStrongAnchor = (w: string): boolean => {
        const nw = normalizeText(w);
        if (!nw || nw.length < 2 || GENERIC_CATEGORY_WORDS.has(nw)) return false;
        if (/^\d+(?:gb|tb|mhz|pcs|pecas|hz|ms)?$/.test(nw)) return false;
        if (brand && normalizeText(brand).split(' ').includes(nw)) return true;
        return true;
      };
      const firstDistinctive = words.findIndex(isStrongAnchor);
      if (firstDistinctive >= 0) {
        const coreSlice = trimEdgeStopwords(
          words.slice(firstDistinctive, Math.min(words.length, firstDistinctive + 5)).join(' ')
        );
        if (coreSlice.split(/\s+/).length >= 2) add(coreSlice);
        const shorterSlice = trimEdgeStopwords(
          words.slice(firstDistinctive, Math.min(words.length, firstDistinctive + 4)).join(' ')
        );
        if (shorterSlice.split(/\s+/).length >= 2) add(shorterSlice);
      }
    }
  }

  // 3. Tags do PDF que pertencem de fato ao produto (descarta concorrentes como Logitech/Samsung/AOC!)
  for (const tag of rawTags) {
    if (keywords.length >= 8) break;
    const tagTokens = normalizeText(tag)
      .split(' ')
      .filter((t) => t.length >= 2);
    if (tagTokens.length < 2) continue;

    const allBelongOrGeneric = tagTokens.every(
      (t) => ownTokens.has(t) || GENERIC_CATEGORY_WORDS.has(t)
    );
    if (!allBelongOrGeneric) continue;

    const distinctiveCount = tagTokens.filter((t) => distinctiveTokens.has(t)).length;
    if (distinctiveCount === 0) continue;

    // Evita tags muito amplas (ex.: "fone kz") quando o produto tem mais tokens de modelo
    if (distinctiveTokens.size >= 3 && distinctiveCount < 2) continue;

    add(tag);
  }

  return keywords.slice(0, 8);
}

export function parseKitAnuncioPdf(
  rawText: string,
  fileName: string,
  pageCount = 1
): ParsedKitPdf {
  const fullClean = cleanPdfText(rawText);
  const cleanedFullText = fullClean.slice(0, MAX_CONTEXT_CHARS);
  const fallbackTitle = titleFromFileName(fileName) || 'Produto importado';
  const pendingChecks = extractPendingChecks(fullClean);

  // Template A: "1. CÓDIGO SKU" / "3. TÍTULO(S) PADRÃO" / "5. DESCRIÇÃO — FACEBOOK MARKETPLACE" / "8. ou 9. TAGS"
  const isTemplateV1 =
    /C[OÓ]DIGO\s+SKU/i.test(fullClean) &&
    /T[IÍ]TULOS?\s+PADR[AÃ]O/i.test(fullClean) &&
    /DESCRI[CÇ][AÃ]O\s*[—–-]\s*FACEBOOK\s+MARKETPLACE/i.test(fullClean);

  if (isTemplateV1) {
    const skuBlock = extractSection(
      fullClean,
      /1\.\s*C[OÓ]DIGO\s+SKU[^\n]*/i,
      /\n2\.\s*MARCA/i
    );
    const brandBlock = extractSection(
      fullClean,
      /2\.\s*MARCA[^\n]*/i,
      /\n3\.\s*T[IÍ]TULO/i
    );
    const titleBlock = extractSection(
      fullClean,
      /3\.\s*T[IÍ]TULOS?\s+PADR[AÃ]O[^\n]*/i,
      /\n4\.\s*T[IÍ]TULO/i
    );
    const fbDescBlock = extractSection(
      fullClean,
      /5\.\s*DESCRI[CÇ][AÃ]O\s*[—–-]\s*FACEBOOK\s+MARKETPLACE[^\n]*/i,
      /\n6\.\s*DESCRI[CÇ][AÃ]O/i
    );
    const tagsBlock = extractSection(
      fullClean,
      /[89]\.\s*(?:\d+\s*)?TAGS[^\n]*/i,
      /\n5\.\s*DESCRI[CÇ][AÃ]O/i
    );

    const skuLines = skuBlock
      .split('\n')
      .map((l) => l.trim())
      .filter((l) => l && !/^Campo\s+Informa[cç][aã]o$/i.test(l));
    const skuRawLine = skuLines[0] ?? '';
    const sku = skuRawLine.replace(/^1\.\s*C[oó]digo\s+SKU\s*/i, '').trim() || undefined;
    const brandRawLine = brandBlock.split('\n')[0]?.trim() ?? '';
    const brand = brandRawLine.replace(/^2\.\s*Marca\s*/i, '').trim() || undefined;

    // Suporta tanto linha única quanto tabela "Conta 1 / OLX <Título>"
    const titleLines = titleBlock
      .split('\n')
      .map((l) => l.trim())
      .filter((l) => l && !/^Conta\s*\/\s*Plataforma/i.test(l));
    const rawTitleLine = titleLines[0] ?? '';
    const title =
      rawTitleLine.replace(/^Conta\s*1(?:\s*\/\s*OLX)?\s+/i, '').trim() || fallbackTitle;
    const rawTags = tagsBlock ? splitTagsList(tagsBlock) : [];

    const descParts: string[] = [];
    if (brand) descParts.push(`Marca: ${brand}`);
    if (sku) descParts.push(`SKU: ${sku}`);
    if (fbDescBlock) descParts.push('', fbDescBlock.trim());
    const description = (descParts.join('\n').trim() || cleanedFullText).slice(0, MAX_CONTEXT_CHARS);

    return {
      fileName,
      template: 'kit_v1',
      title,
      sku,
      brand,
      description,
      rawTags,
      matchKeywords: buildSmartKeywords(title, sku, brand, rawTags),
      pendingChecks,
      cleanedFullText,
      pageCount,
    };
  }

  // Template B: "1. Ficha Técnica do Produto" / "2. Facebook Marketplace — Conta 1" / "TÍTULO SUGERIDO"
  const isTemplateV2 =
    /Ficha\s+T[eé]cnica\s+do\s+Produto/i.test(fullClean) ||
    /Facebook\s+Marketplace\s*[—–-]\s*Conta\s*1/i.test(fullClean);

  if (isTemplateV2) {
    const specsBlock = extractSection(
      fullClean,
      /1\.\s*Ficha\s+T[eé]cnica[^\n]*/i,
      /\n2\.\s*Facebook\s+Marketplace/i
    );
    const account1Block = extractSection(
      fullClean,
      /2\.\s*Facebook\s+Marketplace[^\n]*/i,
      /\n3\.\s*Facebook\s+Marketplace|\n4\.\s*OLX/i
    );
    const titleBlock = extractSection(
      account1Block,
      /T[IÍ]TULO\s+SUGERIDO[^\n]*/i,
      /\nDESCRI[CÇ][AÃ]O/i
    );
    const descBlock = extractSection(
      account1Block,
      /DESCRI[CÇ][AÃ]O[^\n]*/i,
      /\nTags\s*\(/i
    );
    const tagsBlock = extractSection(account1Block, /Tags\s*\([^)]*\)\s*:?\s*/i);

    const title = titleBlock.split('\n')[0]?.trim() || fallbackTitle;
    const rawTags = tagsBlock ? splitTagsList(tagsBlock) : [];

    const descParts: string[] = [];
    if (specsBlock) {
      descParts.push('Ficha Técnica:', specsBlock.trim());
    }
    if (descBlock) {
      if (descParts.length > 0) descParts.push('');
      descParts.push(descBlock.trim());
    }
    const description = (descParts.join('\n').trim() || cleanedFullText).slice(0, MAX_CONTEXT_CHARS);

    return {
      fileName,
      template: 'kit_v2',
      title,
      description,
      rawTags,
      matchKeywords: buildSmartKeywords(title, undefined, undefined, rawTags),
      pendingChecks,
      cleanedFullText,
      pageCount,
    };
  }

  // Fallback genérico para qualquer outro PDF de produto/manual
  return {
    fileName,
    template: 'generic',
    title: fallbackTitle,
    description: cleanedFullText,
    rawTags: [],
    matchKeywords: buildSmartKeywords(fallbackTitle, undefined, undefined, []),
    pendingChecks,
    cleanedFullText,
    pageCount,
  };
}

export function buildPdfDocFromParsed(parsed: ParsedKitPdf): ProductPdfDoc {
  // Para PDFs estruturados (Kit de Anúncio), guarda o texto limpo sem repetir OLX/Instagram/WhatsApp
  const compactText =
    parsed.template === 'generic' ? parsed.cleanedFullText : parsed.description;

  return {
    id: crypto.randomUUID(),
    fileName: parsed.fileName,
    pageCount: parsed.pageCount,
    extractedText: compactText.slice(0, MAX_CONTEXT_CHARS),
    sku: parsed.sku,
    brand: parsed.brand,
    pendingChecks: parsed.pendingChecks.length > 0 ? parsed.pendingChecks : undefined,
    importedAt: Date.now(),
  };
}

export function buildProductFromParsedPdf(parsed: ParsedKitPdf): ProductItem {
  const doc = buildPdfDocFromParsed(parsed);
  return {
    id: crypto.randomUUID(),
    title: parsed.title,
    listingUrlOrId: '',
    matchKeywords: parsed.matchKeywords,
    status: 'available',
    listedPrice: undefined,
    minPrice: undefined,
    minPricePolicy: 'never_reveal_auto',
    description: parsed.description,
    pickupOverride: '',
    deliveryOverride: '',
    faqs: [],
    pdfDocuments: [doc],
    updatedAt: Date.now(),
  };
}
