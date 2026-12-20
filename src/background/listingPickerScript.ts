export interface PickerSelectedCardPayload {
  listingId: string;
  listingUrl: string;
  title: string;
  priceText?: string;
  statusText?: string;
  isSold?: boolean;
  isPending?: boolean;
  description?: string;
  condition?: string;
}

export interface PickerThemeTokens {
  surface: string;
  popover: string;
  surfaceAlpha: string;
  secondary: string;
  active: string;
  divider: string;
  dividerSubtle: string;
  textPrimary: string;
  textSecondary: string;
  textDisabled: string;
  blue: string;
  blueText: string;
  blueBorder: string;
  redBadge: string;
  redSoft: string;
  redBorder: string;
  redText: string;
  amberSoft: string;
  amberText: string;
  focusRing: string;
  shadowPopover: string;
  shadowFloating: string;
}

export interface PickerMountArgs {
  existingListingIds: string[];
  existingNormalizedTitles: string[];
  aiReady: boolean;
  defaultAutoStudy: boolean;
  fontFamily: string;
  tokens: {
    light: PickerThemeTokens;
    dark: PickerThemeTokens;
  };
}

/**
 * Executa no MAIN WORLD da aba /marketplace/you/selling.
 * Atende pedidos do overlay (ISOLATED world) via CustomEvent para resolver
 * o listingId oficial (e descrição/preço do Relay se já em memória) dos cards selecionados
 * usando: (1) link direto, (2) React Fiber upward (`__id`, `listingID`, `id`),
 * (3) Relay RecordSource + SSR JSON por título, (4) abertura rápida do menu "..." do card.
 * IMPORTANTE: função 100% autocontida (exigência de chrome.scripting.executeScript).
 */
export function mountListingPickerMainBridgeInPage(): void {
  const win = window as unknown as Record<string, unknown>;
  const CLEANUP_KEY = '__fbAutoReplyPickerMainCleanup__';
  if (typeof win[CLEANUP_KEY] === 'function') {
    try {
      (win[CLEANUP_KEY] as () => void)();
    } catch {
      // ignora
    }
  }

  const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

  const cleanText = (raw: string): string =>
    raw
      .replace(/[\u2800\u200B-\u200F\u202A-\u202E\u2060\uFEFF\u00AD]/g, '')
      .replace(/\u00A0/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();

  const normalizeKey = (raw: string): string =>
    cleanText(raw)
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase()
      .replace(/[^a-z0-9\s]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();

  const readFieldStr = (obj: Record<string, unknown>, keys: string[]): string | undefined => {
    for (const k of keys) {
      const v = obj[k];
      if (typeof v === 'string' && v.trim()) return cleanText(v);
      if (v && typeof v === 'object' && !Array.isArray(v)) {
        const t = (v as Record<string, unknown>).text;
        if (typeof t === 'string' && t.trim()) return cleanText(t);
      }
    }
    return undefined;
  };

  interface RelayRecordHint {
    listingId: string;
    title: string;
    normTitle: string;
    priceText?: string;
    description?: string;
    condition?: string;
  }

  const collectRelayHints = (): RelayRecordHint[] => {
    const byId = new Map<string, RelayRecordHint>();
    const addHint = (h: RelayRecordHint) => {
      if (!/^\d{8,}$/.test(h.listingId)) return;
      const prev = byId.get(h.listingId);
      if (!prev) {
        byId.set(h.listingId, h);
        return;
      }
      byId.set(h.listingId, {
        ...prev,
        title: h.title.length > prev.title.length ? h.title : prev.title,
        normTitle: h.normTitle.length > prev.normTitle.length ? h.normTitle : prev.normTitle,
        priceText: h.priceText || prev.priceText,
        description:
          h.description && h.description.length > (prev.description?.length ?? 0)
            ? h.description
            : prev.description,
        condition: h.condition || prev.condition,
      });
    };

    // 1. Relay RecordSource no React Context / Fiber
    const mainRoot = document.querySelector<HTMLElement>('div[role="main"]') ?? document.body;
    const findFiber = (el: Element | null): Record<string, unknown> | null => {
      if (!el) return null;
      const rec = el as unknown as Record<string, unknown>;
      const k = Object.keys(rec).find((key) => key.startsWith('__reactFiber$'));
      return k && rec[k] && typeof rec[k] === 'object' ? (rec[k] as Record<string, unknown>) : null;
    };

    const startFiber =
      findFiber(mainRoot) ?? findFiber(mainRoot.firstElementChild) ?? findFiber(document.body);
    const envs: Array<Record<string, unknown>> = [];
    const seenEnvs = new Set<object>();

    const collectEnv = (obj: unknown, depth: number) => {
      if (!obj || typeof obj !== 'object' || depth > 3) return;
      const rec = obj as Record<string, unknown>;
      if (typeof rec.getStore === 'function') {
        if (!seenEnvs.has(rec)) {
          seenEnvs.add(rec);
          envs.push(rec);
        }
        return;
      }
      if (depth < 3) {
        for (const k of ['environment', 'relayEnvironment', 'value', 'context']) {
          if (rec[k] && typeof rec[k] === 'object') {
            collectEnv(rec[k], depth + 1);
          }
        }
      }
    };

    let up = startFiber;
    let upSteps = 0;
    while (up && upSteps < 100) {
      collectEnv(up.memoizedProps, 0);
      if (up.memoizedState && typeof up.memoizedState === 'object') {
        collectEnv(up.memoizedState, 0);
      }
      const fType = up.type as Record<string, unknown> | null | undefined;
      if (fType && typeof fType === 'object') {
        const ctx = (fType._context ?? fType) as Record<string, unknown>;
        if (ctx && typeof ctx === 'object' && '_currentValue' in ctx) {
          collectEnv(ctx._currentValue, 0);
        }
      }
      up = (up.return as Record<string, unknown> | null) ?? null;
      upSteps++;
    }

    for (const env of envs) {
      try {
        const store = (env.getStore as () => Record<string, unknown> | undefined)();
        const source =
          typeof store?.getSource === 'function'
            ? (store.getSource as () => Record<string, unknown> | undefined)()
            : undefined;
        if (!source) continue;
        const rawRecords =
          typeof source.toJSON === 'function'
            ? (source.toJSON as () => Record<string, Record<string, unknown>>)()
            : (source._records as
                | Map<string, Record<string, unknown>>
                | Record<string, Record<string, unknown>>
                | undefined);
        if (!rawRecords || typeof rawRecords !== 'object') continue;
        const records: Record<string, Record<string, unknown>> =
          rawRecords instanceof Map
            ? Object.fromEntries(rawRecords.entries())
            : rawRecords;

        const resolveRef = (val: unknown): Record<string, unknown> | undefined => {
          if (!val || typeof val !== 'object') return undefined;
          const v = val as Record<string, unknown>;
          return typeof v.__ref === 'string' ? records[v.__ref] : v;
        };

        for (const rec of Object.values(records)) {
          if (!rec || typeof rec !== 'object') continue;
          const rawIdVal = rec.id ?? rec.listing_id;
          const rawId =
            typeof rawIdVal === 'string' || typeof rawIdVal === 'number'
              ? String(rawIdVal).trim()
              : '';
          if (!/^\d{8,}$/.test(rawId)) continue;
          const title = readFieldStr(rec, [
            'marketplace_listing_title',
            'custom_title',
            'story_title',
            'title',
            'name',
          ]);
          if (!title) continue;
          const priceRec = resolveRef(rec.listing_price) ?? resolveRef(rec.formatted_price);
          const priceText =
            (priceRec && typeof priceRec.formatted_amount === 'string' && priceRec.formatted_amount) ||
            (priceRec && typeof priceRec.amount === 'string' && priceRec.amount) ||
            undefined;
          const descRec = resolveRef(rec.redacted_description);
          const description =
            (descRec && typeof descRec.text === 'string' ? cleanText(descRec.text) : undefined) ||
            readFieldStr(rec, ['redacted_description', 'marketplace_listing_description', 'description']);
          addHint({
            listingId: rawId,
            title,
            normTitle: normalizeKey(title),
            priceText: priceText ? cleanText(priceText) : undefined,
            description,
            condition: readFieldStr(rec, ['condition', 'item_condition']),
          });
        }
      } catch {
        // ignora
      }
    }

    // 2. Scripts JSON SSR já na página
    const scripts = Array.from(
      document.querySelectorAll<HTMLScriptElement>('script[type="application/json"]')
    );
    for (const script of scripts) {
      const txt = script.textContent?.trim();
      if (!txt || !txt.startsWith('{') || !txt.includes('marketplace_listing_title')) continue;
      try {
        const parsed = JSON.parse(txt) as unknown;
        const visited = new Set<object>();
        const stack: Array<{ node: unknown; depth: number }> = [{ node: parsed, depth: 0 }];
        while (stack.length > 0) {
          const { node, depth } = stack.pop()!;
          if (!node || typeof node !== 'object' || depth > 20) continue;
          if (visited.has(node)) continue;
          visited.add(node);
          if (Array.isArray(node)) {
            for (let i = 0; i < node.length; i++) stack.push({ node: node[i], depth: depth + 1 });
            continue;
          }
          const rec = node as Record<string, unknown>;
          const rawId =
            typeof rec.id === 'string' && /^\d{8,}$/.test(rec.id.trim())
              ? rec.id.trim()
              : typeof rec.listing_id === 'string' && /^\d{8,}$/.test(rec.listing_id.trim())
                ? rec.listing_id.trim()
                : undefined;
          if (rawId && ('marketplace_listing_title' in rec || 'listing_price' in rec)) {
            const title = readFieldStr(rec, ['marketplace_listing_title', 'custom_title', 'title']);
            if (title) {
              const lp = rec.listing_price as Record<string, unknown> | undefined;
              const priceText =
                lp && typeof lp.formatted_amount === 'string'
                  ? cleanText(lp.formatted_amount)
                  : undefined;
              addHint({
                listingId: rawId,
                title,
                normTitle: normalizeKey(title),
                priceText,
                description: readFieldStr(rec, ['redacted_description', 'description']),
                condition: readFieldStr(rec, ['condition', 'item_condition']),
              });
            }
          }
          for (const v of Object.values(rec)) {
            if (v && typeof v === 'object') stack.push({ node: v, depth: depth + 1 });
          }
        }
      } catch {
        // ignora
      }
    }

    return Array.from(byId.values());
  };

  const findListingIdUpward = (el: HTMLElement, expectedNormTitle: string): string | undefined => {
    const recEl = el as unknown as Record<string, unknown>;
    const fiberKey = Object.keys(recEl).find((k) => k.startsWith('__reactFiber$'));
    if (!fiberKey) return undefined;

    const prefix = expectedNormTitle.slice(0, 14);
    let fallbackId: string | undefined;
    let cur = recEl[fiberKey] as Record<string, unknown> | null | undefined;
    let upSteps = 0;

    const scanObj = (rootObj: unknown): string | undefined => {
      if (!rootObj || typeof rootObj !== 'object') return undefined;
      const seen = new Set<object>();
      const stack: Array<{ node: unknown; depth: number }> = [{ node: rootObj, depth: 0 }];
      let count = 0;

      while (stack.length > 0 && count < 450) {
        const { node, depth } = stack.pop()!;
        if (!node || typeof node !== 'object' || depth > 7) continue;
        if (node instanceof Node || node === window) continue;
        if (seen.has(node)) continue;
        seen.add(node);
        count++;

        if (Array.isArray(node)) {
          for (let i = 0; i < Math.min(node.length, 40); i++) {
            if (node[i] && typeof node[i] === 'object') {
              stack.push({ node: node[i], depth: depth + 1 });
            }
          }
          continue;
        }

        const r = node as Record<string, unknown>;
        if ('stateNode' in r && ('alternate' in r || 'return' in r)) continue;
        if (typeof r.getStore === 'function' || typeof r.executeMutation === 'function') continue;

        for (const k of [
          'listingID',
          'listingId',
          'listing_id',
          'marketplaceListingID',
          'marketplace_listing_id',
          'product_item_id',
          'productItemID',
          'itemID',
          'item_id',
        ]) {
          const val = r[k];
          if ((typeof val === 'string' || typeof val === 'number') && /^\d{8,}$/.test(String(val).trim())) {
            return String(val).trim();
          }
        }

        if (
          typeof r.__id === 'string' &&
          /^\d{8,}$/.test(r.__id.trim()) &&
          ('__fragments' in r || '__fragmentOwner' in r || '__isNode' in r)
        ) {
          if (!fallbackId) fallbackId = r.__id.trim();
        }

        for (const urlKey of ['href', 'url', 'uri', 'permalink_url', 'shareUrl']) {
          const u = r[urlKey];
          if (typeof u === 'string') {
            const m =
              u.match(/\/marketplace\/item\/(\d{8,})/i) ??
              u.match(/[?&]listing_id=(\d{8,})/i);
            if (m?.[1]) return m[1];
          }
        }

        const idVal = r.id;
        const idStr =
          typeof idVal === 'string' || typeof idVal === 'number' ? String(idVal).trim() : '';
        if (/^\d{8,}$/.test(idStr)) {
          const objTitle =
            readFieldStr(r, ['marketplace_listing_title', 'custom_title', 'story_title', 'title', 'name']) ?? '';
          if (prefix.length >= 5 && objTitle && normalizeKey(objTitle).includes(prefix)) {
            return idStr;
          }
          if (
            !fallbackId &&
            ('marketplace_listing_title' in r ||
              'custom_title' in r ||
              'story_title' in r ||
              'listing_price' in r ||
              'formatted_price' in r ||
              'strikethrough_price' in r ||
              'is_sold' in r ||
              'is_pending' in r ||
              'is_draft' in r ||
              'is_live' in r ||
              (typeof r.__typename === 'string' && /marketplace|commerce|listing/i.test(r.__typename)))
          ) {
            fallbackId = idStr;
          }
        }

        const keys = Object.keys(r);
        for (let i = 0; i < keys.length; i++) {
          const k = keys[i];
          if (
            k === 'return' ||
            k === 'stateNode' ||
            k === '_owner' ||
            k === '_debugOwner' ||
            k === 'alternate' ||
            k === 'children' ||
            k === 'ref'
          ) {
            continue;
          }
          const v = r[k];
          if (v && typeof v === 'object') {
            stack.push({ node: v, depth: depth + 1 });
          }
        }
      }
      return undefined;
    };

    while (cur && upSteps < 35) {
      const fromProps = scanObj(cur.memoizedProps);
      if (fromProps) return fromProps;

      let hook = cur.memoizedState as Record<string, unknown> | null | undefined;
      let h = 0;
      while (hook && typeof hook === 'object' && h < 12) {
        const fromHook = scanObj(hook.memoizedState);
        if (fromHook) return fromHook;
        hook = hook.next as Record<string, unknown> | null | undefined;
        h++;
      }

      if (fallbackId && upSteps >= 6) return fallbackId;
      cur = (cur.return as Record<string, unknown> | null) ?? null;
      upSteps++;
    }

    return fallbackId;
  };

  const resolveViaMoreMenu = async (
    card: HTMLElement,
    expectedNormTitle: string
  ): Promise<string | undefined> => {
    const cardButtons = Array.from(
      card.querySelectorAll<HTMLElement>('[role="button"], button')
    ).filter((b) => {
      if (b.hasAttribute('data-fb-autoreply-pick-btn')) return false;
      const r = b.getBoundingClientRect();
      return r.width >= 20 && r.height >= 20;
    });

    const moreBtn =
      cardButtons.find((b) => {
        const aria = (b.getAttribute('aria-label') ?? '').toLowerCase();
        const hasPopup = b.getAttribute('aria-haspopup') === 'menu';
        const txt = cleanText(b.textContent ?? '');
        return (
          hasPopup ||
          /mais|more|op[cç][oõ]es|options/i.test(aria) ||
          txt === '...' ||
          txt === '⋯' ||
          txt === '•••'
        );
      }) ?? cardButtons[cardButtons.length - 1];

    if (!moreBtn) return undefined;

    try {
      moreBtn.scrollIntoView({ block: 'center', behavior: 'instant' as ScrollBehavior });
    } catch {
      // ignora
    }
    try {
      moreBtn.click();
    } catch {
      return undefined;
    }

    await wait(380);

    let foundId: string | undefined;
    const menus = Array.from(
      document.querySelectorAll<HTMLElement>('[role="menu"], [role="dialog"]')
    );
    for (const menu of menus) {
      const menuLinks = Array.from(
        menu.querySelectorAll<HTMLAnchorElement>(
          'a[href*="/marketplace/item/"], a[href*="listing_id="], a[href*="/marketplace/edit"]'
        )
      );
      for (const a of menuLinks) {
        const href = a.getAttribute('href') ?? '';
        const m =
          href.match(/\/marketplace\/item\/(\d{8,})/i) ??
          href.match(/[?&]listing_id=(\d{8,})/i);
        if (m?.[1]) {
          foundId = m[1];
          break;
        }
      }
      if (foundId) break;

      const menuItems = Array.from(menu.querySelectorAll<HTMLElement>('[role="menuitem"]'));
      for (const mi of menuItems) {
        const fromFiber = findListingIdUpward(mi, expectedNormTitle);
        if (fromFiber) {
          foundId = fromFiber;
          break;
        }
      }
      if (foundId) break;
    }

    try {
      moreBtn.click();
    } catch {
      // ignora
    }
    await wait(140);
    return foundId;
  };

  const onResolveRequest = async (ev: Event) => {
    const customEv = ev as CustomEvent<{
      requestId: string;
      cards: Array<{ markerId: string; title: string; allowMenuClick?: boolean }>;
    }>;
    const detail = customEv.detail;
    if (!detail?.requestId || !Array.isArray(detail.cards)) return;

    const hints = collectRelayHints();
    const results: Array<{
      markerId: string;
      listingId?: string;
      title?: string;
      priceText?: string;
      description?: string;
      condition?: string;
    }> = [];

    for (const req of detail.cards) {
      const card = document.querySelector<HTMLElement>(
        `[data-fb-autoreply-card-id="${req.markerId}"]`
      );
      const normTitle = normalizeKey(req.title);
      const normPrefix = normTitle.slice(0, 14);

      let matchedHint = hints.find(
        (h) =>
          (normTitle.length >= 4 && h.normTitle === normTitle) ||
          (normPrefix.length >= 8 &&
            (h.normTitle.startsWith(normPrefix) || normTitle.startsWith(h.normTitle.slice(0, 14))))
      );

      let listingId: string | undefined;

      if (card) {
        const directLink = card.querySelector<HTMLAnchorElement>(
          'a[href*="/marketplace/item/"], a[href*="listing_id="]'
        );
        const href = directLink?.getAttribute('href') ?? '';
        const m =
          href.match(/\/marketplace\/item\/(\d{8,})/i) ??
          href.match(/[?&]listing_id=(\d{8,})/i);
        if (m?.[1]) listingId = m[1];

        if (!listingId) {
          const actionBtn = Array.from(
            card.querySelectorAll<HTMLElement>('[role="button"], button')
          ).find((b) => !b.hasAttribute('data-fb-autoreply-pick-btn'));
          listingId =
            (actionBtn ? findListingIdUpward(actionBtn, normTitle) : undefined) ??
            findListingIdUpward(card, normTitle);
        }
      }

      if (!listingId && matchedHint) {
        listingId = matchedHint.listingId;
      }

      if (!listingId && card && req.allowMenuClick) {
        listingId = await resolveViaMoreMenu(card, normTitle);
      }

      if (listingId && !matchedHint) {
        matchedHint = hints.find((h) => h.listingId === listingId);
      }

      results.push({
        markerId: req.markerId,
        listingId,
        title: matchedHint?.title,
        priceText: matchedHint?.priceText,
        description: matchedHint?.description,
        condition: matchedHint?.condition,
      });
    }

    document.dispatchEvent(
      new CustomEvent('fb-autoreply-picker-resolve-response', {
        detail: { requestId: detail.requestId, results },
      })
    );
  };

  const onUnmount = () => {
    document.removeEventListener('fb-autoreply-picker-resolve-request', onResolveRequest);
    document.removeEventListener('fb-autoreply-picker-unmount', onUnmount);
    delete win[CLEANUP_KEY];
  };

  document.addEventListener('fb-autoreply-picker-resolve-request', onResolveRequest);
  document.addEventListener('fb-autoreply-picker-unmount', onUnmount);
  win[CLEANUP_KEY] = onUnmount;
}

/**
 * Executa no ISOLATED WORLD da aba /marketplace/you/selling (tem acesso a chrome.runtime e chrome.storage).
 * Injeta checkboxes diretamente sobre cada card de anúncio na página do Facebook + barra flutuante
 * para selecionar e importar exatamente os anúncios desejados.
 * IMPORTANTE: função 100% autocontida (exigência de chrome.scripting.executeScript).
 */
export function mountListingPickerOverlayInPage(args: PickerMountArgs): void {
  const win = window as unknown as Record<string, unknown>;
  const CLEANUP_KEY = '__fbAutoReplyPickerOverlayCleanup__';
  if (typeof win[CLEANUP_KEY] === 'function') {
    try {
      (win[CLEANUP_KEY] as () => void)();
    } catch {
      // ignora
    }
  }

  const STORAGE_KEY = 'fb_marketplace_autoreply_state_v1';
  const BAR_ATTR = 'data-fb-autoreply-picker-bar';
  const BTN_ATTR = 'data-fb-autoreply-pick-btn';
  const CARD_ATTR = 'data-fb-autoreply-card-id';

  const existingIds = new Set<string>(args.existingListingIds);
  const existingTitles = new Set<string>(args.existingNormalizedTitles);
  let aiReady = Boolean(args.aiReady);
  let autoStudyWithAI = Boolean(args.aiReady && args.defaultAutoStudy);
  let isImporting = false;
  let cardCounter = 0;

  interface TrackedCard {
    markerId: string;
    cardEl: HTMLElement;
    btnEl: HTMLButtonElement;
    title: string;
    normTitle: string;
    priceText?: string;
    statusText?: string;
    isSold?: boolean;
    isPending?: boolean;
    isRejected?: boolean;
    listingId?: string;
    description?: string;
    condition?: string;
    selected: boolean;
  }

  const cardsByEl = new WeakMap<HTMLElement, TrackedCard>();
  const cardsByMarker = new Map<string, TrackedCard>();

  const cleanText = (raw: string): string =>
    raw
      .replace(/[\u2800\u200B-\u200F\u202A-\u202E\u2060\uFEFF\u00AD]/g, '')
      .replace(/\u00A0/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();

  const normalizeTitleKey = (raw: string): string =>
    cleanText(raw)
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase()
      .replace(/[^a-z0-9\s]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();

  const extractListingIdFromHref = (href?: string | null): string | undefined => {
    if (!href) return undefined;
    const m =
      href.match(/\/marketplace\/item\/(\d{8,})/i) ??
      href.match(/[?&]listing_id=(\d{8,})/i);
    return m?.[1];
  };

  const isInCatalog = (card: TrackedCard): boolean => {
    if (card.listingId && existingIds.has(card.listingId)) return true;
    if (card.normTitle.length >= 4 && existingTitles.has(card.normTitle)) return true;
    return false;
  };

  const parseCardInfo = (cardEl: HTMLElement) => {
    // Clona texto excluindo o próprio botão injetado pela extensão
    const rawLines = (cardEl.innerText || cardEl.textContent || '')
      .split('\n')
      .map((l) => cleanText(l))
      .filter((l) => l.length >= 2);

    const priceRegex = /^(?:R\$\s*[\d.,]+|Gratuito|Gr[aá]tis|Free)$/i;
    const ownBadgeRegex =
      /^(?:Selecionar|Selecionado|No cat[aá]logo|Atualizar|Rejeitado)$/i;
    const actionNoiseRegex =
      /^(?:Marcar como vendido|Mark as sold|Marcar como dispon[ií]vel|Mark as available|Marcar como pendente|Mark as pending|Promover agora|Turbinar an[uú]ncio|Boost listing|Compartilhar|Share|Mais|More|Editar|Edit|Excluir|Delete|Renovar|Renew|An[uú]ncio|Listing|Ver an[uú]ncio|View listing|Gerenciar|Manage|Veja as op[cç][oõ]es)$/i;
    const rejectedRegex =
      /rejeitamos esse classificado|violar nossas regras|we rejected this listing|violating our|violates our|n[aã]o aprovado|not approved|classificado removido|listing was removed/i;
    const statusLineRegex =
      /^(?:(Ativo|Active|Vendido|Vendida|Sold|Pendente|Pending|Reservado|Reservada|Rascunho|Draft|Em estoque|In stock|Esgotado|Out of stock|Em an[aá]lise|In review|Precisa de aten[cç][aã]o|Needs attention|Expirado|Expired)(?:\s*[·•|-]\s*.*)?)$/i;

    let priceText: string | undefined;
    const statusParts: string[] = [];
    const titleCandidates: string[] = [];
    let isRejected = false;
    let hasMarkAsAvailableBtn = false;

    for (const line of rawLines) {
      if (ownBadgeRegex.test(line)) continue;
      if (/^(?:Marcar como dispon[ií]vel|Mark as available)$/i.test(line)) {
        hasMarkAsAvailableBtn = true;
        continue;
      }
      if (rejectedRegex.test(line)) {
        isRejected = true;
        statusParts.push(line);
        continue;
      }
      if (actionNoiseRegex.test(line)) continue;
      if (!priceText && priceRegex.test(line)) {
        priceText = line;
        continue;
      }
      if (!priceText) {
        const inlinePrice = line.match(/(R\$\s*[\d.,]+)/i);
        if (inlinePrice && line.length <= 32) {
          priceText = inlinePrice[1];
          continue;
        }
      }
      const stMatch = line.match(statusLineRegex);
      if (stMatch) {
        statusParts.push(stMatch[1]);
        continue;
      }
      if (
        /^(?:Publicado em|Anunciado em|Anunciado no Marketplace|Listed on|Listed in|Cliques|Clicks|Visualiza[cç][oõ]es|Views|\d+\s*(?:cliques|clicks|views))/i.test(
          line
        )
      ) {
        continue;
      }
      if (line.length >= 3 && line.length <= 160) {
        titleCandidates.push(line);
      }
    }

    const isSold =
      hasMarkAsAvailableBtn ||
      statusParts.some((s) => /^(?:vendid[oa]|sold|esgotado|out of stock)$/i.test(s));
    const isPending = statusParts.some((s) => /^(?:pendente|pending|reservad[oa])$/i.test(s));

    const directLink = cardEl.querySelector<HTMLAnchorElement>(
      'a[href*="/marketplace/item/"], a[href*="listing_id="]'
    );
    const directId = extractListingIdFromHref(directLink?.getAttribute('href'));

    const title = titleCandidates[0] ?? 'Anúncio Marketplace';
    return {
      title,
      normTitle: normalizeTitleKey(title),
      priceText,
      statusText: statusParts.join(' '),
      isSold: isSold || undefined,
      isPending: isPending || undefined,
      isRejected: isRejected || undefined,
      directId,
    };
  };

  const countLargeImages = (el: HTMLElement): number => {
    const imgs = el.querySelectorAll<HTMLImageElement>('img');
    let count = 0;
    for (let i = 0; i < imgs.length; i++) {
      const r = imgs[i].getBoundingClientRect();
      if (r.width >= 52 && r.height >= 52) count++;
    }
    return count;
  };

  const findCardContainerForImage = (img: HTMLImageElement, mainRoot: HTMLElement): HTMLElement | null => {
    if (img.closest('[role="banner"], [role="navigation"], [' + BAR_ATTR + '="1"]')) return null;
    let cur: HTMLElement | null = img.parentElement;
    let best: HTMLElement | null = null;
    let steps = 0;

    while (cur && cur !== mainRoot && cur !== document.body && steps < 12) {
      const rect = cur.getBoundingClientRect();
      if (rect.height > 540 || rect.width > 1100) break;
      const largeImgs = countLargeImages(cur);
      if (largeImgs > 1) break;

      if (largeImgs === 1 && rect.width >= 150 && rect.height >= 72) {
        const text = cleanText(cur.innerText || cur.textContent || '');
        const hasPrice = /(?:R\$\s*[\d.,]+|\b(?:Gratuito|Gr[aá]tis|Free)\b)/i.test(text);
        if (hasPrice) {
          best = cur;
        }
      }
      cur = cur.parentElement;
      steps++;
    }
    return best;
  };

  const detectFacebookDarkMode = (): boolean => {
    const htmlClasses = document.documentElement?.classList;
    if (htmlClasses?.contains('__fb-dark-mode')) return true;
    if (htmlClasses?.contains('__fb-light-mode')) return false;
    const candidates: Array<Element | null> = [
      document.querySelector('div[role="main"]'),
      document.body,
      document.documentElement,
    ];
    for (const el of candidates) {
      if (!(el instanceof HTMLElement)) continue;
      const bg = window.getComputedStyle(el).backgroundColor;
      const m = bg.match(/rgba?\((\d+),\s*(\d+),\s*(\d+)(?:,\s*([\d.]+))?\)/);
      if (!m) continue;
      const alpha = m[4] !== undefined ? Number(m[4]) : 1;
      if (alpha < 0.2) continue;
      const lum = (0.299 * Number(m[1]) + 0.587 * Number(m[2]) + 0.114 * Number(m[3])) / 255;
      return lum < 0.5;
    }
    return window.matchMedia?.('(prefers-color-scheme: dark)').matches ?? false;
  };

  const isFbDark = detectFacebookDarkMode();
  const PICKER_FONT = args.fontFamily;
  const PICKER_TOKENS = isFbDark ? args.tokens.dark : args.tokens.light;

  const renderCardVisualState = (tracked: TrackedCard) => {
    const alreadySaved = isInCatalog(tracked);
    const btn = tracked.btnEl;
    if (tracked.selected) {
      btn.textContent = alreadySaved ? '✓ Atualizar' : '✓ Selecionado';
      Object.assign(btn.style, {
        background: PICKER_TOKENS.blue,
        color: '#ffffff',
        borderColor: PICKER_TOKENS.blue,
        boxShadow: '0 4px 12px rgba(8, 102, 255, 0.38)',
      });
      tracked.cardEl.style.outline = `2px solid ${PICKER_TOKENS.blue}`;
      tracked.cardEl.style.outlineOffset = '-2px';
      tracked.cardEl.style.borderRadius = '12px';
    } else {
      btn.textContent = tracked.isRejected
        ? 'Rejeitado'
        : alreadySaved
          ? 'No catálogo'
          : '+ Selecionar';
      Object.assign(btn.style, {
        background: tracked.isRejected
          ? isFbDark
            ? PICKER_TOKENS.redBadge
            : PICKER_TOKENS.redSoft
          : alreadySaved
            ? isFbDark
              ? PICKER_TOKENS.surfaceAlpha
              : PICKER_TOKENS.active
            : PICKER_TOKENS.surfaceAlpha,
        color: tracked.isRejected
          ? isFbDark
            ? '#ffffff'
            : PICKER_TOKENS.redText
          : alreadySaved
            ? PICKER_TOKENS.blueText
            : PICKER_TOKENS.textPrimary,
        borderColor: tracked.isRejected
          ? PICKER_TOKENS.redBorder
          : alreadySaved
            ? PICKER_TOKENS.blueBorder
            : PICKER_TOKENS.divider,
        boxShadow: PICKER_TOKENS.shadowFloating,
      });
      tracked.cardEl.style.outline = '';
      tracked.cardEl.style.outlineOffset = '';
    }
  };

  // Barra flutuante inferior isolada em Shadow DOM (evita conflitos de CSS com o Facebook)
  const barHost = document.createElement('div');
  barHost.setAttribute(BAR_ATTR, '1');
  Object.assign(barHost.style, {
    position: 'fixed',
    bottom: '18px',
    left: '50%',
    transform: 'translateX(-50%)',
    zIndex: '2147483647',
    maxWidth: 'calc(100vw - 24px)',
  });
  const shadowRoot = barHost.attachShadow({ mode: 'open' });
  const shadowStyle = document.createElement('style');
  shadowStyle.textContent = `
    :host { all: initial; font-family: ${PICKER_FONT}; }
    * { box-sizing: border-box; }
    button:focus-visible, input:focus-visible { outline: 2px solid ${PICKER_TOKENS.focusRing}; outline-offset: 2px; }
    @media (prefers-reduced-motion: reduce) {
      * { transition-duration: 90ms !important; animation: none !important; }
    }
  `;
  shadowRoot.appendChild(shadowStyle);

  const bar = document.createElement('div');
  bar.setAttribute('role', 'region');
  bar.setAttribute('aria-label', 'Barra de seleção de anúncios Marketplace AutoReply AI');
  Object.assign(bar.style, {
    display: 'flex',
    flexWrap: 'wrap',
    alignItems: 'center',
    justifyContent: 'center',
    gap: '10px',
    padding: '10px 14px',
    borderRadius: '12px',
    background: PICKER_TOKENS.popover,
    color: PICKER_TOKENS.textPrimary,
    border: `1px solid ${PICKER_TOKENS.dividerSubtle}`,
    boxShadow: PICKER_TOKENS.shadowPopover,
    fontFamily: PICKER_FONT,
    fontSize: '13px',
  });

  const dot = document.createElement('span');
  Object.assign(dot.style, {
    width: '8px',
    height: '8px',
    borderRadius: '999px',
    background: PICKER_TOKENS.blue,
    flexShrink: '0',
  });

  const statusTextEl = document.createElement('span');
  statusTextEl.style.fontWeight = '600';
  statusTextEl.style.whiteSpace = 'nowrap';

  const makeBtn = (label: string, variant: 'primary' | 'secondary' | 'warning' | 'ghost') => {
    const b = document.createElement('button');
    b.type = 'button';
    b.textContent = label;
    Object.assign(b.style, {
      height: '32px',
      padding: '0 12px',
      borderRadius: '8px',
      fontSize: '12px',
      fontWeight: '600',
      fontFamily: PICKER_FONT,
      cursor: 'pointer',
      transition:
        'background-color 200ms cubic-bezier(0.08, 0.52, 0.52, 1), opacity 200ms cubic-bezier(0.08, 0.52, 0.52, 1)',
      whiteSpace: 'nowrap',
      border: 'none',
      background:
        variant === 'primary'
          ? PICKER_TOKENS.blue
          : variant === 'warning'
            ? PICKER_TOKENS.amberSoft
            : variant === 'secondary'
              ? PICKER_TOKENS.secondary
              : 'transparent',
      color:
        variant === 'primary'
          ? '#ffffff'
          : variant === 'warning'
            ? PICKER_TOKENS.amberText
            : variant === 'secondary'
              ? PICKER_TOKENS.textPrimary
              : PICKER_TOKENS.textSecondary,
    });
    return b;
  };

  const aiLabel = document.createElement('label');
  Object.assign(aiLabel.style, {
    display: 'inline-flex',
    alignItems: 'center',
    gap: '6px',
    fontSize: '12px',
    fontWeight: '500',
    color: aiReady ? PICKER_TOKENS.textPrimary : PICKER_TOKENS.textDisabled,
    cursor: aiReady ? 'pointer' : 'not-allowed',
    userSelect: 'none',
  });
  const aiCheckbox = document.createElement('input');
  aiCheckbox.type = 'checkbox';
  aiCheckbox.checked = autoStudyWithAI;
  aiCheckbox.disabled = !aiReady;
  aiCheckbox.style.accentColor = PICKER_TOKENS.blue;
  aiCheckbox.addEventListener('change', () => {
    autoStudyWithAI = aiCheckbox.checked;
  });
  aiLabel.append(aiCheckbox, document.createTextNode('Organizar com IA'));

  const selectAllBtn = makeBtn('Selecionar novos', 'secondary');
  const clearBtn = makeBtn('Limpar', 'ghost');
  const importBtn = makeBtn('Importar (0)', 'primary');
  const cancelBtn = makeBtn('Cancelar', 'warning');
  cancelBtn.style.display = 'none';
  const closeBtn = makeBtn('Fechar', 'ghost');

  bar.append(dot, statusTextEl, aiLabel, selectAllBtn, clearBtn, importBtn, cancelBtn, closeBtn);
  shadowRoot.appendChild(bar);
  document.body.appendChild(barHost);

  const getSelectedCards = (): TrackedCard[] =>
    Array.from(cardsByMarker.values()).filter((c) => c.selected && document.contains(c.cardEl));

  const updateBarState = (overrideMessage?: string) => {
    const selected = getSelectedCards();
    const totalVisible = Array.from(cardsByMarker.values()).filter((c) =>
      document.contains(c.cardEl)
    ).length;

    if (overrideMessage) {
      statusTextEl.textContent = overrideMessage;
    } else {
      statusTextEl.textContent =
        selected.length > 0
          ? `${selected.length} selecionado${selected.length === 1 ? '' : 's'} · ${totalVisible} na tela`
          : `Clique nos anúncios que deseja importar (${totalVisible} na tela)`;
    }

    importBtn.textContent = `Importar (${selected.length})`;
    importBtn.disabled = isImporting || selected.length === 0;
    importBtn.style.opacity = importBtn.disabled ? '0.45' : '1';
    importBtn.style.cursor = importBtn.disabled ? 'not-allowed' : 'pointer';

    selectAllBtn.style.display = isImporting ? 'none' : '';
    clearBtn.style.display = isImporting || selected.length === 0 ? 'none' : '';
    aiLabel.style.display = isImporting ? 'none' : 'inline-flex';
    cancelBtn.style.display = isImporting ? '' : 'none';
  };

  const resolveCardsViaMainBridge = (
    cards: Array<{ markerId: string; title: string; allowMenuClick?: boolean }>
  ): Promise<
    Array<{
      markerId: string;
      listingId?: string;
      title?: string;
      priceText?: string;
      description?: string;
      condition?: string;
    }>
  > =>
    new Promise((resolve) => {
      const requestId = `req_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
      const timer = window.setTimeout(() => {
        document.removeEventListener('fb-autoreply-picker-resolve-response', onResp);
        resolve([]);
      }, 15_000);

      const onResp = (ev: Event) => {
        const customEv = ev as CustomEvent<{
          requestId: string;
          results: Array<{
            markerId: string;
            listingId?: string;
            title?: string;
            priceText?: string;
            description?: string;
            condition?: string;
          }>;
        }>;
        if (customEv.detail?.requestId !== requestId) return;
        window.clearTimeout(timer);
        document.removeEventListener('fb-autoreply-picker-resolve-response', onResp);
        resolve(customEv.detail.results ?? []);
      };

      document.addEventListener('fb-autoreply-picker-resolve-response', onResp);
      document.dispatchEvent(
        new CustomEvent('fb-autoreply-picker-resolve-request', {
          detail: { requestId, cards },
        })
      );
    });

  const scanAndAttachCheckboxes = () => {
    const mainRoot = document.querySelector<HTMLElement>('div[role="main"]') ?? document.body;
    const imgs = Array.from(mainRoot.querySelectorAll<HTMLImageElement>('img')).filter((img) => {
      const r = img.getBoundingClientRect();
      return r.width >= 52 && r.height >= 52;
    });

    const newlyAttached: Array<{ markerId: string; title: string }> = [];

    for (const img of imgs) {
      const cardEl = findCardContainerForImage(img, mainRoot);
      if (!cardEl) continue;

      const existing = cardsByEl.get(cardEl);
      if (existing) {
        if (!cardEl.contains(existing.btnEl)) {
          cardEl.appendChild(existing.btnEl);
        }
        renderCardVisualState(existing);
        continue;
      }

      const info = parseCardInfo(cardEl);
      const markerId = `c_${++cardCounter}`;
      cardEl.setAttribute(CARD_ATTR, markerId);

      const computedPos = window.getComputedStyle(cardEl).position;
      if (computedPos === 'static') {
        cardEl.style.position = 'relative';
      }

      const btn = document.createElement('button');
      btn.type = 'button';
      btn.setAttribute(BTN_ATTR, '1');
      btn.setAttribute('aria-label', `Selecionar anúncio ${info.title} para importar`);
      Object.assign(btn.style, {
        position: 'absolute',
        top: '10px',
        right: '10px',
        zIndex: '25',
        padding: '6px 11px',
        borderRadius: '999px',
        border: '1px solid transparent',
        fontFamily: PICKER_FONT,
        fontSize: '12px',
        fontWeight: '600',
        lineHeight: '1.1',
        cursor: 'pointer',
        transition: 'all 120ms ease',
      });

      const tracked: TrackedCard = {
        markerId,
        cardEl,
        btnEl: btn,
        title: info.title,
        normTitle: info.normTitle,
        priceText: info.priceText,
        statusText: info.statusText,
        isSold: info.isSold,
        isPending: info.isPending,
        isRejected: info.isRejected,
        listingId: info.directId,
        selected: false,
      };

      const stopBubble = (ev: Event) => {
        ev.preventDefault();
        ev.stopPropagation();
      };
      btn.addEventListener('pointerdown', stopBubble, true);
      btn.addEventListener('mousedown', stopBubble, true);
      btn.addEventListener(
        'click',
        (ev) => {
          ev.preventDefault();
          ev.stopPropagation();
          if (isImporting) return;
          tracked.selected = !tracked.selected;
          renderCardVisualState(tracked);
          updateBarState();
        },
        true
      );

      cardEl.appendChild(btn);
      cardsByEl.set(cardEl, tracked);
      cardsByMarker.set(markerId, tracked);
      renderCardVisualState(tracked);
      if (!tracked.listingId) {
        newlyAttached.push({ markerId, title: tracked.title });
      }
    }

    // Remove referências de cards desmontados pelo React
    for (const [markerId, tracked] of cardsByMarker.entries()) {
      if (!document.contains(tracked.cardEl)) {
        cardsByMarker.delete(markerId);
      }
    }

    if (!isImporting) {
      updateBarState();
    }

    // Resolve IDs silenciosamente em background (sem clicar em menus) para mostrar badge "No catálogo"
    if (newlyAttached.length > 0) {
      void resolveCardsViaMainBridge(
        newlyAttached.map((c) => ({ ...c, allowMenuClick: false }))
      ).then((resolved) => {
        for (const r of resolved) {
          const tracked = cardsByMarker.get(r.markerId);
          if (!tracked) continue;
          if (r.listingId) tracked.listingId = r.listingId;
          if (r.title && r.title.length > tracked.title.length) {
            tracked.title = r.title;
            tracked.normTitle = normalizeTitleKey(r.title);
          }
          if (r.priceText && !tracked.priceText) tracked.priceText = r.priceText;
          if (r.description) tracked.description = r.description;
          if (r.condition) tracked.condition = r.condition;
          renderCardVisualState(tracked);
        }
      });
    }
  };

  selectAllBtn.addEventListener('click', () => {
    if (isImporting) return;
    const activeVisible = Array.from(cardsByMarker.values()).filter(
      (c) => document.contains(c.cardEl) && !c.isRejected && !c.isSold
    );
    const notYetInCatalog = activeVisible.filter((c) => !isInCatalog(c));
    const targets = notYetInCatalog.length > 0 ? notYetInCatalog : activeVisible;
    for (const c of targets) {
      c.selected = true;
      renderCardVisualState(c);
    }
    updateBarState();
  });

  clearBtn.addEventListener('click', () => {
    if (isImporting) return;
    for (const c of cardsByMarker.values()) {
      if (c.selected) {
        c.selected = false;
        renderCardVisualState(c);
      }
    }
    updateBarState();
  });

  cancelBtn.addEventListener('click', () => {
    chrome.runtime.sendMessage({ type: 'STOP_LISTINGS_SYNC' }).catch(() => undefined);
    updateBarState('Cancelando importação...');
  });

  importBtn.addEventListener('click', async () => {
    if (isImporting) return;
    const selected = getSelectedCards();
    if (selected.length === 0) return;

    isImporting = true;
    updateBarState(`Identificando ${selected.length} anúncio(s) selecionado(s)...`);

    // Resolve todos os IDs dos selecionados (agora permitindo abrir brevemente o menu "..." se precisar)
    const needResolve = selected.filter((c) => !c.listingId);
    if (needResolve.length > 0) {
      const resolved = await resolveCardsViaMainBridge(
        needResolve.map((c) => ({
          markerId: c.markerId,
          title: c.title,
          allowMenuClick: true,
        }))
      );
      for (const r of resolved) {
        const tracked = cardsByMarker.get(r.markerId);
        if (!tracked) continue;
        if (r.listingId) tracked.listingId = r.listingId;
        if (r.title && r.title.length > tracked.title.length) {
          tracked.title = r.title;
          tracked.normTitle = normalizeTitleKey(r.title);
        }
        if (r.priceText && !tracked.priceText) tracked.priceText = r.priceText;
        if (r.description) tracked.description = r.description;
        if (r.condition) tracked.condition = r.condition;
      }
    }

    const payloadItems: PickerSelectedCardPayload[] = selected.map((c, idx) => {
      const id = c.listingId || `manual_${Date.now()}_${idx}`;
      return {
        listingId: id,
        listingUrl: /^\d{8,}$/.test(id)
          ? `https://www.facebook.com/marketplace/item/${id}/`
          : '',
        title: c.title,
        priceText: c.priceText,
        statusText: c.statusText,
        isSold: c.isSold,
        isPending: c.isPending,
        description: c.description,
        condition: c.condition,
      };
    });

    try {
      const resp = (await chrome.runtime.sendMessage({
        type: 'IMPORT_SELECTED_LISTINGS',
        payload: {
          items: payloadItems,
          autoStudyWithAI: aiReady && autoStudyWithAI,
        },
      })) as { ok: boolean; error?: string } | undefined;

      if (!resp?.ok) {
        isImporting = false;
        updateBarState(`Erro: ${resp?.error || 'Não foi possível iniciar a importação.'}`);
      }
    } catch (err) {
      isImporting = false;
      updateBarState(
        `Erro: ${err instanceof Error ? err.message : 'Falha na comunicação com a extensão.'}`
      );
    }
  });

  // Acompanha progresso em tempo real pelo chrome.storage.onChanged
  const onStorageChanged = (
    changes: Record<string, chrome.storage.StorageChange>,
    areaName: string
  ) => {
    if (areaName !== 'local' || !changes[STORAGE_KEY]?.newValue) return;
    const nextState = changes[STORAGE_KEY].newValue as {
      products?: Array<{ title: string; listingUrlOrId?: string }>;
      listingSync?: {
        running: boolean;
        phase: string;
        processedCount: number;
        totalToProcess: number;
        createdCount: number;
        updatedCount: number;
        unchangedCount: number;
        studiedCount: number;
        studyTotal: number;
        currentListingTitle?: string;
        lastError?: string | null;
      };
    };

    if (Array.isArray(nextState.products)) {
      existingIds.clear();
      existingTitles.clear();
      for (const p of nextState.products) {
        const lid = extractListingIdFromHref(p.listingUrlOrId);
        if (lid) existingIds.add(lid);
        const nt = normalizeTitleKey(p.title ?? '');
        if (nt.length >= 4) existingTitles.add(nt);
      }
      for (const c of cardsByMarker.values()) {
        renderCardVisualState(c);
      }
    }

    const sync = nextState.listingSync;
    if (!sync) return;

    if (sync.running) {
      isImporting = true;
      if (sync.phase === 'fetching_details') {
        updateBarState(
          `Lendo descrição ${Math.min(sync.processedCount + 1, Math.max(sync.totalToProcess, 1))}/${sync.totalToProcess}${
            sync.currentListingTitle ? `: ${sync.currentListingTitle.slice(0, 28)}` : ''
          }`
        );
      } else if (sync.phase === 'studying_ai') {
        updateBarState(
          `Organizando com IA ${Math.min(sync.studiedCount + 1, Math.max(sync.studyTotal, 1))}/${sync.studyTotal}${
            sync.currentListingTitle ? `: ${sync.currentListingTitle.slice(0, 28)}` : ''
          }`
        );
      } else {
        updateBarState('Importando anúncios selecionados...');
      }
    } else if (isImporting) {
      isImporting = false;
      for (const c of cardsByMarker.values()) {
        if (c.selected) {
          c.selected = false;
          renderCardVisualState(c);
        }
      }
      if (sync.phase === 'completed') {
        const parts: string[] = [];
        if (sync.createdCount > 0) parts.push(`${sync.createdCount} criado(s)`);
        if (sync.updatedCount > 0) parts.push(`${sync.updatedCount} atualizado(s)`);
        if (sync.unchangedCount > 0) parts.push(`${sync.unchangedCount} sem alterações`);
        if (sync.studiedCount > 0) parts.push(`${sync.studiedCount} com IA`);
        updateBarState(`✓ Concluído: ${parts.join(' · ') || 'catálogo atualizado'}`);
      } else if (sync.phase === 'cancelled') {
        updateBarState('Importação cancelada.');
      } else if (sync.phase === 'error') {
        updateBarState(`Erro: ${sync.lastError || 'Falha na importação.'}`);
      } else {
        updateBarState();
      }
    }
  };

  chrome.storage.onChanged.addListener(onStorageChanged);

  let scanTimer: number | null = null;
  const scheduleScan = () => {
    if (scanTimer !== null) return;
    scanTimer = window.setTimeout(() => {
      scanTimer = null;
      scanAndAttachCheckboxes();
    }, 250);
  };

  const observer = new MutationObserver(scheduleScan);
  observer.observe(document.body, { childList: true, subtree: true });
  const periodicTimer = window.setInterval(scanAndAttachCheckboxes, 1400);

  const cleanup = () => {
    observer.disconnect();
    window.clearInterval(periodicTimer);
    if (scanTimer !== null) window.clearTimeout(scanTimer);
    try {
      chrome.storage.onChanged.removeListener(onStorageChanged);
    } catch {
      // ignora
    }
    barHost.remove();
    for (const c of cardsByMarker.values()) {
      c.btnEl.remove();
      c.cardEl.style.outline = '';
      c.cardEl.style.outlineOffset = '';
      c.cardEl.removeAttribute(CARD_ATTR);
    }
    cardsByMarker.clear();
    document.dispatchEvent(new CustomEvent('fb-autoreply-picker-unmount'));
    delete win[CLEANUP_KEY];
  };

  closeBtn.addEventListener('click', cleanup);
  win[CLEANUP_KEY] = cleanup;

  scanAndAttachCheckboxes();
}
