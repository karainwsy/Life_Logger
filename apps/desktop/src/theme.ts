export type Theme = 'light' | 'dark';
const storageKey = 'life-logger.theme.v1';

export function readTheme(): Theme {
  try {
    return localStorage.getItem(storageKey) === 'dark' ? 'dark' : 'light';
  } catch {
    return 'light';
  }
}

export function saveTheme(theme: Theme) {
  try {
    localStorage.setItem(storageKey, theme);
  } catch {
    // The current window can still switch themes when storage is unavailable.
  }
}
