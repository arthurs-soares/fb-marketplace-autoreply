import { useEffect, useRef } from 'react';
import { sendRuntimeMessage } from '../hooks/useExtensionState';

interface CachedWindowTarget {
  windowId?: number;
  tabId?: number;
}

/**
 * Resolve antecipadamente windowId/tabId para permitir chamar
 * `chrome.sidePanel.open()` de forma SÍNCRONA dentro do gesto de clique do usuário.
 */
export function useSidePanelOpener() {
  const targetRef = useRef<CachedWindowTarget>({});

  useEffect(() => {
    let active = true;

    try {
      chrome.windows?.getCurrent?.((win) => {
        if (!active || chrome.runtime?.lastError) return;
        if (win?.id !== undefined) {
          targetRef.current.windowId = win.id;
        }
      });
    } catch {
      // ignora se API indisponível
    }

    try {
      chrome.tabs?.query?.({ active: true, currentWindow: true }, (tabs) => {
        if (!active || chrome.runtime?.lastError) return;
        const tab = tabs?.[0];
        if (tab?.id !== undefined) {
          targetRef.current.tabId = tab.id;
        }
        if (tab?.windowId !== undefined) {
          targetRef.current.windowId = tab.windowId;
        }
      });
    } catch {
      // ignora se API indisponível
    }

    return () => {
      active = false;
    };
  }, []);

  const openSidePanel = async (options?: {
    closePopup?: boolean;
  }): Promise<{ ok: true } | { ok: false; error: string }> => {
    const { windowId, tabId } = targetRef.current;

    const fallbackToBackground = async (
      fallbackWindowId?: number
    ): Promise<{ ok: true } | { ok: false; error: string }> => {
      const resp = await sendRuntimeMessage({
        type: 'OPEN_SIDE_PANEL',
        payload: fallbackWindowId !== undefined ? { windowId: fallbackWindowId } : undefined,
      });
      if (resp.ok) {
        if (options?.closePopup) window.close();
        return { ok: true };
      }
      return { ok: false, error: resp.error };
    };

    const tryDirectOpen = (
      target: chrome.sidePanel.OpenOptions
    ): Promise<boolean> => {
      try {
        return chrome.sidePanel
          .open(target)
          .then(() => true)
          .catch(() => false);
      } catch {
        return Promise.resolve(false);
      }
    };

    if (typeof chrome.sidePanel?.open === 'function') {
      // 1. Tenta abrir SINCRONAMENTE no gesto de clique usando windowId em cache
      if (windowId !== undefined) {
        const opened = await tryDirectOpen({ windowId });
        if (opened) {
          if (options?.closePopup) window.close();
          return { ok: true };
        }
      }

      // 2. Fallback por tabId em cache
      if (tabId !== undefined) {
        const opened = await tryDirectOpen({ tabId });
        if (opened) {
          if (options?.closePopup) window.close();
          return { ok: true };
        }
      }

      // 3. Caso clique aconteça antes do efeito de montagem concluir, consulta e tenta abrir
      try {
        const currentWin = await chrome.windows?.getCurrent?.();
        if (currentWin?.id !== undefined) {
          targetRef.current.windowId = currentWin.id;
          const opened = await tryDirectOpen({ windowId: currentWin.id });
          if (opened) {
            if (options?.closePopup) window.close();
            return { ok: true };
          }
          return fallbackToBackground(currentWin.id);
        }
      } catch {
        // segue para fallback no Service Worker
      }
    }

    return fallbackToBackground(windowId);
  };

  return openSidePanel;
}
