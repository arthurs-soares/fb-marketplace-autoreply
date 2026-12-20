import { extractListingId } from '../core/productMatcher';
import { buildExtensionSentKey } from '../core/styleCollector';
import { fastStableHash } from '../shared/hash';
import type { ChatMessage, SelectorOverrides, ThreadSnapshot } from '../shared/types';
import { detectMarketplaceThread } from './marketplaceGuard';
import {
  findActiveChatPane,
  findAllChatPanes,
  findMessageContainer,
  queryFirstByKey,
} from './selectors';

const PRICE_REGEX = /(R\$\s*[\d.,]+|US?\$\s*[\d.,]+|\bGrátis\b|\bFree\b)/i;

const COMPOSER_PREFIX_REGEX =
  /^(?:escrever\s+para|enviar\s+mensagem\s+para|mensagem\s+para|responder\s+a|message|write\s+to|reply\s+to)\s+(.+)$/i;

const GENERIC_HEADING_BLACKLIST = new Set([
  'caixa de entrada',
  'inbox',
  'bate-papos',
  'chats',
  'marketplace',
  'mensagens',
  'messages',
  'facebook',
  'venda',
  'compra',
  'selling',
  'buying',
  'mais',
  'more',
]);

const SELLER_LABEL_HINTS = [
  'você enviou',
  'voce enviou',
  'you sent',
];

const MEDIA_ARIA_SELECTOR =
  'audio, video, [aria-label*="áudio" i], [aria-label*="audio" i], [aria-label*="mensagem de voz" i], [aria-label*="voice message" i], [aria-label*="foto" i], [aria-label*="photo" i], [aria-label*="imagem" i], [aria-label*="image" i], [aria-label*="figurinha" i], [aria-label*="sticker" i], [aria-label*="gif" i]';

const NOISE_LINE_REGEX =
  /^(enviado|enviada|entregue|visto|visualizado|visto por .+|sent|delivered|seen|seen by .+|responder|reply|reagir|react|mais|more|venda|compra|selling|buying|há \d+|agora|ontem|hoje|ver anúncio|ver anuncio|view listing|marcar como pendente|mark as pending|marcar como vendido|mark as sold|avaliar comprador|rate buyer|avaliar vendedor|rate seller|criar plano|create plan|detalhes da conversa|chat details|aa|\d{1,2}:\d{2}|(?:seg|ter|qua|qui|sex|sáb|sab|dom|mon|tue|wed|thu|fri|sat|sun)\.?\s*,?\s*\d{1,2}:\d{2})$/i;

const SYSTEM_BANNER_REGEX =
  /(criptografad|end-to-end|vocês podem trocar mensagens|você e .+ estão conectados|avaliar .+ no marketplace|solicitar avaliação|marcar como pendente|dicas de segurança|safety tips|este anúncio foi|você marcou como|respostas rápidas|quick replies|enviar uma resposta|para ajudar a evitar golpes)/i;

export { fastStableHash };

export function extractThreadIdFromUrl(url: string, fallbackKey: string): string {
  const msgMatch = url.match(/\/messages\/(?:e2ee\/)?t\/([^/?#]+)/i);
  if (msgMatch) return msgMatch[1];
  const mktMatch = url.match(/\/marketplace\/inbox\/(?:item_id\/)?(\d{6,})/i);
  if (mktMatch) return `mkt_${mktMatch[1]}`;
  return `thread_${fastStableHash(fallbackKey)}`;
}

function splitBuyerAndListing(raw: string): { buyerName?: string; listingTitle?: string } {
  const cleaned = raw.replace(/\s+/g, ' ').trim();
  if (!cleaned || GENERIC_HEADING_BLACKLIST.has(cleaned.toLowerCase())) return {};

  const dotSplit = cleaned.split(/\s*[·•]\s*/);
  if (dotSplit.length >= 2 && dotSplit[0].trim() && dotSplit[1].trim()) {
    return {
      buyerName: dotSplit[0].trim(),
      listingTitle: dotSplit.slice(1).join(' · ').trim(),
    };
  }
  return { listingTitle: cleaned };
}

function parseHeaderMetadata(
  doc: Document,
  chatPane: HTMLElement,
  composer: HTMLElement | null,
  overrides?: SelectorOverrides
): {
  buyerName: string;
  listingTitle: string;
  listingId?: string;
  listingPriceText?: string;
} {
  const itemLink = chatPane.querySelector<HTMLAnchorElement>('a[href*="/marketplace/item/"]');
  const listingId = extractListingId(itemLink?.getAttribute('href') ?? undefined);

  let buyerName = '';
  let listingTitle = '';
  let listingPriceText: string | undefined;

  // 1. Fonte mais confiável no Marketplace Inbox: aria-label da caixa Lexical
  // Ex: "Escrever para Jeff · Kit Panelas Ditália Bianco 10 Peças Ant"
  const composerLabel = composer?.getAttribute('aria-label')?.trim() ?? '';
  const composerMatch = composerLabel.match(COMPOSER_PREFIX_REGEX);
  if (composerMatch?.[1]) {
    const parsed = splitBuyerAndListing(composerMatch[1]);
    if (parsed.buyerName) buyerName = parsed.buyerName;
    if (parsed.listingTitle) listingTitle = parsed.listingTitle;
  }

  // 2. Cabeçalhos dentro do chatPane
  const headerCandidates: string[] = [];
  if (overrides?.listingHeader) {
    const customHeader = queryFirstByKey(doc, 'listingHeader', overrides, chatPane);
    if (customHeader?.textContent?.trim()) headerCandidates.push(customHeader.textContent.trim());
  }

  const headings = Array.from(chatPane.querySelectorAll<HTMLElement>('h1, h2, h3, h4, a[role="link"]'));
  for (const h of headings.slice(0, 10)) {
    const txt = h.textContent?.replace(/\s+/g, ' ').trim();
    if (txt && !GENERIC_HEADING_BLACKLIST.has(txt.toLowerCase())) {
      headerCandidates.push(txt);
    }
  }

  for (const text of headerCandidates) {
    if (buyerName && listingTitle) break;
    const parsed = splitBuyerAndListing(text);
    if (parsed.buyerName && parsed.listingTitle) {
      buyerName = buyerName || parsed.buyerName;
      listingTitle = listingTitle || parsed.listingTitle;
      break;
    }
  }

  // 3. Metadados do card/link do anúncio dentro do chatPane
  if (itemLink) {
    const linkText = itemLink.textContent?.replace(/\s+/g, ' ').trim() ?? '';
    const priceMatch = linkText.match(PRICE_REGEX);
    if (priceMatch) {
      listingPriceText = priceMatch[1].trim();
    }
    const cleanLinkTitle = linkText
      .replace(PRICE_REGEX, '')
      .replace(/ver anúncio|ver anuncio|view listing/gi, '')
      .trim();
    if (
      cleanLinkTitle.length > listingTitle.length &&
      !GENERIC_HEADING_BLACKLIST.has(cleanLinkTitle.toLowerCase())
    ) {
      listingTitle = cleanLinkTitle;
    }
  }

  if (!listingTitle && headerCandidates.length > 0) {
    listingTitle = headerCandidates[0];
  }

  if (!listingPriceText) {
    const topText = (chatPane.textContent ?? '').slice(0, 700);
    const priceMatch = topText.match(PRICE_REGEX);
    if (priceMatch) listingPriceText = priceMatch[1].trim();
  }

  return {
    buyerName: buyerName || 'Comprador',
    listingTitle: listingTitle || 'Anúncio Marketplace',
    listingId,
    listingPriceText,
  };
}

function parseRgb(bg: string): [number, number, number, number] | null {
  const m = bg.match(/rgba?\((\d+),\s*(\d+),\s*(\d+)(?:,\s*([\d.]+))?\)/);
  if (!m) return null;
  return [Number(m[1]), Number(m[2]), Number(m[3]), m[4] !== undefined ? Number(m[4]) : 1];
}

function getExactTextRect(el: HTMLElement): DOMRect | null {
  try {
    if (typeof document !== 'undefined' && typeof document.createRange === 'function') {
      const range = document.createRange();
      range.selectNodeContents(el);
      const rect = range.getBoundingClientRect();
      if (rect && rect.width > 0 && rect.height > 0) {
        return rect;
      }
    }
  } catch {
    // Fallback para boundingClientRect do elemento
  }
  if (typeof el.getBoundingClientRect === 'function') {
    const rect = el.getBoundingClientRect();
    if (rect.width > 0 && rect.height > 0) return rect;
  }
  return null;
}

function findBubbleStyleHint(
  node: HTMLElement,
  container: HTMLElement
): {
  box: HTMLElement;
  colorRole: 'buyer' | 'seller' | null;
  colorDesc?: string;
} {
  let cur: HTMLElement | null = node;
  let bestBox: HTMLElement = node;
  let colorRole: 'buyer' | 'seller' | null = null;
  let colorDesc: string | undefined;

  if (typeof window !== 'undefined' && window.getComputedStyle) {
    const containerWidth = container.getBoundingClientRect().width;
    for (let depth = 0; depth < 6 && cur && cur !== container; depth++) {
      const style = window.getComputedStyle(cur);
      const rect = cur.getBoundingClientRect();
      const isReasonableBubble =
        rect.width > 0 && (containerWidth === 0 || rect.width < containerWidth * 0.84);

      if (isReasonableBubble) {
        const bgImg = style.backgroundImage;
        if (bgImg && bgImg !== 'none' && /gradient/i.test(bgImg)) {
          bestBox = cur;
          colorRole = 'seller';
          colorDesc = 'gradient';
          break;
        }

        const rgb = parseRgb(style.backgroundColor);
        if (rgb && rgb[3] > 0.2) {
          const [r, g, b] = rgb;
          const maxC = Math.max(r, g, b);
          const minC = Math.min(r, g, b);
          const saturation = maxC - minC;
          bestBox = cur;

          // Bolha do vendedor no Messenger/Marketplace: azul/roxo/rosa bem saturado
          if (saturation >= 45 && (b >= 145 || r >= 170)) {
            colorRole = 'seller';
            colorDesc = `rgb(${r},${g},${b})`;
            break;
          }
          // Bolha do comprador: cinza claro ou cinza escuro neutro
          if (saturation <= 24 && maxC >= 28 && maxC <= 248) {
            colorRole = 'buyer';
            colorDesc = `rgb(${r},${g},${b})`;
            break;
          }
        }
      }

      cur = cur.parentElement;
    }
  }

  return { box: bestBox, colorRole, colorDesc };
}

function hasBuyerAvatarOnLeft(rowRoot: HTMLElement, containerRect: DOMRect, buyerName: string): boolean {
  if (containerRect.width <= 120) return false;
  const normalizedBuyer = buyerName.trim().toLowerCase();
  const imgs = Array.from(rowRoot.querySelectorAll<HTMLElement>('img, svg image'));

  for (const img of imgs) {
    const rect = img.getBoundingClientRect();
    // Avatar de remetente na esquerda tem ~24–40px (mini ícone "visto por" na direita tem <= 16px)
    if (rect.width >= 20 && rect.width <= 44 && rect.height >= 20 && rect.height <= 44) {
      const distLeft = rect.left - containerRect.left;
      if (distLeft < containerRect.width * 0.25) {
        return true;
      }
    }
    const alt = (img.getAttribute('alt') ?? '').toLowerCase();
    if (
      normalizedBuyer.length >= 2 &&
      normalizedBuyer !== 'comprador' &&
      alt.includes(normalizedBuyer) &&
      rect.width >= 20
    ) {
      return true;
    }
  }
  return false;
}

interface RoleClassification {
  role: 'buyer' | 'seller' | null;
  reason: string;
}

function classifyElementRole(
  el: HTMLElement,
  container: HTMLElement,
  buyerName: string
): RoleClassification {
  // 1. Atributos explícitos (testes / overrides)
  const explicitTarget = el.closest<HTMLElement>('[data-author], [data-sender-role]');
  const explicitRole =
    explicitTarget?.getAttribute('data-author') ||
    explicitTarget?.getAttribute('data-sender-role');
  if (explicitRole === 'buyer' || explicitRole === 'seller') {
    return { role: explicitRole, reason: 'attr' };
  }

  const rowRoot = el.closest<HTMLElement>('[role="row"], [role="gridcell"]') ?? el;

  // 2. Headings/rótulos exclusivos de autor do row (ignora botões/tooltips/reações!)
  const ownAria = (rowRoot.getAttribute('aria-label') ?? '').toLowerCase();
  const authorHeadings = Array.from(rowRoot.querySelectorAll<HTMLElement>('h4, h5, h6'))
    .map((n) => (n.textContent ?? '').trim().toLowerCase())
    .join(' ');
  const combinedAuthorText = `${ownAria} ${authorHeadings}`.trim();

  for (const hint of SELLER_LABEL_HINTS) {
    if (combinedAuthorText.includes(hint)) {
      return { role: 'seller', reason: `label:${hint}` };
    }
  }

  const normalizedBuyer = buyerName.trim().toLowerCase();
  if (
    normalizedBuyer.length >= 2 &&
    normalizedBuyer !== 'comprador' &&
    (ownAria.includes(normalizedBuyer) || authorHeadings.includes(normalizedBuyer))
  ) {
    return { role: 'buyer', reason: `label:${normalizedBuyer}` };
  }

  // 3. CSS inline de alinhamento (sobe até 3 ancestrais dentro do container)
  let alignNode: HTMLElement | null = el;
  for (let i = 0; i < 4 && alignNode && alignNode !== container; i++) {
    const styleAttr = (alignNode.getAttribute('style') ?? '').toLowerCase();
    if (
      styleAttr.includes('flex-end') ||
      styleAttr.includes('text-align: right') ||
      styleAttr.includes('margin-left: auto')
    ) {
      return { role: 'seller', reason: 'style:right' };
    }
    if (
      styleAttr.includes('flex-start') ||
      styleAttr.includes('text-align: left') ||
      styleAttr.includes('margin-right: auto')
    ) {
      return { role: 'buyer', reason: 'style:left' };
    }
    alignNode = alignNode.parentElement;
  }

  // 4. Sinais reais de layout no navegador (avatar à esquerda + geometria exata do texto + cor)
  const cRect =
    typeof container.getBoundingClientRect === 'function'
      ? container.getBoundingClientRect()
      : null;

  if (cRect && cRect.width > 120) {
    if (hasBuyerAvatarOnLeft(rowRoot, cRect, buyerName)) {
      return { role: 'buyer', reason: 'avatar:left' };
    }

    const { box, colorRole, colorDesc } = findBubbleStyleHint(el, container);
    const textRect = getExactTextRect(el);
    const boxRect =
      typeof box.getBoundingClientRect === 'function' ? box.getBoundingClientRect() : null;

    // Usa o retângulo mais preciso (texto via Range ou caixa da bolha se estreita)
    const measureRect =
      textRect && textRect.width < cRect.width * 0.88
        ? textRect
        : boxRect && boxRect.width > 0 && boxRect.width < cRect.width * 0.85
          ? boxRect
          : null;

    if (measureRect) {
      const distLeft = Math.round(measureRect.left - cRect.left);
      const distRight = Math.round(cRect.right - measureRect.right);

      // Mensagem do comprador encosta na esquerda (distLeft ~40–100px, distRight bem maior)
      // Mensagem do vendedor encosta na direita (distRight ~12–70px, distLeft bem maior)
      if (distLeft + 24 < distRight) {
        return { role: 'buyer', reason: `geom:L${distLeft}<R${distRight}` };
      }
      if (distRight + 24 < distLeft) {
        return { role: 'seller', reason: `geom:R${distRight}<L${distLeft}` };
      }
    }

    if (colorRole) {
      return { role: colorRole, reason: `color:${colorDesc ?? colorRole}` };
    }
  } else {
    const { colorRole, colorDesc } = findBubbleStyleHint(el, container);
    if (colorRole) {
      return { role: colorRole, reason: `color:${colorDesc ?? colorRole}` };
    }
  }

  return { role: null, reason: 'unknown' };
}

function isSkippableChatText(raw: string, listingTitle: string, buyerName: string): boolean {
  if (!raw || raw.length === 0) return true;
  if (NOISE_LINE_REGEX.test(raw)) return true;
  if (SYSTEM_BANNER_REGEX.test(raw)) return true;
  const lower = raw.toLowerCase();
  if (SELLER_LABEL_HINTS.some((h) => lower === h)) return true;
  if (GENERIC_HEADING_BLACKLIST.has(lower)) return true;
  if (buyerName && lower === buyerName.toLowerCase()) return true;
  if (listingTitle && lower === listingTitle.toLowerCase()) return true;
  if (buyerName && lower.includes(`${buyerName.toLowerCase()} ·`)) return true;
  return false;
}

function isInsideInteractiveChrome(node: HTMLElement): boolean {
  // Ignora botões de resposta rápida, menus, abas, cabeçalho e cards de ação do Marketplace
  return Boolean(
    node.closest(
      'button, [role="button"], [role="toolbar"], [role="menu"], [role="menuitem"], [role="tablist"], [role="tab"], [role="banner"], header, a[href*="/marketplace/item/"]'
    )
  );
}

function extractMessageTextFromRow(
  row: HTMLElement,
  listingTitle: string,
  buyerName: string
): { text: string; hasMedia: boolean; primaryTextNode: HTMLElement | null } {
  const hasMedia = Boolean(row.querySelector(MEDIA_ARIA_SELECTOR));

  const textNodes = Array.from(row.querySelectorAll<HTMLElement>('div[dir="auto"], span[dir="auto"]'));
  const collected: string[] = [];
  let primaryTextNode: HTMLElement | null = null;

  for (const node of textNodes) {
    if (node.querySelector('div[dir="auto"], span[dir="auto"]')) continue;
    if (isInsideInteractiveChrome(node)) continue;
    const raw = node.textContent?.trim() ?? '';
    if (isSkippableChatText(raw, listingTitle, buyerName)) continue;
    if (!primaryTextNode) primaryTextNode = node;
    collected.push(raw);
  }

  const deduped = collected.filter((line, idx) => idx === 0 || line !== collected[idx - 1]);
  return {
    text: deduped.join('\n').trim(),
    hasMedia,
    primaryTextNode,
  };
}

function extractMessagesFromContainer(
  container: HTMLElement,
  composer: HTMLElement | null,
  listingTitle: string,
  buyerName: string
): ChatMessage[] {
  const messages: ChatMessage[] = [];

  // Estratégia A: linhas semânticas ([role="row"] / [data-testid*="message_container"])
  let rows = Array.from(
    container.querySelectorAll<HTMLElement>('[role="row"], [data-testid*="message_container"]')
  ).filter((r) => !composer || (!r.contains(composer) && !composer.contains(r)));

  if (rows.length === 0) {
    rows = Array.from(container.querySelectorAll<HTMLElement>('[data-author], [data-sender-role]'));
  }

  for (const row of rows) {
    const parentRow = row.parentElement?.closest('[role="row"], [data-testid*="message_container"]');
    if (parentRow && container.contains(parentRow)) continue;

    const { text, hasMedia, primaryTextNode } = extractMessageTextFromRow(
      row,
      listingTitle,
      buyerName
    );
    if (!text && !hasMedia) continue;

    const classified = classifyElementRole(primaryTextNode ?? row, container, buyerName);
    if (!classified.role) continue;

    messages.push({
      role: classified.role,
      text: text || '[Anexo de mídia]',
      hasMedia,
      roleReason: classified.reason,
    });
  }

  if (messages.length > 0) return messages;

  // Estratégia B (Fallback Marketplace Inbox): varre folhas dir="auto" + mídia fora de botões/chrome
  const leafCandidates = Array.from(
    container.querySelectorAll<HTMLElement>(`div[dir="auto"], span[dir="auto"], ${MEDIA_ARIA_SELECTOR}`)
  ).filter((node) => {
    if (composer && (composer.contains(node) || node.contains(composer))) return false;
    if (isInsideInteractiveChrome(node)) return false;
    return true;
  });

  const seenNodes = new Set<HTMLElement>();
  for (const node of leafCandidates) {
    if (seenNodes.has(node)) continue;
    const isMedia = node.matches(MEDIA_ARIA_SELECTOR);
    if (!isMedia && node.querySelector('div[dir="auto"], span[dir="auto"]')) continue;

    const raw = isMedia ? '' : (node.textContent?.trim() ?? '');
    if (!isMedia && isSkippableChatText(raw, listingTitle, buyerName)) continue;

    const classified = classifyElementRole(node, container, buyerName);
    if (!classified.role) continue;

    seenNodes.add(node);
    const text = isMedia ? '[Anexo de mídia]' : raw;
    const prev = messages[messages.length - 1];
    if (prev && prev.role === classified.role && prev.text === text) continue;

    messages.push({
      role: classified.role,
      text,
      hasMedia: isMedia,
      roleReason: classified.reason,
    });
  }

  return messages;
}

function resolvePaneThreadId(
  doc: Document,
  url: string,
  chatPane: HTMLElement,
  fallbackKey: string
): { threadId: string; threadUrl: string } {
  const paneMsgLink = chatPane.querySelector<HTMLAnchorElement>(
    'a[href*="/messages/t/"], a[href*="/messages/e2ee/t/"]'
  );
  const paneHref = paneMsgLink?.getAttribute('href')?.trim();
  if (paneHref) {
    const absHref = paneHref.startsWith('http') ? paneHref : `https://www.facebook.com${paneHref}`;
    return {
      threadId: extractThreadIdFromUrl(absHref, fallbackKey),
      threadUrl: absHref,
    };
  }

  const mainRoot = doc.querySelector<HTMLElement>('div[role="main"]');
  const isFloatingPopup =
    chatPane.getAttribute('role') === 'dialog' ||
    Boolean(mainRoot && chatPane !== doc.body && !mainRoot.contains(chatPane));

  if (isFloatingPopup) {
    return {
      threadId: `thread_${fastStableHash(fallbackKey)}`,
      threadUrl: url,
    };
  }

  return {
    threadId: extractThreadIdFromUrl(url, fallbackKey),
    threadUrl: url,
  };
}

export interface PaneHeaderMeta {
  threadId: string;
  threadUrl: string;
  isMarketplace: boolean;
  marketplaceSignal: string;
  listingId?: string;
  listingTitle: string;
  listingPriceText?: string;
  buyerName: string;
}

export function extractPaneHeaderMeta(
  doc: Document,
  url: string,
  chatPane: HTMLElement,
  composer: HTMLElement | null,
  overrides?: SelectorOverrides
): PaneHeaderMeta {
  const mkt = detectMarketplaceThread(doc, url, overrides, chatPane);
  const meta = parseHeaderMetadata(doc, chatPane, composer, overrides);
  const { threadId, threadUrl } = resolvePaneThreadId(
    doc,
    url,
    chatPane,
    `${meta.buyerName}|${meta.listingId || meta.listingTitle}`
  );
  return {
    threadId,
    threadUrl,
    isMarketplace: mkt.isMarketplace,
    marketplaceSignal: mkt.signal,
    listingId: meta.listingId,
    listingTitle: meta.listingTitle,
    listingPriceText: meta.listingPriceText,
    buyerName: meta.buyerName,
  };
}

function extractSnapshotForPane(
  doc: Document,
  url: string,
  chatPane: HTMLElement,
  composer: HTMLElement | null,
  overrides?: SelectorOverrides,
  maxMessages = 14
): ThreadSnapshot {
  const mkt = detectMarketplaceThread(doc, url, overrides, chatPane);
  const meta = parseHeaderMetadata(doc, chatPane, composer, overrides);
  const { threadId, threadUrl } = resolvePaneThreadId(
    doc,
    url,
    chatPane,
    `${meta.buyerName}|${meta.listingId || meta.listingTitle}`
  );

  const container = findMessageContainer(doc, overrides, chatPane, composer) ?? chatPane;
  const allMessages = extractMessagesFromContainer(
    container,
    composer,
    meta.listingTitle,
    meta.buyerName
  );

  const slicedMessages = allMessages.slice(-maxMessages);
  const lastMessage = slicedMessages[slicedMessages.length - 1];
  const lastMessageRole: ThreadSnapshot['lastMessageRole'] = lastMessage?.role ?? 'unknown';

  // Consolida sequência final de mensagens consecutivas do comprador
  const trailingBuyerMessages: ChatMessage[] = [];
  for (let i = slicedMessages.length - 1; i >= 0; i--) {
    if (slicedMessages[i].role === 'buyer') {
      trailingBuyerMessages.unshift(slicedMessages[i]);
    } else {
      break;
    }
  }

  const lastBuyerMessageText = trailingBuyerMessages
    .map((m) => m.text)
    .filter((t) => t !== '[Anexo de mídia]')
    .join('\n')
    .trim();

  const lastBuyerHasOnlyMedia =
    trailingBuyerMessages.length > 0 &&
    trailingBuyerMessages.every(
      (m) => m.hasMedia && (m.text === '[Anexo de mídia]' || m.text.length === 0)
    );

  const lastBuyerMessageHash =
    trailingBuyerMessages.length > 0
      ? fastStableHash(
          `${threadId}|buyer|${trailingBuyerMessages
            .map((m) => `${m.text.trim().toLowerCase()}:${Boolean(m.hasMedia)}`)
            .join('|')}`
        )
      : '';

  const lastSellerMsg = [...slicedMessages].reverse().find((m) => m.role === 'seller');
  const lastSellerMessageHash = lastSellerMsg
    ? buildExtensionSentKey(threadId, lastSellerMsg.text)
    : undefined;

  return {
    threadId,
    threadUrl,
    isMarketplace: mkt.isMarketplace,
    marketplaceSignal: mkt.signal,
    listingId: meta.listingId,
    listingTitle: meta.listingTitle,
    listingPriceText: meta.listingPriceText,
    buyerName: meta.buyerName,
    messages: slicedMessages,
    lastBuyerMessageText:
      lastBuyerMessageText || (lastBuyerHasOnlyMedia ? '[Mídia recebida]' : ''),
    lastBuyerMessageHash,
    lastBuyerHasOnlyMedia,
    lastMessageRole,
    lastSellerMessageHash,
    capturedAt: Date.now(),
  };
}

export function extractAllThreadSnapshots(
  doc: Document,
  url: string,
  overrides?: SelectorOverrides,
  maxMessages = 14
): ThreadSnapshot[] {
  const panes = findAllChatPanes(doc, overrides);
  if (panes.length === 0) {
    const single = extractThreadSnapshot(doc, url, overrides, maxMessages);
    return single.messages.length > 0 ? [single] : [];
  }

  const seenThreadIds = new Set<string>();
  const snapshots: ThreadSnapshot[] = [];
  for (const { pane, composer } of panes) {
    const snap = extractSnapshotForPane(doc, url, pane, composer, overrides, maxMessages);
    if (seenThreadIds.has(snap.threadId)) continue;
    seenThreadIds.add(snap.threadId);
    snapshots.push(snap);
  }
  return snapshots;
}

export function extractThreadSnapshot(
  doc: Document,
  url: string,
  overrides?: SelectorOverrides,
  maxMessages = 14
): ThreadSnapshot {
  const mkt = detectMarketplaceThread(doc, url, overrides);
  const activePane = findActiveChatPane(doc, overrides);
  const composer =
    (activePane ? queryFirstByKey(doc, 'composerInput', overrides, activePane) : null) ??
    queryFirstByKey(doc, 'composerInput', overrides);

  // Se não há caixa de digitação aberta, nenhuma conversa está carregada (evita ler "Venda / Compra")
  if (!composer && !doc.querySelector('[data-author], [data-sender-role], [role="row"]')) {
    return {
      threadId: extractThreadIdFromUrl(url, 'empty'),
      threadUrl: url,
      isMarketplace: mkt.isMarketplace,
      marketplaceSignal: mkt.signal,
      listingTitle: 'Nenhuma conversa aberta',
      buyerName: 'Comprador',
      messages: [],
      lastBuyerMessageText: '',
      lastBuyerMessageHash: '',
      lastBuyerHasOnlyMedia: false,
      lastMessageRole: 'unknown',
      capturedAt: Date.now(),
    };
  }

  const chatPane = activePane ?? doc.body;
  return extractSnapshotForPane(doc, url, chatPane, composer, overrides, maxMessages);
}
