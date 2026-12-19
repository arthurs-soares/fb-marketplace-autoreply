import type { SelectorOverrides } from '../shared/types';
import { queryFirstByKey } from './selectors';

export interface MarketplaceCheckResult {
  isMarketplace: boolean;
  signal: string;
}

const MARKETPLACE_BANNER_PHRASES = [
  'ver anúncio',
  'ver anuncio',
  'view listing',
  'marcar como pendente',
  'mark as pending',
  'marcar como vendido',
  'mark as sold',
  'criar plano',
  'create plan',
  'marketplace',
];

export function detectMarketplaceThread(
  doc: Document,
  url: string,
  overrides?: SelectorOverrides,
  chatPane?: HTMLElement | null
): MarketplaceCheckResult {
  const lowerUrl = url.toLowerCase();

  // 1. URL explícita do Inbox do Marketplace
  if (lowerUrl.includes('facebook.com/marketplace/inbox')) {
    return { isMarketplace: true, signal: 'marketplace_inbox_url' };
  }

  const searchRoot = chatPane ?? doc.querySelector<HTMLElement>('div[role="main"]') ?? doc.body;

  // 2. Presença de link direto de item do Marketplace na conversa ativa
  const itemLink = searchRoot.querySelector<HTMLAnchorElement>('a[href*="/marketplace/item/"]');
  if (itemLink) {
    return { isMarketplace: true, signal: 'listing_link_in_main' };
  }

  // 3. Banner ou ações exclusivas do Marketplace no cabeçalho/topo da thread
  const headerArea =
    queryFirstByKey(doc, 'listingHeader', overrides, searchRoot)?.parentElement ?? searchRoot;
  const headerText = (headerArea?.textContent ?? '').slice(0, 1200).toLowerCase();
  for (const phrase of MARKETPLACE_BANNER_PHRASES) {
    if (headerText.includes(phrase)) {
      return { isMarketplace: true, signal: `banner_phrase:${phrase}` };
    }
  }

  // 4. Título no padrão "<Comprador> · <Anúncio>" acompanhado de indicação de preço
  const headings = Array.from(searchRoot.querySelectorAll<HTMLElement>('h1, h2, h3, h4, span[dir="auto"]'))
    .slice(0, 25)
    .map((el) => el.textContent?.trim() ?? '');

  const hasDotSeparator = headings.some((txt) => /.+\s[·•]\s.+/.test(txt));
  const hasPriceText = headings.some((txt) => /(?:r\$\s*\d|grátis|gratis|free)/i.test(txt));
  if (hasDotSeparator && hasPriceText) {
    return { isMarketplace: true, signal: 'marketplace_title_and_price' };
  }

  return { isMarketplace: false, signal: 'not_marketplace' };
}
