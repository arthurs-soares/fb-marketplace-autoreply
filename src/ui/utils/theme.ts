import type { UiTheme } from '../../shared/types';

const THEME_CACHE_KEY = 'fb-autoreply-theme';

export function resolveTheme(theme: UiTheme): 'light' | 'dark' {
  if (theme === 'system') {
    return typeof window !== 'undefined' &&
      window.matchMedia?.('(prefers-color-scheme: dark)').matches
      ? 'dark'
      : 'light';
  }
  return theme;
}

export function applyResolvedTheme(theme: UiTheme): void {
  if (typeof document === 'undefined') return;
  const resolved = resolveTheme(theme);
  document.documentElement.dataset.theme = resolved;
  try {
    localStorage.setItem(THEME_CACHE_KEY, theme);
  } catch {
    // Ignore storage quota or restricted context errors
  }
}

/**
 * Aplica o tema em cache de forma síncrona antes do primeiro render do React
 * para evitar flash branco (FOUC) no modo escuro sem scripts inline (CSP MV3).
 */
export function applyInitialTheme(): void {
  if (typeof document === 'undefined') return;
  try {
    const cached = localStorage.getItem(THEME_CACHE_KEY);
    if (cached === 'light' || cached === 'dark' || cached === 'system') {
      document.documentElement.dataset.theme = resolveTheme(cached);
      return;
    }
  } catch {
    // Ignore localStorage access errors
  }
  document.documentElement.dataset.theme = 'light';
}
