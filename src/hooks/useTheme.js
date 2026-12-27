import { useCallback, useSyncExternalStore } from 'react';
import { THEMES, DEFAULT_THEME, layoutOf } from '../themes/themes.js';
import { track } from '../lib/usage.js';
import { appStatusBar } from '../lib/iosApp.js';

/**
 * Appearance = a style (Aura or Pulse) + a mode (light, dark, or system).
 * Saved per device in localStorage; index.html applies them before first paint so there's
 * no flash. Everything is local CSS, so switching works offline.
 */
const MODE_KEY = 'financeos_theme';
const STYLE_KEY = 'financeos_style';
const MODES = ['light', 'dark', 'system'];

const read = (key) => { try { return localStorage.getItem(key); } catch { return null; } };
const write = (key, value) => { try { localStorage.setItem(key, value); } catch {} };

const systemDark = () => window.matchMedia?.('(prefers-color-scheme: dark)').matches ?? true;

function storedMode() {
  const m = read(MODE_KEY);
  return MODES.includes(m) ? m : 'dark';
}

function storedStyle() {
  const s = read(STYLE_KEY);
  return THEMES.some((t) => t.id === s) ? s : DEFAULT_THEME;
}

const listeners = new Set();
let snapshot = null;

function compute() {
  const mode = storedMode();
  const style = storedStyle();
  const resolved = mode === 'system' ? (systemDark() ? 'dark' : 'light') : mode;
  return { mode, style, resolved };
}

function getSnapshot() {
  const next = compute();
  if (!snapshot || snapshot.mode !== next.mode || snapshot.style !== next.style || snapshot.resolved !== next.resolved) {
    snapshot = next;
  }
  return snapshot;
}

/** Match the status bar / title bar (and Trailhead's menu) to the page background. */
function barColor() {
  const bg = getComputedStyle(document.documentElement).getPropertyValue('--background').trim();
  if (bg) document.querySelector('meta[name="theme-color"]')?.setAttribute('content', `rgb(${bg.split(' ').join(',')})`);
  // The app can start before its styles arrive (seen in Safari's engine): look again once they have.
  else if (document.readyState !== 'complete') window.addEventListener('load', barColor, { once: true });
}

/** Apply the saved (or given) appearance to <html> and the browser chrome. */
export function applyTheme({ mode = storedMode(), style = storedStyle() } = {}) {
  write(MODE_KEY, mode);
  write(STYLE_KEY, style);
  const root = document.documentElement;
  const dark = mode === 'system' ? systemDark() : mode === 'dark';
  root.dataset.theme = style;
  root.dataset.layout = layoutOf(style);
  root.classList.toggle('dark', dark);
  appStatusBar(dark);
  barColor();
  listeners.forEach((l) => l());
}

let systemWatch = false;
function subscribe(listener) {
  listeners.add(listener);
  if (!systemWatch && window.matchMedia) {
    systemWatch = true;
    window.matchMedia('(prefers-color-scheme: dark)').addEventListener?.('change', () => {
      if (storedMode() === 'system') applyTheme();
    });
  }
  return () => listeners.delete(listener);
}

export function useTheme() {
  const state = useSyncExternalStore(subscribe, getSnapshot, () => ({ mode: 'dark', style: DEFAULT_THEME, resolved: 'dark' }));
  const setMode = useCallback((mode) => applyTheme({ mode }), []);
  const setStyle = useCallback((style) => { applyTheme({ style }); track('style:change'); }, []);
  // Quick toggle (top bar): flips what you currently see; leaves "system" for explicit choice.
  const toggle = useCallback(() => applyTheme({ mode: getSnapshot().resolved === 'dark' ? 'light' : 'dark' }), []);
  return {
    ...state,
    /** The page layout of the current style: each style has its own (aura, pulse). */
    layout: layoutOf(state.style),
    /** Changes whenever anything visual changes — use as an effect dependency for canvases. */
    theme: `${state.style}-${state.resolved}`,
    setMode, setStyle, toggle,
  };
}

/** Read a theme colour (an RGB-channel CSS variable) as a CSS colour string, for canvas charts. */
export function themeColor(name, alpha = 1) {
  const v = getComputedStyle(document.documentElement).getPropertyValue(`--${name}`).trim();
  return v ? `rgb(${v} / ${alpha})` : 'currentColor';
}
