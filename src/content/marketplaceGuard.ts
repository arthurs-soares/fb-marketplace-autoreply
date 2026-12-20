import type { MarketplaceUserRole, SelectorOverrides } from '../shared/types';
import { isFloatingChatPane, parseRgb, queryFirstByKey } from './selectors';

export interface MarketplaceCheckResult {
  isMarketplace: boolean;
  signal: string;
  userRole: MarketplaceUserRole;
  roleSignal: string;
}

export type InboxTabSide = 'selling' | 'buying' | 'unknown';

const SELLER_ONLY_ACTION_LABELS = [
  'marcar como pendente',
  'mark as pending',
  'marcar como vendido',
  'mark as sold',
  'marcar como disponível',
  'marcar como disponivel',
  'mark as available',
  'ver comprador',
  'view buyer',
  'avaliar comprador',
  'rate buyer',
  'detalhes do comprador',
  'buyer details',
  'informações sobre o comprador',
  'informacoes sobre o comprador',
  'buyer information',
  'editar anúncio',
  'editar anuncio',
  'edit listing',
  'turbinar anúncio',
  'turbinar anuncio',
  'boost listing',
  'excluir anúncio',
  'excluir anuncio',
  'delete listing',
  'anunciar em mais locais',
  'list in more places',
  'solicitar avaliação',
  'solicitar avaliacao',
  'request rating',
  'aceitar oferta',
  'accept offer',
  'recusar oferta',
  'decline offer',
  'denunciar comprador',
  'report buyer',
  'marcar como pago',
  'mark as paid',
  'marcar como enviado',
  'mark as shipped',
  'ver outros compradores',
  'see more buyers',
  'more buyers',
];

const BUYER_ONLY_ACTION_LABELS = [
  'ver vendedor',
  'view seller',
  'avaliar vendedor',
  'rate seller',
  'detalhes do vendedor',
  'seller details',
  'informações sobre o vendedor',
  'informacoes sobre o vendedor',
  'seller information',
  'ver perfil do vendedor',
  'view seller profile',
  'enviar mensagem ao vendedor',
  'send seller a message',
  'message seller',
  'fazer oferta',
  'make offer',
  'fazer uma oferta',
  'make an offer',
  'denunciar vendedor',
  'report seller',
  'salvar anúncio',
  'salvar anuncio',
  'save listing',
  'anúncio salvo',
  'anuncio salvo',
  'saved listing',
  'ver mais anúncios do vendedor',
  'ver outros anúncios deste vendedor',
  'more from this seller',
  'perguntar se está disponível',
  'ask if available',
];

const NEUTRAL_MARKETPLACE_ACTION_LABELS = [
  'ver anúncio',
  'ver anuncio',
  'view listing',
];

const SELLER_QUICK_REPLY_LABELS = [
  'sim, ainda está disponível',
  'sim, ainda esta disponivel',
  'yes, still available',
  "yes, it's available",
  'está disponível sim',
  'esta disponivel sim',
  'não, já vendi',
  'nao, ja vendi',
];

const BUYER_QUICK_REPLY_LABELS = [
  'ainda está disponível?',
  'ainda esta disponivel?',
  'is this still available?',
  'eu vou querer',
  'i want to buy this',
];

const SELLER_HEADER_PHRASES = [
  'informações sobre o comprador',
  'informacoes sobre o comprador',
  'buyer information',
  'detalhes do comprador',
  'buyer details',
];

const BUYER_HEADER_PHRASES = [
  'informações sobre o vendedor',
  'informacoes sobre o vendedor',
  'seller information',
  'detalhes do vendedor',
  'seller details',
];

const SELLING_TAB_LABELS = new Set(['venda', 'vendas', 'selling']);
const BUYING_TAB_LABELS = new Set(['compra', 'compras', 'buying']);

const EXCLUDED_CHROME_SELECTOR =
  '[role="row"], [data-testid*="message_container"], [role="grid"], [role="log"], [role="navigation"], nav, [role="banner"], [data-fb-autoreply-thread-toggle], [data-fb-autoreply-thread-toggles]';

const EXCLUDED_TAB_SELECTOR =
  '[role="row"], [data-testid*="message_container"], [role="grid"], [role="log"], [role="banner"], [data-fb-autoreply-thread-toggle], [data-fb-autoreply-thread-toggles]';

function isInsideMessageAreaOrNav(el: HTMLElement): boolean {
  return Boolean(el.closest(EXCLUDED_CHROME_SELECTOR));
}

function findMarketplaceLinkOutsideMessages(
  root: HTMLElement,
  selector: string
): HTMLAnchorElement | null {
  const links = root.querySelectorAll<HTMLAnchorElement>(selector);
  for (const link of links) {
    if (!isInsideMessageAreaOrNav(link)) return link;
  }
  return null;
}

function matchLabelList(
  controls: HTMLElement[],
  labels: string[],
  maxTextLen = 36,
  maxAriaLen = 48
): string | null {
  for (const el of controls) {
    const text = (el.textContent ?? '').replace(/\s+/g, ' ').trim().toLowerCase();
    const aria = (el.getAttribute('aria-label') ?? '').replace(/\s+/g, ' ').trim().toLowerCase();
    if (!text && !aria) continue;
    for (const label of labels) {
      if (
        text === label ||
        aria === label ||
        (text.length > 0 && text.length <= maxTextLen && text.includes(label)) ||
        (aria.length > 0 && aria.length <= maxAriaLen && aria.includes(label))
      ) {
        return label;
      }
    }
  }
  return null;
}

function findHeaderPhraseMatch(root: HTMLElement, phrases: string[]): string | null {
  const nodes = root.querySelectorAll<HTMLElement>('h1, h2, h3, h4, h5, span, div');
  for (const el of nodes) {
    if (isInsideMessageAreaOrNav(el)) continue;
    if (el.querySelector('div, p, section, article')) continue;
    const text = (el.textContent ?? '').replace(/\s+/g, ' ').trim().toLowerCase();
    if (!text || text.length > 48) continue;
    for (const phrase of phrases) {
      if (text === phrase || text.includes(phrase)) {
        return phrase;
      }
    }
  }
  return null;
}

function hasBlueAccentColor(color: string): boolean {
  const rgb = parseRgb(color);
  if (!rgb || rgb[3] < 0.08) return false;
  const [r, g, b] = rgb;
  return b >= 145 && b - r >= 35 && b >= g - 15;
}

function isTabElementActive(el: HTMLElement): boolean {
  const checkAttrs = (node: HTMLElement | null): boolean => {
    if (!node) return false;
    if (node.getAttribute('aria-selected') === 'true') return true;
    if (node.getAttribute('aria-pressed') === 'true') return true;
    const ariaCurrent = (node.getAttribute('aria-current') ?? '').toLowerCase();
    if (ariaCurrent === 'page' || ariaCurrent === 'true') return true;
    if (node.getAttribute('data-active') === 'true') return true;
    return false;
  };

  if (checkAttrs(el)) return true;
  const interactiveAncestor = el.closest<HTMLElement>('[role="tab"], [role="button"], a[href]');
  if (checkAttrs(interactiveAncestor)) return true;

  if (typeof window !== 'undefined' && window.getComputedStyle) {
    const targets = [el, interactiveAncestor].filter((n): n is HTMLElement => Boolean(n));
    for (const target of targets) {
      const st = window.getComputedStyle(target);
      if (
        hasBlueAccentColor(st.color) ||
        hasBlueAccentColor(st.backgroundColor) ||
        hasBlueAccentColor(st.borderBottomColor)
      ) {
        return true;
      }
    }
  }
  return false;
}

export function detectActiveInboxTab(
  doc: Document,
  url: string,
  chatPane?: HTMLElement | null
): InboxTabSide {
  const lowerUrl = url.toLowerCase();
  if (/\/marketplace\/inbox\/buying\b|[?&](?:tab|section)=buying\b/i.test(lowerUrl)) {
    return 'buying';
  }
  if (/\/marketplace\/inbox\/selling\b|[?&](?:tab|section)=selling\b/i.test(lowerUrl)) {
    return 'selling';
  }

  const root = doc.querySelector<HTMLElement>('div[role="main"]') ?? doc.body;
  if (!root) return 'unknown';

  const candidates = Array.from(
    root.querySelectorAll<HTMLElement>('[role="tab"], [role="button"], [role="link"], a[href], button')
  ).filter((el) => {
    if (chatPane && (chatPane.contains(el) || el.contains(chatPane))) return false;
    if (el.closest(EXCLUDED_TAB_SELECTOR)) return false;
    return true;
  });

  const sellingEls: HTMLElement[] = [];
  const buyingEls: HTMLElement[] = [];

  for (const el of candidates) {
    const txt = (el.textContent ?? '').replace(/\s+/g, ' ').trim().toLowerCase();
    const aria = (el.getAttribute('aria-label') ?? '').replace(/\s+/g, ' ').trim().toLowerCase();
    if (SELLING_TAB_LABELS.has(txt) || SELLING_TAB_LABELS.has(aria)) {
      sellingEls.push(el);
    } else if (BUYING_TAB_LABELS.has(txt) || BUYING_TAB_LABELS.has(aria)) {
      buyingEls.push(el);
    }
  }

  const sellingActive = sellingEls.some(isTabElementActive);
  const buyingActive = buyingEls.some(isTabElementActive);

  if (buyingActive && !sellingActive) return 'buying';
  if (sellingActive && !buyingActive) return 'selling';
  return 'unknown';
}

export function detectMarketplaceThread(
  doc: Document,
  url: string,
  overrides?: SelectorOverrides,
  chatPane?: HTMLElement | null
): MarketplaceCheckResult {
  const lowerUrl = url.toLowerCase();
  const isFloating = isFloatingChatPane(doc, chatPane);
  const searchRoot = chatPane ?? doc.querySelector<HTMLElement>('div[role="main"]') ?? doc.body;

  const controls = Array.from(
    searchRoot.querySelectorAll<HTMLElement>('button, [role="button"], a[href], [role="link"]')
  ).filter((el) => !isInsideMessageAreaOrNav(el));
  const quickReplyButtons = controls.filter(
    (el) => el.tagName === 'BUTTON' || el.getAttribute('role') === 'button'
  );

  const sellerControl = matchLabelList(controls, SELLER_ONLY_ACTION_LABELS);
  const buyerControl = matchLabelList(controls, BUYER_ONLY_ACTION_LABELS);
  const sellerHeader = sellerControl ? null : findHeaderPhraseMatch(searchRoot, SELLER_HEADER_PHRASES);
  const buyerHeader = buyerControl ? null : findHeaderPhraseMatch(searchRoot, BUYER_HEADER_PHRASES);
  const sellerChip =
    sellerControl || sellerHeader
      ? null
      : matchLabelList(quickReplyButtons, SELLER_QUICK_REPLY_LABELS, 42, 42);
  const buyerChip =
    buyerControl || buyerHeader
      ? null
      : matchLabelList(quickReplyButtons, BUYER_QUICK_REPLY_LABELS, 42, 42);

  const sellerMatch = sellerControl
    ? `seller_control:${sellerControl}`
    : sellerHeader
      ? `seller_header:${sellerHeader}`
      : sellerChip
        ? `seller_chip:${sellerChip}`
        : null;
  const buyerMatch = buyerControl
    ? `buyer_control:${buyerControl}`
    : buyerHeader
      ? `buyer_header:${buyerHeader}`
      : buyerChip
        ? `buyer_chip:${buyerChip}`
        : null;

  const inboxTab: InboxTabSide =
    !isFloating && lowerUrl.includes('facebook.com/marketplace/inbox')
      ? detectActiveInboxTab(doc, url, chatPane)
      : 'unknown';

  const resolveRole = (): { userRole: MarketplaceUserRole; roleSignal: string } => {
    if (buyerMatch && sellerMatch) {
      return { userRole: 'unknown', roleSignal: `role_conflict:${buyerMatch}|${sellerMatch}` };
    }
    if (buyerMatch) {
      return { userRole: 'buyer', roleSignal: buyerMatch };
    }
    if (sellerMatch) {
      return { userRole: 'seller', roleSignal: sellerMatch };
    }
    if (inboxTab === 'buying') {
      return { userRole: 'buyer', roleSignal: 'inbox_tab:buying' };
    }
    if (inboxTab === 'selling') {
      return { userRole: 'seller', roleSignal: 'inbox_tab:selling' };
    }
    return { userRole: 'unknown', roleSignal: 'role_unknown' };
  };

  const roleResult = resolveRole();

  // 1. URL explícita do Inbox do Marketplace (apenas para o painel principal, nunca para popups flutuantes do Messenger)
  if (!isFloating && lowerUrl.includes('facebook.com/marketplace/inbox')) {
    return { isMarketplace: true, signal: 'marketplace_inbox_url', ...roleResult };
  }

  // 2. Link direto de item do Marketplace no cabeçalho/chrome (ignora links enviados dentro de mensagens)
  const itemLink = findMarketplaceLinkOutsideMessages(searchRoot, 'a[href*="/marketplace/item/"]');
  if (itemLink) {
    return { isMarketplace: true, signal: 'listing_link_in_chrome', ...roleResult };
  }

  // Se o usuário calibrou um seletor customizado de cabeçalho de anúncio, valida fora das mensagens
  if (overrides?.listingHeader?.trim()) {
    const customHeader = queryFirstByKey(doc, 'listingHeader', overrides, searchRoot);
    if (customHeader && !isInsideMessageAreaOrNav(customHeader)) {
      return { isMarketplace: true, signal: 'custom_listing_header', ...roleResult };
    }
  }

  // 3. Link de perfil do Marketplace no cabeçalho/chrome (comprador/vendedor)
  const profileLink = findMarketplaceLinkOutsideMessages(
    searchRoot,
    'a[href*="/marketplace/profile/"]'
  );
  if (profileLink) {
    return { isMarketplace: true, signal: 'marketplace_profile_link', ...roleResult };
  }

  // 4. Botões/links nativos exclusivos do Marketplace fora das mensagens (ex.: "Ver anúncio", "Marcar como vendido", "View buyer")
  const matchedAction =
    sellerControl ?? buyerControl ?? matchLabelList(controls, NEUTRAL_MARKETPLACE_ACTION_LABELS);
  if (matchedAction) {
    return { isMarketplace: true, signal: `action_control:${matchedAction}`, ...roleResult };
  }

  if (sellerHeader || buyerHeader) {
    return {
      isMarketplace: true,
      signal: `header_label:${sellerHeader ?? buyerHeader}`,
      ...roleResult,
    };
  }

  return { isMarketplace: false, signal: 'not_marketplace', userRole: 'unknown', roleSignal: 'not_marketplace' };
}
