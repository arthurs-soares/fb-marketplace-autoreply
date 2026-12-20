import type { ExtensionMessage, MessageResponse } from '../shared/messages';
import { appendLog, loadState, updateState } from '../shared/storage';
import type { ExtensionStorageState } from '../shared/types';
import { sanitizeFacebookMarketplaceUrl } from './messageSecurity';

export const WATCHDOG_ALARM_NAME = 'marketplace-watchdog';
export const DEFAULT_MARKETPLACE_INBOX_URL = 'https://www.facebook.com/marketplace/inbox';

export async function waitForTabComplete(
  tabId: number,
  timeoutMs = 10_000,
  options?: { rejectOnClose?: boolean }
): Promise<void> {
  try {
    const tab = await chrome.tabs.get(tabId);
    if (tab.status === 'complete') return;
  } catch {
    if (options?.rejectOnClose) {
      throw new Error('A aba do Facebook Marketplace foi fechada.');
    }
    return;
  }

  await new Promise<void>((resolve, reject) => {
    let settled = false;
    const cleanup = () => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      chrome.tabs.onUpdated.removeListener(onUpdated);
      chrome.tabs.onRemoved.removeListener(onRemoved);
    };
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
        if (options?.rejectOnClose) {
          reject(new Error('A aba do Facebook Marketplace foi fechada.'));
        } else {
          resolve();
        }
      }
    };
    chrome.tabs.onUpdated.addListener(onUpdated);
    chrome.tabs.onRemoved.addListener(onRemoved);
  });
}

export async function sendTabMessageWithReinject<T = unknown>(
  tabId: number,
  message: ExtensionMessage
): Promise<T> {
  try {
    return (await chrome.tabs.sendMessage(tabId, message)) as T;
  } catch {
    await chrome.scripting.executeScript({
      target: { tabId },
      files: ['content.js'],
    });
    return (await chrome.tabs.sendMessage(tabId, message)) as T;
  }
}

export async function ensureWatchdogAlarm(): Promise<void> {
  const existing = await chrome.alarms.get(WATCHDOG_ALARM_NAME);
  if (!existing) {
    chrome.alarms.create(WATCHDOG_ALARM_NAME, { periodInMinutes: 1 });
  }
}

export async function findAllMarketplaceTabs(): Promise<chrome.tabs.Tab[]> {
  const [inboxTabs, msgTabs] = await Promise.all([
    chrome.tabs.query({ url: ['https://www.facebook.com/marketplace/inbox*'] }),
    chrome.tabs.query({ url: ['https://www.facebook.com/messages/*'] }),
  ]);

  const seen = new Set<number>();
  const combined: chrome.tabs.Tab[] = [];
  for (const tab of [...inboxTabs, ...msgTabs]) {
    if (tab.id !== undefined && !seen.has(tab.id)) {
      seen.add(tab.id);
      combined.push(tab);
    }
  }
  return combined;
}

export async function findMarketplaceTab(): Promise<chrome.tabs.Tab | null> {
  const inboxTabs = await chrome.tabs.query({
    url: ['https://www.facebook.com/marketplace/inbox*'],
  });
  if (inboxTabs.length > 0) {
    return inboxTabs.find((t) => t.active) ?? inboxTabs[0];
  }

  const msgTabs = await chrome.tabs.query({
    url: ['https://www.facebook.com/messages/*'],
  });
  if (msgTabs.length > 0) {
    return msgTabs.find((t) => t.active) ?? msgTabs[0];
  }

  return null;
}

export async function updateExtensionBadge(state?: ExtensionStorageState): Promise<void> {
  const current = state ?? (await loadState());
  const pendingCount = current.reviewQueue.filter((item) => item.status === 'pending').length;

  if (pendingCount > 0) {
    await chrome.action.setBadgeText({ text: pendingCount > 99 ? '99+' : String(pendingCount) });
    await chrome.action.setBadgeBackgroundColor({ color: '#E41E3F' });
    return;
  }

  if (!current.rules.enabled) {
    await chrome.action.setBadgeText({ text: 'OFF' });
    await chrome.action.setBadgeBackgroundColor({ color: '#65676B' });
    return;
  }

  if (!current.watchdog.contentScriptAlive) {
    await chrome.action.setBadgeText({ text: '!' });
    await chrome.action.setBadgeBackgroundColor({ color: '#F7B928' });
    return;
  }

  if (current.rules.mode === 'draft_only') {
    await chrome.action.setBadgeText({ text: 'TEST' });
    await chrome.action.setBadgeBackgroundColor({ color: '#0866FF' });
    return;
  }

  await chrome.action.setBadgeText({ text: 'ON' });
  await chrome.action.setBadgeBackgroundColor({ color: '#31A24C' });
}

async function pingTab(tabId: number): Promise<boolean> {
  try {
    const msg: ExtensionMessage = { type: 'PING_CONTENT' };
    const resp = (await chrome.tabs.sendMessage(tabId, msg)) as MessageResponse | undefined;
    return Boolean(resp?.ok);
  } catch {
    return false;
  }
}

export async function runWatchdogTick(): Promise<void> {
  const state = await loadState();
  const tabs = await findAllMarketplaceTabs();

  if (tabs.length === 0) {
    const updated = await updateState((draft) => {
      draft.watchdog.marketplaceTabId = null;
      draft.watchdog.marketplaceTabUrl = null;
      draft.watchdog.contentScriptAlive = false;
    });
    await updateExtensionBadge(updated);
    return;
  }

  const aliveTabs: chrome.tabs.Tab[] = [];
  let reinjected = false;

  for (const tab of tabs) {
    if (!tab.id) continue;

    // Impede o Chrome Memory Saver de hibernar as abas monitoradas enquanto estiver ativo
    if (state.rules.enabled && tab.autoDiscardable !== false) {
      chrome.tabs.update(tab.id, { autoDiscardable: false }).catch(() => undefined);
    }

    let alive = await pingTab(tab.id);
    if (!alive) {
      try {
        await chrome.scripting.executeScript({
          target: { tabId: tab.id },
          files: ['content.js'],
        });
        alive = await pingTab(tab.id);
        if (alive) reinjected = true;
      } catch {
        alive = false;
      }
    }

    if (alive) {
      aliveTabs.push(tab);
      if (state.rules.enabled) {
        const scanMsg: ExtensionMessage = { type: 'TRIGGER_SCAN' };
        chrome.tabs.sendMessage(tab.id, scanMsg).catch(() => undefined);
      }
    }
  }

  const primaryTab =
    aliveTabs.find((t) => t.active) ??
    aliveTabs[0] ??
    tabs.find((t) => t.active) ??
    tabs[0];
  const anyAlive = aliveTabs.length > 0;

  const wasAlive = state.watchdog.contentScriptAlive;
  const updated = await updateState((draft) => {
    draft.watchdog.marketplaceTabId = primaryTab?.id ?? null;
    draft.watchdog.marketplaceTabUrl = primaryTab?.url ?? null;
    draft.watchdog.contentScriptAlive = anyAlive;
    if (anyAlive) {
      draft.watchdog.lastHeartbeatAt = Date.now();
      draft.watchdog.lastError = null;
    }
    if (reinjected) {
      appendLog(draft, {
        level: 'info',
        type: 'system',
        summary: 'Watchdog reinjetou o monitor automaticamente na aba do Marketplace.',
        detail: primaryTab?.url ?? undefined,
      });
    } else if (!wasAlive && anyAlive) {
      appendLog(draft, {
        level: 'info',
        type: 'system',
        summary: 'Watchdog confirmou conexão ativa com a aba do Marketplace.',
        detail: primaryTab?.url ?? undefined,
      });
    }
  });
  await updateExtensionBadge(updated);
}

export async function openOrFocusMarketplaceTab(targetUrl?: string): Promise<chrome.tabs.Tab> {
  const safeTargetUrl = targetUrl
    ? sanitizeFacebookMarketplaceUrl(targetUrl, DEFAULT_MARKETPLACE_INBOX_URL)
    : undefined;
  const urlToOpen = safeTargetUrl ?? DEFAULT_MARKETPLACE_INBOX_URL;
  const allTabs = await findAllMarketplaceTabs();
  const exactMatch = safeTargetUrl
    ? allTabs.find((t) => t.url === safeTargetUrl || (safeTargetUrl.includes('/messages/t/') && t.url?.includes(safeTargetUrl.split('/messages/t/')[1]?.split(/[/?#]/)[0] ?? '__none__')))
    : undefined;
  const existing = exactMatch ?? (await findMarketplaceTab());

  if (existing?.id) {
    const updateProps: chrome.tabs.UpdateProperties = {
      active: true,
      autoDiscardable: false,
    };
    if (safeTargetUrl && existing.url !== safeTargetUrl) {
      updateProps.url = safeTargetUrl;
    }
    const updatedTab = await chrome.tabs.update(existing.id, updateProps);
    if (existing.windowId !== undefined) {
      await chrome.windows.update(existing.windowId, { focused: true }).catch(() => undefined);
    }
    return updatedTab ?? existing;
  }

  const created = await chrome.tabs.create({ url: urlToOpen, active: true });
  if (created.id) {
    await chrome.tabs.update(created.id, { autoDiscardable: false }).catch(() => undefined);
  }
  return created;
}
