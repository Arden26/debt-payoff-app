import { useCallback, useSyncExternalStore } from 'react';

// Dark ("Evening") is the default; light ("Paper") is one tap away.
// index.html applies the stored choice before first paint, so there is no flash.
const KEY = 'financeos_theme';
const META_COLORS = { dark: '#1B1815', light: '#F6F2E9' };

function current() {
  return document.documentElement.classList.contains('dark') ? 'dark' : 'light';
}

const listeners = new Set();

export function applyTheme(theme) {
  const root = document.documentElement;
  root.classList.toggle('dark', theme === 'dark');
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', META_COLORS[theme]);
  try { localStorage.setItem(KEY, theme); } catch {}
  listeners.forEach((l) => l());
}

function subscribe(listener) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function useTheme() {
  const theme = useSyncExternalStore(subscribe, current, () => 'dark');
  const toggle = useCallback(() => applyTheme(current() === 'dark' ? 'light' : 'dark'), []);
  return { theme, toggle };
}

/** Read a theme colour (an RGB-channel CSS variable) as a CSS colour string, for canvas charts. */
export function themeColor(name, alpha = 1) {
  const v = getComputedStyle(document.documentElement).getPropertyValue(`--${name}`).trim();
  return v ? `rgb(${v} / ${alpha})` : 'currentColor';
}
