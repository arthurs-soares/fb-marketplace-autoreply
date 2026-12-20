import type {
  SelectorDiagnosticItem,
  SelectorDiagnosticsResult,
  SelectorOverrides,
} from '../shared/types';

export const DEFAULT_SELECTOR_CANDIDATES = {
  composerInput: [
    'div[contenteditable="true"][role="textbox"][aria-label*="Escrever para" i]',
    'div[contenteditable="true"][role="textbox"][aria-label*="Mensagem" i]',
    'div[contenteditable="true"][role="textbox"][aria-label*="Message" i]',
    'div[contenteditable="true"][role="textbox"][aria-label*="Write to" i]',
    'div[role="main"] div[contenteditable="true"][role="textbox"]',
    'div[contenteditable="true"][role="textbox"]',
  ],
  sendButton: [
    '[role="button"][aria-label*="Pressione Enter para enviar" i]',
    '[role="button"][aria-label*="Press enter to send" i]',
    '[role="button"][aria-label="Enviar" i]',
    '[role="button"][aria-label="Send" i]',
    'button[aria-label*="Enviar" i]:not([aria-label*="curtir" i]):not([aria-label*="like" i])',
    '[role="button"][aria-label*="Enviar" i]:not([aria-label*="curtir" i]):not([aria-label*="like" i]):not([aria-label*="clip" i]):not([aria-label*="áudio" i]):not([aria-label*="voz" i])',
    '[role="button"][aria-label*="Send" i]:not([aria-label*="like" i]):not([aria-label*="voice" i])',
  ],
  threadListContainer: [
    'div[role="navigation"][aria-label*="Conversas" i]',
    'div[role="navigation"][aria-label*="Chats" i]',
    'div[aria-label*="Lista de conversas" i]',
    'div[aria-label*="Chats" i]',
  ],
  threadItem: [
    'a[href*="/messages/t/"]',
    'a[href*="/messages/e2ee/t/"]',
  ],
  messageContainer: [
    'div[role="grid"][aria-label*="Mensagens" i]',
    'div[role="grid"][aria-label*="Messages" i]',
    'div[role="log"]',
  ],
  listingHeader: [
    'a[href*="/marketplace/item/"]',
  ],
} as const;

export type SelectorKey = keyof typeof DEFAULT_SELECTOR_CANDIDATES;

const SIDEBAR_INBOX_MARKERS = [
  ['caixa de entrada', 'venda', 'compra'],
  ['inbox', 'selling', 'buying'],
];

const IGNORE_THREAD_LABELS = new Set([
  'caixa de entrada',
  'inbox',
  'venda',
  'compra',
  'selling',
  'buying',
  'mais',
  'more',
  'marketplace',
  'facebook',
  'todos',
  'all',
  'não lidas',
  'unread',
]);

export function parseRgb(color: string): [number, number, number, number] | null {
  const m = color.match(/rgba?\((\d+),\s*(\d+),\s*(\d+)(?:,\s*([\d.]+))?\)/);
  if (!m) return null;
  return [Number(m[1]), Number(m[2]), Number(m[3]), m[4] !== undefined ? Number(m[4]) : 1];
}

export function isDarkColor(color: string, fallback = true): boolean {
  const rgb = parseRgb(color);
  if (!rgb || rgb[3] < 0.2) return fallback;
  const luminance = (0.299 * rgb[0] + 0.587 * rgb[1] + 0.114 * rgb[2]) / 255;
  return luminance < 0.5;
}

export function detectDarkSurface(
  elements: Array<Element | null | undefined>,
  fallback = false
): boolean {
  if (typeof document !== 'undefined') {
    const htmlClasses = document.documentElement?.classList;
    if (htmlClasses?.contains('__fb-dark-mode')) return true;
    if (htmlClasses?.contains('__fb-light-mode')) return false;
  }
  if (typeof window === 'undefined' || !window.getComputedStyle) return fallback;
  for (const el of elements) {
    if (!(el instanceof HTMLElement)) continue;
    const bg = window.getComputedStyle(el).backgroundColor;
    const rgb = parseRgb(bg);
    if (rgb && rgb[3] >= 0.2) {
      return isDarkColor(bg, fallback);
    }
  }
  return fallback;
}

export function isFloatingChatPane(doc: Document, chatPane?: HTMLElement | null): boolean {
  if (!chatPane || chatPane === doc.body) return false;
  if (chatPane.getAttribute('role') === 'dialog') return true;
  const mainRoot = doc.querySelector<HTMLElement>('div[role="main"]');
  return Boolean(mainRoot && !mainRoot.contains(chatPane));
}

function safeQueryAll(root: ParentNode, selector: string): HTMLElement[] {
  try {
    return Array.from(root.querySelectorAll<HTMLElement>(selector));
  } catch {
    return [];
  }
}

function hasSidebarMarkers(el: HTMLElement): boolean {
  const sample = (el.textContent ?? '').slice(0, 450).toLowerCase();
  return SIDEBAR_INBOX_MARKERS.some((group) => group.every((word) => sample.includes(word)));
}

function isElementVisible(el: HTMLElement): boolean {
  if (typeof window === 'undefined' || !window.getComputedStyle) return true;
  const style = window.getComputedStyle(el);
  if (style.display === 'none' || style.visibility === 'hidden' || style.opacity === '0') {
    return false;
  }
  const hasRealLayout = (el.ownerDocument?.body?.getBoundingClientRect?.().height ?? 0) > 0;
  if (hasRealLayout) {
    const rect = el.getBoundingClientRect();
    if (rect.width === 0 && rect.height === 0) {
      return false;
    }
  }
  return true;
}

export function queryFirstByKey(
  doc: Document,
  key: SelectorKey,
  overrides?: SelectorOverrides,
  root: ParentNode = doc
): HTMLElement | null {
  const overrideSelector = overrides?.[key];
  if (overrideSelector?.trim()) {
    const matches = safeQueryAll(root, overrideSelector.trim()).filter(isElementVisible);
    if (matches.length > 0) return matches[0];
  }

  for (const selector of DEFAULT_SELECTOR_CANDIDATES[key]) {
    const matches = safeQueryAll(root, selector).filter(isElementVisible);
    if (matches.length > 0) return matches[0];
  }
  return null;
}

export function queryAllByKey(
  doc: Document,
  key: SelectorKey,
  overrides?: SelectorOverrides,
  root: ParentNode = doc
): HTMLElement[] {
  const overrideSelector = overrides?.[key];
  if (overrideSelector?.trim()) {
    const matches = safeQueryAll(root, overrideSelector.trim()).filter(isElementVisible);
    if (matches.length > 0) return matches;
  }

  for (const selector of DEFAULT_SELECTOR_CANDIDATES[key]) {
    const matches = safeQueryAll(root, selector).filter(isElementVisible);
    if (matches.length > 0) return matches;
  }
  return [];
}

export interface ChatPaneMatch {
  pane: HTMLElement;
  composer: HTMLElement;
}

export function findAllVisibleComposers(
  doc: Document,
  overrides?: SelectorOverrides,
  root: ParentNode = doc
): HTMLElement[] {
  const seen = new Set<HTMLElement>();
  const result: HTMLElement[] = [];

  const collect = (selector: string) => {
    for (const el of safeQueryAll(root, selector)) {
      if (!seen.has(el) && isElementVisible(el)) {
        seen.add(el);
        result.push(el);
      }
    }
  };

  if (overrides?.composerInput?.trim()) {
    collect(overrides.composerInput.trim());
    if (result.length > 0) return result;
  }

  for (const selector of DEFAULT_SELECTOR_CANDIDATES.composerInput) {
    collect(selector);
  }
  return result;
}

const CLOSE_CHAT_SPECIFIC_SELECTORS = [
  '[role="button"][aria-label*="Fechar bate-papo" i]',
  '[role="button"][aria-label*="Fechar conversa" i]',
  '[role="button"][aria-label*="Fechar guia" i]',
  '[role="button"][aria-label*="Close chat" i]',
  '[role="button"][aria-label*="Close conversation" i]',
  '[role="button"][aria-label*="Close tab" i]',
  'button[aria-label*="Fechar bate-papo" i]',
  'button[aria-label*="Close chat" i]',
];

const CLOSE_CHAT_GENERIC_SELECTORS = [
  '[role="button"][aria-label="Fechar" i]',
  'button[aria-label="Fechar" i]',
  '[role="button"][aria-label="Close" i]',
  'button[aria-label="Close" i]',
];

function hasSpecificCloseChatButton(el: HTMLElement): boolean {
  for (const sel of CLOSE_CHAT_SPECIFIC_SELECTORS) {
    if (safeQueryAll(el, sel).some(isElementVisible)) return true;
  }
  return false;
}

/**
 * Localiza o botão "Fechar bate-papo" (X) dentro de uma janela/popup de chat aberta.
 */
export function findCloseChatButton(
  doc: Document,
  chatPane: HTMLElement | null
): HTMLElement | null {
  if (!chatPane) return null;

  for (const sel of CLOSE_CHAT_SPECIFIC_SELECTORS) {
    const match = safeQueryAll(chatPane, sel).find(isElementVisible);
    if (match) return match;
  }

  // Fallback genérico ("Fechar" / "Close") apenas em popups flutuantes fora de div[role="main"] ou role="dialog"
  if (!isFloatingChatPane(doc, chatPane)) return null;

  const generics: HTMLElement[] = [];
  for (const sel of CLOSE_CHAT_GENERIC_SELECTORS) {
    generics.push(...safeQueryAll(chatPane, sel).filter(isElementVisible));
  }
  if (generics.length === 0) return null;

  // Prefere o botão mais próximo do topo da janela do chat (cabeçalho)
  generics.sort((a, b) => {
    const ta = typeof a.getBoundingClientRect === 'function' ? a.getBoundingClientRect().top : 0;
    const tb = typeof b.getBoundingClientRect === 'function' ? b.getBoundingClientRect().top : 0;
    return ta - tb;
  });
  return generics[0];
}

/**
 * Isola o painel da conversa para um composer específico,
 * parando antes de englobar a barra lateral, `mainRoot` (quando popup) ou outro composer.
 */
export function findChatPaneForComposer(
  doc: Document,
  composer: HTMLElement
): HTMLElement {
  const mainRoot = doc.querySelector<HTMLElement>('div[role="main"]') ?? doc.body;
  const composerInsideMain = mainRoot !== doc.body && mainRoot.contains(composer);

  let best: HTMLElement = composer.parentElement ?? mainRoot;
  let current: HTMLElement | null = composer.parentElement;

  while (current && current !== doc.body && current !== doc.documentElement) {
    // Popup flutuante com role="dialog" é exatamente a fronteira da conversa
    if (current.getAttribute('role') === 'dialog') {
      return current;
    }

    const containedComposers = safeQueryAll(
      current,
      'div[contenteditable="true"][role="textbox"]'
    ).filter(isElementVisible);
    if (containedComposers.length > 1) {
      break;
    }

    // Se o composer está em popup flutuante fora de mainRoot, NUNCA sobe até englobar mainRoot
    if (!composerInsideMain) {
      if (mainRoot !== doc.body && current.contains(mainRoot)) {
        break;
      }
      if (hasSpecificCloseChatButton(current)) {
        return current;
      }
    }

    // Se chegamos no container que engloba a barra esquerda de "Venda / Compra", paramos no filho anterior!
    if (hasSidebarMarkers(current)) {
      break;
    }

    best = current;
    if (current === mainRoot) break;
    current = current.parentElement;
  }

  return best;
}

/**
 * Retorna todos os painéis de conversa visíveis abertos simultaneamente na página
 * (painel principal + eventuais popups/abas de bate-papo flutuantes).
 */
export function findAllChatPanes(
  doc: Document,
  overrides?: SelectorOverrides
): ChatPaneMatch[] {
  const composers = findAllVisibleComposers(doc, overrides);
  if (composers.length === 0) return [];

  const seenPanes = new Set<HTMLElement>();
  const matches: ChatPaneMatch[] = [];

  for (const composer of composers) {
    const pane = findChatPaneForComposer(doc, composer);
    if (seenPanes.has(pane)) continue;
    seenPanes.add(pane);
    matches.push({ pane, composer });
  }

  return matches;
}

/**
 * Isola o painel da conversa ativa (preferindo o foco atual, o painel dentro de mainRoot ou o primeiro aberto),
 * parando antes de englobar a coluna esquerda "Caixa de Entrada / Venda / Compra" ou a raiz inteira da página.
 * Retorna null quando nenhuma conversa está aberta.
 */
export function findActiveChatPane(
  doc: Document,
  overrides?: SelectorOverrides
): HTMLElement | null {
  const panes = findAllChatPanes(doc, overrides);
  if (panes.length === 0) return null;

  const activeEl = doc.activeElement as HTMLElement | null;
  if (activeEl) {
    const focused = panes.find(
      (p) => p.composer === activeEl || p.composer.contains(activeEl) || p.pane.contains(activeEl)
    );
    if (focused) return focused.pane;
  }

  const mainRoot = doc.querySelector<HTMLElement>('div[role="main"]');
  if (mainRoot) {
    const inMain = panes.find((p) => mainRoot.contains(p.composer));
    if (inMain) return inMain.pane;
  }

  return panes[0].pane;
}

/**
 * Encontra o container que guarda APENAS as mensagens da conversa alvo (nunca a lista lateral).
 */
export function findMessageContainer(
  doc: Document,
  overrides?: SelectorOverrides,
  targetPane?: HTMLElement | null,
  targetComposer?: HTMLElement | null
): HTMLElement | null {
  const chatPane = targetPane ?? findActiveChatPane(doc, overrides) ?? doc.body;
  const composer =
    targetComposer ??
    (targetPane ? queryFirstByKey(doc, 'composerInput', overrides, targetPane) : null) ??
    queryFirstByKey(doc, 'composerInput', overrides);

  if (overrides?.messageContainer?.trim()) {
    const scopedCustom = safeQueryAll(chatPane, overrides.messageContainer.trim())[0];
    if (scopedCustom) return scopedCustom;
    if (!targetPane) {
      const custom = safeQueryAll(doc, overrides.messageContainer.trim())[0];
      if (custom) return custom;
    }
  }

  // 1. Tenta role="grid" ou role="log" dentro do chatPane que não contenha o composer
  const semanticCandidates = safeQueryAll(
    chatPane,
    'div[role="grid"], div[role="log"], div[aria-label*="Mensagens" i], div[aria-label*="Messages" i]'
  ).filter((el) => (!composer || !el.contains(composer)) && !hasSidebarMarkers(el));

  if (semanticCandidates.length > 0) {
    // Prefere o mais específico/alto que tenha texto ou linhas
    semanticCandidates.sort((a, b) => {
      const ha = a.getBoundingClientRect?.().height ?? 0;
      const hb = b.getBoundingClientRect?.().height ?? 0;
      if (hb !== ha) return hb - ha;
      return b.querySelectorAll('[role="row"], [dir="auto"]').length -
        a.querySelectorAll('[role="row"], [dir="auto"]').length;
    });
    return semanticCandidates[0];
  }

  // 2. Procura container scrollável dentro do chatPane acima do composer (muito comum no Marketplace Inbox!)
  if (typeof window !== 'undefined' && window.getComputedStyle) {
    const composerTop = composer?.getBoundingClientRect().top ?? Number.POSITIVE_INFINITY;
    const scrollables = Array.from(chatPane.querySelectorAll<HTMLElement>('div')).filter((el) => {
      if (composer && (el.contains(composer) || composer.contains(el))) return false;
      if (hasSidebarMarkers(el)) return false;
      const style = window.getComputedStyle(el);
      const isScrollable =
        style.overflowY === 'auto' ||
        style.overflowY === 'scroll' ||
        el.scrollHeight > el.clientHeight + 20;
      if (!isScrollable) return false;
      const rect = el.getBoundingClientRect();
      return rect.height >= 120 && rect.width >= 200 && rect.top < composerTop;
    });

    if (scrollables.length > 0) {
      scrollables.sort((a, b) => {
        const ra = a.getBoundingClientRect();
        const rb = b.getBoundingClientRect();
        return rb.width * rb.height - ra.width * ra.height;
      });
      return scrollables[0];
    }
  }

  // 3. Fallback seguro: chatPane isolado (nunca a página inteira)
  return chatPane;
}

function isClickableThreadElement(el: HTMLElement): boolean {
  const tag = el.tagName.toLowerCase();
  if (tag === 'a') return true;
  const role = (el.getAttribute('role') ?? '').toLowerCase();
  if (role === 'button' || role === 'link') return true;
  const tabIndex = el.getAttribute('tabindex');
  return tabIndex !== null && tabIndex !== '-1';
}

function isExcludedChrome(el: HTMLElement): boolean {
  return Boolean(
    el.closest(
      '[data-fb-autoreply-style-overlay], [data-fb-autoreply-thread-toggles], [data-fb-autoreply-thread-toggle], [role="banner"], header, [role="tablist"], [role="tab"], [role="menu"], [role="menuitem"], [role="search"], form, nav[aria-label*="Facebook" i]'
    )
  );
}

function countDistinctLeafTexts(el: HTMLElement): number {
  const leaves = Array.from(el.querySelectorAll<HTMLElement>('span[dir="auto"], div[dir="auto"], span'));
  const seen = new Set<string>();
  for (const node of leaves) {
    if (node.children.length > 0) continue;
    const txt = (node.textContent ?? '').replace(/\s+/g, ' ').trim();
    if (txt.length < 2) continue;
    seen.add(txt.toLowerCase());
    if (seen.size >= 2) return seen.size;
  }
  return seen.size;
}

function collectThreadItemsInRoot(
  root: ParentNode,
  chatPane: HTMLElement | null
): HTMLElement[] {
  const doc = root instanceof Document ? root : root.ownerDocument ?? document;
  const mainRoot = doc.querySelector<HTMLElement>('div[role="main"]');
  const chatPaneInsideMain = Boolean(chatPane && mainRoot && mainRoot.contains(chatPane));
  const chatPaneRect =
    chatPaneInsideMain && chatPane && typeof chatPane.getBoundingClientRect === 'function'
      ? chatPane.getBoundingClientRect()
      : null;
  const hasRealSplitChatRect = Boolean(chatPaneRect && chatPaneRect.width > 120);

  const isAllowedPosition = (el: HTMLElement): boolean => {
    if (chatPane && (el === chatPane || chatPane.contains(el) || el.contains(chatPane))) {
      return false;
    }
    if (isExcludedChrome(el)) return false;
    if (!isElementVisible(el)) return false;

    const rect = typeof el.getBoundingClientRect === 'function' ? el.getBoundingClientRect() : null;
    if (rect && (rect.width > 0 || rect.height > 0)) {
      // Descarta ícones pequenos ("...", avatares soltos) e containers gigantes
      if (rect.width < 130 || rect.height < 38 || rect.height > 230) {
        return false;
      }
      if (hasRealSplitChatRect && chatPaneRect && rect.left >= chatPaneRect.left + 24) {
        return false;
      }
    }
    return true;
  };

  // 1. Links diretos de thread no Messenger ou Marketplace (/messages/t/... ou /marketplace/inbox/...)
  const directLinks = safeQueryAll(
    root,
    'a[href*="/messages/t/"], a[href*="/messages/e2ee/t/"], a[href*="/marketplace/inbox/"]'
  ).filter((el) => {
    const href = (el.getAttribute('href') ?? '').replace(/\/+$/, '').toLowerCase();
    if (href.endsWith('/marketplace/inbox')) return false;
    const text = (el.textContent ?? '').replace(/\s+/g, ' ').trim();
    if (text.length < 3 || IGNORE_THREAD_LABELS.has(text.toLowerCase())) return false;
    return isAllowedPosition(el);
  });
  if (directLinks.length > 0) return directLinks;

  // 2. Itens SPA no Marketplace Inbox (linhas clicáveis com "Comprador · Produto" OU avatar + 2 linhas de texto)
  const candidates = safeQueryAll(
    root,
    '[role="row"], [role="listitem"], [role="gridcell"], [role="button"], [role="link"], a[href], div[tabindex="0"]'
  ).filter((el) => {
    if (!isAllowedPosition(el)) return false;
    const text = (el.textContent ?? '').replace(/\s+/g, ' ').trim();
    if (text.length < 4 || text.length > 340) return false;
    const lower = text.toLowerCase();
    if (IGNORE_THREAD_LABELS.has(lower)) return false;
    if (hasSidebarMarkers(el)) return false;

    const hasDotPattern = /.+\s*[·•]\s*.+/.test(text);
    if (hasDotPattern) return true;

    const hasThumb = Boolean(el.querySelector('img, svg image'));
    if (hasThumb && countDistinctLeafTexts(el) >= 2) return true;

    return false;
  });

  if (candidates.length === 0) return [];

  // Resolve aninhamento pai/filho: prefere o alvo clicável mais específico dentro da linha
  const filtered = candidates.filter((el) => {
    const nested = candidates.filter((other) => other !== el && el.contains(other));
    if (nested.length === 0) return true;
    // Se algum filho já é um alvo clicável válido, descarta o pai para evitar duplicados
    if (nested.some(isClickableThreadElement)) return false;
    // Se o pai é clicável e os filhos não são, mantém o pai
    if (isClickableThreadElement(el)) return true;
    return false;
  });

  // Garante que nenhum item restante seja descendente de outro item já selecionado
  return filtered.filter(
    (el) => !filtered.some((other) => other !== el && other.contains(el))
  );
}

/**
 * Encontra o painel esquerdo da lista de conversas do Marketplace Inbox (ou Messenger).
 */
export function findThreadListContainer(
  doc: Document,
  overrides?: SelectorOverrides
): HTMLElement | null {
  if (overrides?.threadListContainer?.trim()) {
    const custom = safeQueryAll(doc, overrides.threadListContainer.trim())[0];
    if (custom) return custom;
  }

  const chatPane = findActiveChatPane(doc, overrides);
  const mainRoot = doc.querySelector<HTMLElement>('div[role="main"]') ?? doc.body;

  // Em /marketplace/inbox, procura containers com marcadores Venda/Compra que NÃO sobreponham o chatPane.
  // Importante: o cabeçalho sozinho também contém "Caixa de Entrada / Venda / Compra", então exigimos
  // o container mais específico que TAMBÉM contenha itens de conversa (ou altura de coluna inteira).
  const allDivs = Array.from(mainRoot.querySelectorAll<HTMLElement>('div'));
  let bestWithItems: HTMLElement | null = null;
  let bestFallbackSidebar: HTMLElement | null = null;

  for (const div of allDivs) {
    if (chatPane && (div === chatPane || div.contains(chatPane) || chatPane.contains(div))) {
      continue;
    }
    if (!hasSidebarMarkers(div)) continue;

    if (!bestFallbackSidebar) {
      bestFallbackSidebar = div;
    }

    const itemCount = collectThreadItemsInRoot(div, chatPane).length;
    if (itemCount > 0) {
      bestWithItems = div; // mantém o mais interno que AINDA contém as conversas (nunca só o header)
    }
  }

  if (bestWithItems) return bestWithItems;

  // Fallback para Messenger padrão (/messages/t/)
  const semanticList = queryFirstByKey(doc, 'threadListContainer', overrides);
  if (semanticList) return semanticList;

  return bestFallbackSidebar;
}

/**
 * Retorna os itens clicáveis de conversa na barra lateral do Marketplace Inbox ou Messenger.
 */
export function findThreadItems(
  doc: Document,
  overrides?: SelectorOverrides
): HTMLElement[] {
  if (overrides?.threadItem?.trim()) {
    return safeQueryAll(doc, overrides.threadItem.trim()).filter(isElementVisible);
  }

  const chatPane = findActiveChatPane(doc, overrides);
  const listContainer = findThreadListContainer(doc, overrides);

  if (listContainer) {
    const inList = collectThreadItemsInRoot(listContainer, chatPane);
    if (inList.length > 0) return inList;
  }

  // Fallback amplo em mainRoot (sempre excluindo chatPane e barra superior do Facebook)
  const mainRoot = doc.querySelector<HTMLElement>('div[role="main"]') ?? doc.body;
  return collectThreadItemsInRoot(mainRoot, chatPane);
}

function hasBlueUnreadDot(item: HTMLElement): boolean {
  if (typeof window === 'undefined' || !window.getComputedStyle) return false;
  const nodes = item.querySelectorAll<HTMLElement>('span, div');
  for (const node of nodes) {
    const rect = node.getBoundingClientRect();
    if (rect.width < 5 || rect.width > 16 || rect.height < 5 || rect.height > 16) continue;
    if (Math.abs(rect.width - rect.height) > 3) continue;
    const style = window.getComputedStyle(node);
    const bg = style.backgroundColor;
    const rgb = parseRgb(bg);
    if (!rgb) continue;
    const r = rgb[0];
    const b = rgb[2];
    // Ponto azul clássico do Messenger/Facebook (ex: rgb(8, 102, 255) ou rgb(24, 119, 242))
    if (b >= 170 && b > r + 70) {
      return true;
    }
  }
  return false;
}

function isUnreadAriaLabel(raw: string): boolean {
  const lower = raw.toLowerCase();
  if (
    lower.includes('marcar como não lida') ||
    lower.includes('marcar como nao lida') ||
    lower.includes('mark as unread')
  ) {
    return false;
  }
  return (
    lower.includes('não lida') ||
    lower.includes('nao lida') ||
    lower.includes('unread') ||
    lower.includes('marcar como lida') ||
    lower.includes('mark as read')
  );
}

export function findUnreadThreadLinks(
  doc: Document,
  overrides?: SelectorOverrides
): HTMLElement[] {
  const listContainer = findThreadListContainer(doc, overrides) ?? doc;

  if (overrides?.unreadBadge?.trim()) {
    const badges = safeQueryAll(listContainer, overrides.unreadBadge.trim());
    const links = badges
      .map((b) =>
        b.closest<HTMLElement>(
          'a[href*="/messages/t/"], [role="button"], [role="listitem"], [role="row"]'
        )
      )
      .filter((el): el is HTMLElement => Boolean(el));
    if (links.length > 0) return Array.from(new Set(links));
  }

  const candidates = findThreadItems(doc, overrides);
  const unread: HTMLElement[] = [];

  for (const item of candidates) {
    const selfLabel = item.getAttribute('aria-label') ?? '';
    const hasUnreadAria =
      isUnreadAriaLabel(selfLabel) ||
      Array.from(item.querySelectorAll<HTMLElement>('[aria-label]')).some((el) =>
        isUnreadAriaLabel(el.getAttribute('aria-label') ?? '')
      );

    if (hasUnreadAria || hasBlueUnreadDot(item)) {
      unread.push(item);
      continue;
    }

    // Heurística de negrito na linha de prévia da conversa
    if (typeof window !== 'undefined' && window.getComputedStyle) {
      const spans = Array.from(item.querySelectorAll<HTMLElement>('span[dir="auto"], span'));
      const boldCount = spans.filter((sp) => {
        if (sp.children.length > 0) return false;
        const txt = sp.textContent?.trim() ?? '';
        if (txt.length < 2) return false;
        const w = Number(window.getComputedStyle(sp).fontWeight);
        return (Number.isFinite(w) && w >= 600) || window.getComputedStyle(sp).fontWeight === 'bold';
      }).length;
      if (boldCount >= 2) {
        unread.push(item);
      }
    }
  }

  return Array.from(new Set(unread));
}

export function resolveClickTarget(item: HTMLElement): HTMLElement {
  const tag = item.tagName.toLowerCase();
  const role = (item.getAttribute('role') ?? '').toLowerCase();
  if (tag === 'a' || role === 'button' || role === 'link' || item.getAttribute('tabindex') === '0') {
    return item;
  }

  const innerClickable = Array.from(
    item.querySelectorAll<HTMLElement>('a[href], [role="link"], [role="button"], div[tabindex="0"]')
  ).find((child) => {
    const rect =
      typeof child.getBoundingClientRect === 'function' ? child.getBoundingClientRect() : null;
    if (!rect || (rect.width === 0 && rect.height === 0)) return true;
    return rect.width >= 120 && rect.height >= 36;
  });

  return innerClickable ?? item;
}

export function dispatchPointerAndClick(target: HTMLElement): void {
  const mouseInit: MouseEventInit = {
    bubbles: true,
    cancelable: true,
    button: 0,
    buttons: 1,
  };

  try {
    if (typeof PointerEvent !== 'undefined') {
      target.dispatchEvent(new PointerEvent('pointerdown', { ...mouseInit, pointerType: 'mouse' }));
    }
  } catch {
    // ignora se PointerEvent não estiver disponível
  }
  target.dispatchEvent(new MouseEvent('mousedown', mouseInit));
  try {
    if (typeof PointerEvent !== 'undefined') {
      target.dispatchEvent(
        new PointerEvent('pointerup', { ...mouseInit, buttons: 0, pointerType: 'mouse' })
      );
    }
  } catch {
    // ignora
  }
  target.dispatchEvent(new MouseEvent('mouseup', { ...mouseInit, buttons: 0 }));
  target.click();
}

export function simulateThreadClick(item: HTMLElement): void {
  const target = resolveClickTarget(item);
  try {
    target.scrollIntoView({ block: 'center', behavior: 'instant' as ScrollBehavior });
  } catch {
    try {
      target.scrollIntoView({ block: 'nearest' });
    } catch {
      // ignora
    }
  }
  dispatchPointerAndClick(target);
}

function flashHighlight(el: HTMLElement | null, color: string): void {
  if (!el || typeof setTimeout === 'undefined') return;
  const prevOutline = el.style.outline;
  const prevOffset = el.style.outlineOffset;
  el.style.outline = `3px solid ${color}`;
  el.style.outlineOffset = '2px';
  setTimeout(() => {
    el.style.outline = prevOutline;
    el.style.outlineOffset = prevOffset;
  }, 4500);
}

export function buildSelectorDiagnostics(
  doc: Document,
  url: string,
  isMarketplace: boolean,
  marketplaceSignal: string,
  overrides?: SelectorOverrides,
  snapshotPreview?: SelectorDiagnosticsResult['snapshotPreview'],
  marketplaceRole?: SelectorDiagnosticsResult['marketplaceRole'],
  marketplaceRoleSignal?: string
): SelectorDiagnosticsResult {
  const chatPane = findActiveChatPane(doc, overrides);
  const threadList = findThreadListContainer(doc, overrides);
  const threadItems = findThreadItems(doc, overrides);
  const msgContainer = findMessageContainer(doc, overrides);
  const composer = queryFirstByKey(doc, 'composerInput', overrides);
  const sendBtn = queryFirstByKey(doc, 'sendButton', overrides, chatPane ?? doc);
  const listingHeader = chatPane
    ? queryFirstByKey(doc, 'listingHeader', overrides, chatPane)
    : queryFirstByKey(doc, 'listingHeader', overrides);
  const unread = findUnreadThreadLinks(doc, overrides);

  flashHighlight(threadList, '#38bdf8');
  flashHighlight(msgContainer, '#34d399');
  flashHighlight(composer, '#22c55e');

  const composerEmpty = !((composer?.textContent ?? '').replace(/\u200B/g, '').trim());

  const items: SelectorDiagnosticItem[] = [
    {
      key: 'threadListContainer',
      label: 'Lista lateral de conversas',
      found: Boolean(threadList),
      count: threadList ? 1 : 0,
      sample: threadList?.textContent?.replace(/\s+/g, ' ').trim().slice(0, 60),
    },
    {
      key: 'threadItem',
      label: 'Itens de conversa (threads)',
      found: threadItems.length > 0,
      count: threadItems.length,
      sample: threadItems[0]?.textContent?.replace(/\s+/g, ' ').trim().slice(0, 60),
    },
    {
      key: 'listingHeader',
      label: 'Cabeçalho / Link do anúncio',
      found: Boolean(listingHeader || (snapshotPreview?.listingTitle && snapshotPreview.listingTitle !== 'Anúncio Marketplace')),
      count: listingHeader ? 1 : snapshotPreview?.listingTitle ? 1 : 0,
      sample:
        snapshotPreview?.listingTitle ||
        listingHeader?.textContent?.replace(/\s+/g, ' ').trim().slice(0, 60),
    },
    {
      key: 'messageContainer',
      label: 'Área de mensagens (painel do chat)',
      found: Boolean(msgContainer),
      count: msgContainer ? 1 : 0,
      sample: msgContainer
        ? `${snapshotPreview?.messagesCount ?? 0} mensagens detectadas`
        : undefined,
    },
    {
      key: 'composerInput',
      label: 'Caixa de digitação (Lexical)',
      found: Boolean(composer),
      count: composer ? 1 : 0,
      sample: composer?.getAttribute('aria-label')?.slice(0, 70),
    },
    {
      key: 'sendButton',
      label: 'Botão Enviar',
      found: Boolean(sendBtn) || Boolean(composer && composerEmpty),
      count: sendBtn ? 1 : 0,
      sample: sendBtn
        ? sendBtn.getAttribute('aria-label')?.slice(0, 60)
        : composer && composerEmpty
          ? 'Aparece após digitar (fallback Enter pronto)'
          : undefined,
    },
    {
      key: 'unreadBadge',
      label: 'Conversas não lidas detectadas',
      found: unread.length > 0,
      count: unread.length,
      sample: unread[0]?.textContent?.replace(/\s+/g, ' ').trim().slice(0, 60),
    },
  ];

  return {
    url,
    isMarketplace,
    marketplaceSignal,
    marketplaceRole,
    marketplaceRoleSignal,
    items,
    snapshotPreview,
  };
}
