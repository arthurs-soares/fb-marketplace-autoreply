import { applyStudyResultToProduct, studyProductWithAI } from '../core/ai/productEnricher';
import { getActiveModelName, isProviderConfigured } from '../core/ai/provider';
import {
  buildCanonicalListingUrl,
  mergeListingIntoProducts,
  normalizeListingStatus,
  parseMarketplaceItemHtml,
  parseMarketplacePrice,
  type RawSellerListingDetail,
  type RawSellerListingSummary,
} from '../core/marketplaceListingParser';
import { extractListingId, normalizeText } from '../core/productMatcher';
import { appendLog, loadState, updateState } from '../shared/storage';
import type { ListingSyncStatus } from '../shared/types';
import {
  mountListingPickerMainBridgeInPage,
  mountListingPickerOverlayInPage,
  type PickerSelectedCardPayload,
} from './listingPickerScript';
import {
  type DomListingDetailResult,
  extractListingDetailFromDomInPage,
} from './listingSyncPageScripts';

const SELLING_PAGE_URL = 'https://www.facebook.com/marketplace/you/selling';

let activeRunId = 0;
let cancelRequested = false;

export function isListingSyncRunning(): boolean {
  return activeRunId !== 0;
}

function wait(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function randomDelay(minMs: number, maxMs: number): Promise<void> {
  const ms = Math.floor(minMs + Math.random() * (maxMs - minMs + 1));
  return wait(ms);
}

async function waitForTabLoad(tabId: number, timeoutMs = 15_000): Promise<void> {
  try {
    const tab = await chrome.tabs.get(tabId);
    if (tab.status === 'complete') return;
  } catch {
    throw new Error('A aba do Facebook Marketplace foi fechada.');
  }

  await new Promise<void>((resolve, reject) => {
    let settled = false;
    const timer = setTimeout(() => {
      cleanup();
      resolve();
    }, timeoutMs);

    const onUpdated = (id: number, info: { status?: string }) => {
      if (id === tabId && info.status === 'complete') {
        cleanup();
        resolve();
      }
    };

    const onRemoved = (id: number) => {
      if (id === tabId) {
        cleanup();
        reject(new Error('A aba do Facebook Marketplace foi fechada.'));
      }
    };

    const cleanup = () => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      chrome.tabs.onUpdated.removeListener(onUpdated);
      chrome.tabs.onRemoved.removeListener(onRemoved);
    };

    chrome.tabs.onUpdated.addListener(onUpdated);
    chrome.tabs.onRemoved.addListener(onRemoved);
  });
}

async function navigateTabAndWait(
  tabId: number,
  targetUrl: string,
  timeoutMs = 15_000
): Promise<void> {
  await new Promise<void>((resolve, reject) => {
    let settled = false;
    let sawNavigation = false;

    const cleanup = () => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      clearTimeout(checkTimer);
      chrome.tabs.onUpdated.removeListener(onUpdated);
      chrome.tabs.onRemoved.removeListener(onRemoved);
    };

    const timer = setTimeout(() => {
      cleanup();
      resolve();
    }, timeoutMs);

    const onUpdated = (id: number, info: { status?: string; url?: string }) => {
      if (id !== tabId) return;
      if (info.status === 'loading' || (info.url && info.url.includes(targetUrl.replace(/\/$/, '')))) {
        sawNavigation = true;
      }
      if (info.status === 'complete' && sawNavigation) {
        cleanup();
        resolve();
      }
    };

    const onRemoved = (id: number) => {
      if (id === tabId) {
        cleanup();
        reject(new Error('A aba auxiliar de leitura foi fechada.'));
      }
    };

    chrome.tabs.onUpdated.addListener(onUpdated);
    chrome.tabs.onRemoved.addListener(onRemoved);

    const checkTimer = setTimeout(async () => {
      if (settled) return;
      try {
        const tab = await chrome.tabs.get(tabId);
        const targetSlug = targetUrl.replace(/^https?:\/\/www\.facebook\.com/, '').replace(/\/$/, '');
        if (tab.status === 'complete' && tab.url?.includes(targetSlug)) {
          cleanup();
          resolve();
        }
      } catch {
        // tratado por onRemoved
      }
    }, 1800);

    chrome.tabs.update(tabId, { url: targetUrl }).catch((err) => {
      cleanup();
      reject(err instanceof Error ? err : new Error('Falha ao navegar na aba auxiliar.'));
    });
  });
}

async function findOrCreateSellingTab(): Promise<{ tabId: number; created: boolean }> {
  const existing = await chrome.tabs.query({
    url: ['https://www.facebook.com/marketplace/you/selling*'],
  });

  const target =
    existing.find((t) => t.id !== undefined && t.active) ??
    existing.find((t) => t.id !== undefined);

  if (target?.id !== undefined) {
    await chrome.tabs.update(target.id, { active: true, autoDiscardable: false }).catch(() => undefined);
    if (target.windowId !== undefined) {
      await chrome.windows.update(target.windowId, { focused: true }).catch(() => undefined);
    }
    return { tabId: target.id, created: false };
  }

  const created = await chrome.tabs.create({ url: SELLING_PAGE_URL, active: true });
  if (created.id === undefined) {
    throw new Error('Não foi possível abrir a página "Seus anúncios" do Facebook Marketplace.');
  }
  await chrome.tabs.update(created.id, { autoDiscardable: false }).catch(() => undefined);
  return { tabId: created.id, created: true };
}

/**
 * Abre/foca `facebook.com/marketplace/you/selling` e injeta os checkboxes interativos
 * e a barra flutuante de seleção direto nos anúncios do vendedor.
 */
export async function openFacebookListingPicker(): Promise<{ tabId: number }> {
  const state = await loadState();
  const { tabId, created } = await findOrCreateSellingTab();

  await waitForTabLoad(tabId, 15_000);
  await wait(created ? 2200 : 700);

  const existingListingIds = state.products
    .map((p) => extractListingId(p.listingUrlOrId))
    .filter((id): id is string => Boolean(id));
  const existingNormalizedTitles = state.products
    .map((p) => normalizeText(p.title))
    .filter((t) => t.length >= 4);

  // 1. Ponte no MAIN WORLD (lê React Fiber / Relay Store / menu "..." quando o usuário importa)
  await chrome.scripting.executeScript({
    target: { tabId },
    world: 'MAIN',
    func: mountListingPickerMainBridgeInPage,
  });

  // 2. Interface de seleção (checkboxes nos cards + barra inferior) no ISOLATED WORLD
  await chrome.scripting.executeScript({
    target: { tabId },
    func: mountListingPickerOverlayInPage,
    args: [
      {
        existingListingIds,
        existingNormalizedTitles,
        aiReady: isProviderConfigured(state.provider),
        defaultAutoStudy: state.listingSync.autoStudyWithAI,
      },
    ],
  });

  return { tabId };
}

async function updateSyncProgress(patch: Partial<ListingSyncStatus>): Promise<void> {
  await updateState((draft) => {
    draft.listingSync = {
      ...draft.listingSync,
      ...patch,
    };
  });
}

async function fetchListingDetailViaHttp(
  summary: RawSellerListingSummary
): Promise<RawSellerListingDetail | null> {
  if (!/^\d{8,}$/.test(summary.listingId) || !summary.listingUrl) return null;

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 12_000);
  try {
    const resp = await fetch(summary.listingUrl, {
      method: 'GET',
      credentials: 'include',
      signal: controller.signal,
      headers: {
        Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
      },
    });
    if (!resp.ok) return null;
    if (resp.url && /\/(?:login|checkpoint)(?:\/|\?|$)/i.test(resp.url)) {
      return null;
    }
    const html = await resp.text();
    if (!html || /<form[^>]+id=["']login_form["']/i.test(html.slice(0, 16_000))) {
      return null;
    }
    const parsed = parseMarketplaceItemHtml(html, summary.listingId);
    if (!parsed) return null;

    if (!parsed.hasRelayData && !parsed.description.trim()) {
      return null;
    }

    return {
      ...summary,
      ...parsed,
      title:
        parsed.title && parsed.title !== 'Anúncio Marketplace' ? parsed.title : summary.title,
      listedPrice: parsed.listedPrice ?? summary.listedPrice,
      priceText: parsed.priceText ?? summary.priceText,
      status: summary.status !== 'available' ? summary.status : parsed.status,
    };
  } catch {
    return null;
  } finally {
    clearTimeout(timeout);
  }
}

async function fetchListingDetailViaBackgroundTab(
  helperTabId: number,
  summary: RawSellerListingSummary,
  isAborted: () => boolean
): Promise<{ detail: RawSellerListingDetail | null; isLoginPage: boolean }> {
  if (isAborted() || !/^\d{8,}$/.test(summary.listingId) || !summary.listingUrl) {
    return { detail: null, isLoginPage: false };
  }

  await navigateTabAndWait(helperTabId, summary.listingUrl, 15_000);
  await wait(800);
  if (isAborted()) return { detail: null, isLoginPage: false };

  let results: chrome.scripting.InjectionResult<DomListingDetailResult>[] | undefined;
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      results = await chrome.scripting.executeScript({
        target: { tabId: helperTabId },
        world: 'MAIN',
        func: extractListingDetailFromDomInPage,
        args: [{ listingId: summary.listingId }],
      });
      break;
    } catch {
      if (attempt === 0 && !isAborted()) {
        await wait(900);
      }
    }
  }

  const dom = results?.[0]?.result as DomListingDetailResult | undefined;
  if (!dom) return { detail: null, isLoginPage: false };
  if (dom.isLoginPage) return { detail: null, isLoginPage: true };

  const statusInfo = normalizeListingStatus({
    isSold: dom.isSold,
    isPending: dom.isPending,
    isDraft: dom.isDraft,
    statusText: dom.statusText,
  });

  return {
    isLoginPage: false,
    detail: {
      ...summary,
      title: dom.title?.trim() || summary.title,
      priceText: dom.priceText || summary.priceText,
      listedPrice: parseMarketplacePrice(dom.priceText, false) ?? summary.listedPrice,
      status: summary.status !== 'available' ? summary.status : statusInfo.status,
      description: dom.description ?? '',
      condition: dom.condition,
      attributes: dom.attributes,
    },
  };
}

export async function stopSellerListingsSync(): Promise<void> {
  cancelRequested = true;
  await updateSyncProgress({ running: false, phase: 'cancelled' });
}

/**
 * Importa exatamente os anúncios selecionados pelo usuário na página do Facebook,
 * lê a descrição completa de cada um e (opcionalmente) organiza as fichas com IA.
 */
export async function importSelectedSellerListings(options: {
  items: PickerSelectedCardPayload[];
  autoStudyWithAI: boolean;
}): Promise<void> {
  if (activeRunId !== 0) {
    throw new Error('Já existe uma importação de anúncios em andamento.');
  }

  const selectedItems = options.items ?? [];
  if (selectedItems.length === 0) {
    throw new Error('Selecione pelo menos um anúncio para importar.');
  }

  const runId = Date.now();
  activeRunId = runId;
  cancelRequested = false;

  const autoStudyWithAI = Boolean(options.autoStudyWithAI);
  const isAborted = () => cancelRequested || activeRunId !== runId;

  let helperTabId: number | null = null;

  await updateState((draft) => {
    draft.listingSync = {
      running: true,
      phase: 'fetching_details',
      discoveredCount: selectedItems.length,
      processedCount: 0,
      totalToProcess: selectedItems.length,
      createdCount: 0,
      updatedCount: 0,
      unchangedCount: 0,
      skippedSoldCount: 0,
      skippedDraftCount: 0,
      studiedCount: 0,
      studyTotal: 0,
      failedCount: 0,
      currentListingTitle: selectedItems[0]?.title,
      includeSold: true,
      autoStudyWithAI,
      startedAt: runId,
      lastError: null,
    };
  });

  try {
    const pendingStudyIds: string[] = [];
    let createdCount = 0;
    let updatedCount = 0;
    let unchangedCount = 0;
    let failedCount = 0;

    for (let i = 0; i < selectedItems.length; i++) {
      if (isAborted()) throw new Error('__CANCELLED__');

      const raw = selectedItems[i];
      const isNumericId = /^\d{8,}$/.test(raw.listingId);
      const statusInfo = normalizeListingStatus({
        isSold: raw.isSold,
        isPending: raw.isPending,
        statusText: raw.statusText,
      });

      const summary: RawSellerListingSummary = {
        listingId: raw.listingId,
        listingUrl: isNumericId ? buildCanonicalListingUrl(raw.listingId) : '',
        title: raw.title || 'Anúncio Marketplace',
        priceText: raw.priceText,
        listedPrice: parseMarketplacePrice(raw.priceText, false),
        status: statusInfo.status,
        statusText: raw.statusText,
      };

      await updateSyncProgress({
        processedCount: i,
        currentListingTitle: summary.title,
      });

      let detail: RawSellerListingDetail | null = null;
      try {
        if (raw.description && raw.description.trim().length > 0) {
          detail = {
            ...summary,
            description: raw.description,
            condition: raw.condition,
          };
        } else if (isNumericId) {
          detail = await fetchListingDetailViaHttp(summary);
          if (!detail && !isAborted()) {
            // Usa uma aba auxiliar silenciosa em segundo plano para não sair da página de seleção do usuário
            if (helperTabId === null) {
              const createdTab = await chrome.tabs.create({
                url: summary.listingUrl,
                active: false,
              });
              helperTabId = createdTab.id ?? null;
              if (helperTabId !== null) {
                await waitForTabLoad(helperTabId, 15_000);
                await wait(900);
                let results: chrome.scripting.InjectionResult<DomListingDetailResult>[] | undefined;
                try {
                  results = await chrome.scripting.executeScript({
                    target: { tabId: helperTabId },
                    world: 'MAIN',
                    func: extractListingDetailFromDomInPage,
                    args: [{ listingId: summary.listingId }],
                  });
                } catch {
                  // tenta fallback padrão abaixo
                }
                const dom = results?.[0]?.result as DomListingDetailResult | undefined;
                if (dom?.isLoginPage) {
                  throw new Error(
                    'Sessão do Facebook expirada durante a leitura. Faça login e tente novamente.'
                  );
                }
                if (dom) {
                  detail = {
                    ...summary,
                    title: dom.title?.trim() || summary.title,
                    priceText: dom.priceText || summary.priceText,
                    listedPrice: parseMarketplacePrice(dom.priceText, false) ?? summary.listedPrice,
                    status: summary.status,
                    description: dom.description ?? '',
                    condition: dom.condition,
                    attributes: dom.attributes,
                  };
                }
              }
            } else {
              const fb = await fetchListingDetailViaBackgroundTab(helperTabId, summary, isAborted);
              if (fb.isLoginPage) {
                throw new Error(
                  'Sessão do Facebook expirada durante a leitura. Faça login e tente novamente.'
                );
              }
              detail = fb.detail;
            }
          }
        }
      } catch (itemErr) {
        if (
          isAborted() ||
          (itemErr instanceof Error &&
            (itemErr.message === '__CANCELLED__' ||
              itemErr.message.includes('Sessão do Facebook')))
        ) {
          throw itemErr;
        }
        detail = null;
      }

      if (!detail) {
        detail = {
          ...summary,
          description: '',
        };
        failedCount++;
        await updateState((draft) => {
          appendLog(draft, {
            level: 'warning',
            type: 'system',
            listingTitle: summary.title,
            summary: `Descrição completa não obtida para "${summary.title}"`,
            detail: isNumericId
              ? 'Cadastrado com título, preço, status e link do anúncio.'
              : 'ID do anúncio não encontrado no card; cadastrado com título e preço visíveis.',
          });
        });
      }

      let mergeResult!: ReturnType<typeof mergeListingIntoProducts>;
      await updateState((draft) => {
        mergeResult = mergeListingIntoProducts(draft.products, detail!);
        // Se não havia ID numérico real, limpa o listingUrlOrId para não salvar URL inválida
        if (!isNumericId) {
          const target = mergeResult.products.find((p) => p.id === mergeResult.productId);
          if (target) target.listingUrlOrId = '';
        }
        draft.products = mergeResult.products;
        if (mergeResult.outcome === 'created') createdCount++;
        else if (mergeResult.outcome === 'updated') updatedCount++;
        else unchangedCount++;

        draft.listingSync.processedCount = i + 1;
        draft.listingSync.createdCount = createdCount;
        draft.listingSync.updatedCount = updatedCount;
        draft.listingSync.unchangedCount = unchangedCount;
        draft.listingSync.failedCount = failedCount;
      });

      if (mergeResult.shouldStudyWithAI) {
        pendingStudyIds.push(mergeResult.productId);
      }

      if (i < selectedItems.length - 1) {
        await randomDelay(350, 700);
      }
    }

    // Fecha a aba auxiliar silenciosa assim que terminar a leitura de descrições
    if (helperTabId !== null) {
      await chrome.tabs.remove(helperTabId).catch(() => undefined);
      helperTabId = null;
    }

    // FASE 3: Organização automática com IA nos anúncios novos ou alterados
    let studiedCount = 0;
    const latestState = await loadState();
    const canStudyWithAI =
      autoStudyWithAI &&
      pendingStudyIds.length > 0 &&
      isProviderConfigured(latestState.provider);

    if (canStudyWithAI) {
      await updateSyncProgress({
        phase: 'studying_ai',
        studyTotal: pendingStudyIds.length,
        studiedCount: 0,
      });

      for (let i = 0; i < pendingStudyIds.length; i++) {
        if (isAborted()) throw new Error('__CANCELLED__');

        const pid = pendingStudyIds[i];
        const snapState = await loadState();
        const target = snapState.products.find((p) => p.id === pid);
        if (!target) continue;

        await updateSyncProgress({
          currentListingTitle: target.title,
          studiedCount,
        });

        const activeModel = getActiveModelName(snapState.provider);
        try {
          const study = await studyProductWithAI(
            snapState.provider,
            target,
            snapState.sellerProfile
          );
          await updateState((draft) => {
            const idx = draft.products.findIndex((p) => p.id === pid);
            if (idx >= 0) {
              draft.products[idx] = applyStudyResultToProduct(
                draft.products[idx],
                study,
                activeModel
              );
            }
          });
          studiedCount++;
          await updateSyncProgress({ studiedCount });
        } catch (err) {
          failedCount++;
          const errMsg = err instanceof Error ? err.message : 'Erro ao organizar produto com IA.';
          await updateState((draft) => {
            draft.listingSync.failedCount = failedCount;
            appendLog(draft, {
              level: 'warning',
              type: 'error',
              listingTitle: target.title,
              provider: snapState.provider.activeProvider,
              model: activeModel,
              summary: 'Falha ao organizar anúncio importado com IA',
              detail: errMsg,
            });
          });
        }
      }
    }

    await updateState((draft) => {
      draft.listingSync.running = false;
      draft.listingSync.phase = 'completed';
      draft.listingSync.currentListingTitle = undefined;
      draft.listingSync.lastFinishedAt = Date.now();
      draft.listingSync.lastError = null;
      appendLog(draft, {
        level: failedCount > 0 ? 'warning' : 'success',
        type: 'system',
        summary: `Importação concluída (${createdCount} criado(s) · ${updatedCount} atualizado(s) · ${unchangedCount} sem alterações${studiedCount > 0 ? ` · ${studiedCount} organizado(s) pela IA` : ''})`,
      });
    });
  } catch (err) {
    const isCancel =
      isAborted() || (err instanceof Error && err.message === '__CANCELLED__');
    const errMsg = isCancel
      ? 'Importação cancelada pelo usuário.'
      : err instanceof Error
        ? err.message
        : 'Erro ao importar anúncios selecionados.';

    await updateState((draft) => {
      draft.listingSync.running = false;
      draft.listingSync.phase = isCancel ? 'cancelled' : 'error';
      draft.listingSync.currentListingTitle = undefined;
      draft.listingSync.lastFinishedAt = Date.now();
      draft.listingSync.lastError = errMsg;
      appendLog(draft, {
        level: isCancel ? 'warning' : 'error',
        type: isCancel ? 'system' : 'error',
        summary: isCancel
          ? 'Importação de anúncios cancelada'
          : 'Falha na importação de anúncios do Marketplace',
        detail: errMsg,
      });
    });
  } finally {
    if (helperTabId !== null) {
      await chrome.tabs.remove(helperTabId).catch(() => undefined);
    }
    if (activeRunId === runId) {
      activeRunId = 0;
    }
    cancelRequested = false;
  }
}
