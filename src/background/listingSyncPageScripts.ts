export interface DomListingDetailResult {
  cancelled: boolean;
  isLoginPage: boolean;
  title?: string;
  priceText?: string;
  description?: string;
  condition?: string;
  attributes?: Array<{ label: string; value: string }>;
  statusText?: string;
  isSold?: boolean;
  isPending?: boolean;
  isDraft?: boolean;
}

/**
 * Executa no MAIN WORLD da página individual /marketplace/item/<id>/ em aba auxiliar
 * quando o fetch HTTP SSR não trouxe a descrição completa do anúncio selecionado.
 * IMPORTANTE: função 100% autocontida (exigência de chrome.scripting.executeScript).
 */
export async function extractListingDetailFromDomInPage(args: {
  listingId: string;
}): Promise<DomListingDetailResult> {
  const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

  const lowerUrl = location.href.toLowerCase();
  if (lowerUrl.includes('/login') || lowerUrl.includes('/checkpoint')) {
    return { cancelled: false, isLoginPage: true };
  }

  const cleanText = (raw: string): string =>
    raw
      .replace(/[\u2800\u200B-\u200F\u202A-\u202E\u2060\uFEFF\u00AD]/g, '')
      .replace(/\u00A0/g, ' ')
      .replace(/\r\n?/g, '\n')
      .split('\n')
      .map((l) => l.replace(/[ \t]+/g, ' ').trim())
      .join('\n')
      .replace(/\n{3,}/g, '\n\n')
      .trim();

  // Aguarda a SPA do Facebook hidratar título/preço/detalhes dentro de div[role="main"]
  const waitStart = Date.now();
  while (Date.now() - waitStart < 5500) {
    const checkUrl = location.href.toLowerCase();
    if (checkUrl.includes('/login') || checkUrl.includes('/checkpoint')) {
      return { cancelled: false, isLoginPage: true };
    }
    const rootNow = document.querySelector<HTMLElement>('div[role="main"]') ?? document.body;
    const hasHeading = Boolean(
      rootNow.querySelector('h1, [role="heading"][aria-level="1"]')
    );
    const rootSample = (rootNow.innerText || rootNow.textContent || '').trim();
    const hasListingContent =
      rootSample.length > 80 &&
      (/(?:R\$\s*[\d.,]+|Gratuito|Gr[aá]tis|Free|Detalhes|Details|Descri[cç][aã]o|Description)/i.test(
        rootSample
      ) ||
        hasHeading);
    if (hasHeading && hasListingContent) {
      break;
    }
    await wait(260);
  }

  // Tenta expandir "Ver mais" / "See more" na descrição do anúncio
  const mainRoot = document.querySelector<HTMLElement>('div[role="main"]') ?? document.body;
  const expandButtons = Array.from(
    mainRoot.querySelectorAll<HTMLElement>('[role="button"], button, span[role="button"]')
  ).filter((btn) => {
    const label = cleanText(btn.textContent ?? '').toLowerCase();
    return label === 'ver mais' || label === 'see more' || label === 'ler mais';
  });

  if (expandButtons.length > 0) {
    for (const btn of expandButtons.slice(0, 2)) {
      try {
        btn.click();
      } catch {
        // ignora
      }
    }
    await wait(380);
  }

  // 1. Tenta extrair primeiro dos scripts JSON já hidratados no DOM atual
  let relayTitle: string | undefined;
  let relayDescription: string | undefined;
  let relayPrice: string | undefined;
  let relayCondition: string | undefined;
  let relayIsSold: boolean | undefined;
  let relayIsPending: boolean | undefined;
  const relayAttributes: Array<{ label: string; value: string }> = [];
  let fallbackRelayTitle: string | undefined;
  let fallbackRelayDescription: string | undefined;

  const scripts = Array.from(
    document.querySelectorAll<HTMLScriptElement>('script[type="application/json"]')
  );
  for (const script of scripts) {
    const txt = script.textContent?.trim();
    if (!txt || !txt.startsWith('{')) continue;
    if (!txt.includes(args.listingId) && !txt.includes('redacted_description')) continue;
    try {
      const parsed = JSON.parse(txt) as unknown;
      const visited = new Set<object>();
      const stack: unknown[] = [parsed];
      while (stack.length > 0) {
        const cur = stack.pop();
        if (!cur || typeof cur !== 'object' || visited.has(cur)) continue;
        visited.add(cur);
        if (Array.isArray(cur)) {
          for (const c of cur) stack.push(c);
          continue;
        }
        const rec = cur as Record<string, unknown>;
        const recId = String(rec.id ?? rec.listing_id ?? '');
        const matchesId = recId === args.listingId;
        const rd = rec.redacted_description as Record<string, unknown> | undefined;

        if (
          !matchesId &&
          typeof rec.marketplace_listing_title === 'string' &&
          rd &&
          typeof rd.text === 'string'
        ) {
          if (!fallbackRelayTitle) fallbackRelayTitle = cleanText(rec.marketplace_listing_title);
          if (rd.text.trim().length > (fallbackRelayDescription?.length ?? 0)) {
            fallbackRelayDescription = cleanText(rd.text);
          }
        }

        if (matchesId) {
          if (typeof rec.marketplace_listing_title === 'string' && !relayTitle) {
            relayTitle = cleanText(rec.marketplace_listing_title);
          }
          if (rd && typeof rd.text === 'string' && rd.text.trim().length > (relayDescription?.length ?? 0)) {
            relayDescription = cleanText(rd.text);
          }
          const lp = rec.listing_price as Record<string, unknown> | undefined;
          if (lp && typeof lp.formatted_amount === 'string' && !relayPrice) {
            relayPrice = cleanText(lp.formatted_amount);
          }
          if (typeof rec.condition === 'string' && !relayCondition) {
            relayCondition = cleanText(rec.condition);
          }
          if (typeof rec.is_sold === 'boolean') relayIsSold = rec.is_sold;
          if (typeof rec.is_pending === 'boolean') relayIsPending = rec.is_pending;
          if (Array.isArray(rec.attribute_data) && relayAttributes.length === 0) {
            for (const a of rec.attribute_data) {
              if (!a || typeof a !== 'object') continue;
              const attr = a as Record<string, unknown>;
              if (typeof attr.attribute_name === 'string' && typeof attr.value === 'string') {
                relayAttributes.push({
                  label: cleanText(attr.attribute_name),
                  value: cleanText(attr.value),
                });
              }
            }
          }
        }
        for (const v of Object.values(rec)) {
          if (v && typeof v === 'object') stack.push(v);
        }
      }
    } catch {
      // ignora
    }
  }
  relayTitle = relayTitle || fallbackRelayTitle;
  relayDescription = relayDescription || fallbackRelayDescription;

  // 2. Complementa / faz fallback com o texto renderizado visível no DOM
  const heading = mainRoot.querySelector<HTMLElement>('h1, [role="heading"][aria-level="1"]');
  const domTitle = heading ? cleanText(heading.textContent ?? '') : undefined;

  const fullLines = cleanText(mainRoot.innerText || mainRoot.textContent || '')
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean);

  let domPrice: string | undefined;
  let domCondition: string | undefined;
  const domDescLines: string[] = [];
  let inDetailsSection = false;

  const stopMarkers = [
    /^informa[cç][oõ]es\s+sobre\s+o\s+vendedor$/i,
    /^seller\s+information$/i,
    /^localiza[cç][aã]o\s+aproximada$/i,
    /^approximate\s+location$/i,
    /^an[uú]ncios\s+semelhantes$/i,
    /^similar\s+listings$/i,
    /^enviar\s+mensagem\s+ao\s+vendedor/i,
    /^send\s+seller\s+a\s+message/i,
  ];
  const skipLines = [
    /^(?:detalhes|details|descri[cç][aã]o|description|compartilhar|share|salvar|save|ver menos|see less|ver mais|see more|mensagens|enviar|editar an[uú]ncio|edit listing|marcar como vendido|mark as sold|turbinar an[uú]ncio|boost listing)$/i,
  ];

  for (const line of fullLines) {
    if (!domPrice && /^(?:R\$\s*[\d.,]+|Gratuito|Gr[aá]tis|Free)$/i.test(line)) {
      domPrice = line;
      continue;
    }
    if (/^(?:detalhes|details|descri[cç][aã]o|description)$/i.test(line)) {
      inDetailsSection = true;
      continue;
    }
    if (inDetailsSection && stopMarkers.some((re) => re.test(line))) {
      break;
    }
    if (inDetailsSection) {
      if (skipLines.some((re) => re.test(line))) continue;
      if (domTitle && line === domTitle) continue;
      if (domPrice && line === domPrice) continue;
      const condMatch = line.match(/^(?:Condi[cç][aã]o|Condition|Estado)\s*:?\s*(.+)$/i);
      if (condMatch && !domCondition) {
        domCondition = condMatch[1].trim();
        continue;
      }
      domDescLines.push(line);
    }
  }

  return {
    cancelled: false,
    isLoginPage: false,
    title: relayTitle || domTitle,
    priceText: relayPrice || domPrice,
    description: relayDescription || domDescLines.join('\n').trim(),
    condition: relayCondition || domCondition,
    attributes: relayAttributes.length > 0 ? relayAttributes : undefined,
    isSold: relayIsSold,
    isPending: relayIsPending,
  };
}
