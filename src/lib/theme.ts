// Color mode: follow the device by default, or force light or dark.
export type ThemeMode = 'auto' | 'light' | 'dark';

const KEY = 'cargopeek-theme';

export function currentTheme(): ThemeMode {
  const mode = document.documentElement.getAttribute('data-color-mode');
  return mode === 'light' || mode === 'dark' ? mode : 'auto';
}

export function applyTheme(mode: ThemeMode): void {
  document.documentElement.setAttribute('data-color-mode', mode);
  try {
    if (mode === 'auto') localStorage.removeItem(KEY);
    else localStorage.setItem(KEY, mode);
  } catch {
    // Storage can be unavailable (private mode); the choice then lasts for this visit.
  }
}
