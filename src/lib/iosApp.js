/**
 * FinanceOS inside its own iPhone app (ios/, docs/IOS_APP.md). The app opens the live site, so the
 * website and the app are one codebase; `inApp()` is the only "are we in the app?" question.
 *
 * The app puts its native bridge on window.Capacitor before the page loads, so nothing extra ships
 * to the website. Everything here does nothing in a browser or the home-screen app.
 */

const bridge = () => (typeof window === 'undefined' ? null : /** @type {any} */ (window).Capacitor);

export const inApp = () => {
  try { return bridge()?.isNativePlatform?.() === true; } catch { return false; }
};

/** A native plugin by name, or null (a browser, or an older installed app that doesn't have it). */
export const appPlugin = (name) => (inApp() ? bridge().Plugins?.[name] ?? null : null);

/** A real iPhone haptic. 'select' for moving between things, 'tap' for doing one. */
export function appHaptic(kind = 'tap') {
  const haptics = appPlugin('Haptics');
  if (!haptics) return;
  const done = kind === 'select' ? haptics.selectionChanged() : haptics.impact({ style: 'LIGHT' });
  done?.catch?.(() => {});
}

/** White clock and battery on a dark page, black on a light one. */
export function appStatusBar(dark) {
  appPlugin('SystemBars')?.setStyle({ style: dark ? 'DARK' : 'LIGHT' })?.catch?.(() => {});
}
