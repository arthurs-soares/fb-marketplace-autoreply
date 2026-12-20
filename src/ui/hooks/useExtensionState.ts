import { useCallback, useEffect, useRef, useState } from 'react';
import { createDefaultState } from '../../shared/defaults';
import type { ExtensionMessage, MessageResponse } from '../../shared/messages';
import { loadState, subscribeState, updateState } from '../../shared/storage';
import type { ExtensionStorageState, UiTheme } from '../../shared/types';

function applyResolvedTheme(theme: UiTheme): void {
  if (typeof document === 'undefined') return;
  const resolved =
    theme === 'system'
      ? typeof window !== 'undefined' &&
        window.matchMedia?.('(prefers-color-scheme: light)').matches
        ? 'light'
        : 'dark'
      : theme;
  document.documentElement.dataset.theme = resolved;
}

export async function sendRuntimeMessage<T = unknown>(
  message: ExtensionMessage
): Promise<MessageResponse<T>> {
  try {
    const response = (await chrome.runtime.sendMessage(message)) as MessageResponse<T> | undefined;
    if (!response) {
      return { ok: false, error: 'Sem resposta do Service Worker da extensão.' };
    }
    return response;
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'Erro ao comunicar com o Service Worker.',
    };
  }
}

export function useExtensionState() {
  const [state, setState] = useState<ExtensionStorageState>(() => createDefaultState());
  const [loading, setLoading] = useState(true);
  const latestRef = useRef<ExtensionStorageState>(state);
  const pendingWritesRef = useRef(0);
  const activeRef = useRef(true);

  useEffect(() => {
    activeRef.current = true;
    loadState()
      .then((loaded) => {
        if (!activeRef.current) return;
        if (pendingWritesRef.current === 0) {
          latestRef.current = loaded;
          setState(loaded);
        }
        setLoading(false);
      })
      .catch(() => {
        if (activeRef.current) setLoading(false);
      });

    const unsub = subscribeState((next) => {
      if (!activeRef.current) return;
      // Ignora ecos intermediários de escrita local enquanto há edições pendentes
      if (pendingWritesRef.current > 0) return;
      latestRef.current = next;
      setState(next);
    });

    return () => {
      activeRef.current = false;
      unsub();
    };
  }, []);

  useEffect(() => {
    const theme = state.uiTheme ?? 'dark';
    applyResolvedTheme(theme);
    if (theme !== 'system' || typeof window === 'undefined' || !window.matchMedia) return;
    const mq = window.matchMedia('(prefers-color-scheme: light)');
    const onChange = () => applyResolvedTheme('system');
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, [state.uiTheme]);

  const mutate = useCallback(
    async (updater: (draft: ExtensionStorageState) => ExtensionStorageState | void) => {
      // 1. Atualização otimista SÍNCRONA: evita perda de caracteres e salto de cursor em inputs controlados
      const draft = structuredClone(latestRef.current);
      const res = updater(draft);
      const optimistic = res ?? draft;
      latestRef.current = optimistic;
      if (activeRef.current) {
        setState(optimistic);
      }

      // 2. Persistência serializada no chrome.storage.local preservando alterações do Background
      pendingWritesRef.current += 1;
      try {
        const persisted = await updateState(updater);
        pendingWritesRef.current -= 1;
        if (pendingWritesRef.current === 0 && activeRef.current) {
          latestRef.current = persisted;
          setState(persisted);
        }
        return persisted;
      } catch (err) {
        pendingWritesRef.current = Math.max(0, pendingWritesRef.current - 1);
        throw err;
      }
    },
    []
  );

  return { state, loading, mutate };
}
