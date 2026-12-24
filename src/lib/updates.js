import { BUILD_ID } from './version.js';
import { notify } from './notify.js';

/**
 * Live updates: apps that stay open for days (home-screen apps) pick up new deploys by
 * themselves. Every build writes /version.json { version, build } (vite.config.js); this
 * compares its build id with ours and, when they differ, reloads at a moment nobody notices.
 * Started once from main.jsx, production builds only. See docs/RELEASES.md.
 */

const CHECK_GAP_MS = 30_000; // don't ask the server more often than this (unless forced)
const EVERY_MS = 10 * 60_000; // while the app is on screen
const AWAY_MS = 30_000; // back after longer than this: check right away
const TARGET_KEY = 'financeos-update-target'; // sessionStorage: the build we reloaded to get
const ROUTE_KEY = 'financeos-restore-route'; // sessionStorage: where the person was

let lastCheck = 0;
let available = null; // the newer build id, once found
let declined = false; // dismissed "Update ready" this session
let applying = false;
let hiddenAt = 0;
let registration = null;
const listeners = new Set();
const beforeReload = new Set();

/** Is an update waiting? Observable: subscribe with onUpdateAvailable. */
export const updateAvailable = () => available;
export function onUpdateAvailable(fn) { listeners.add(fn); return () => listeners.delete(fn); }

/** Run `fn` just before the page reloads into a new build (e.g. save state). */
export function onBeforeReload(fn) { beforeReload.add(fn); return () => beforeReload.delete(fn); }

/** Never interrupt: a field has focus or a sheet/modal is open. */
export function isBusy() {
  const a = document.activeElement;
  if (a && (a.matches?.('input, textarea, select') || a.isContentEditable)) return true;
  const html = document.documentElement;
  return html.classList.contains('page-locked') || html.classList.contains('kb-open')
    || !!document.querySelector('[role="dialog"][aria-modal="true"]');
}

/** Reload into the new build: before-reload hooks, a quick fade, then reload. */
export function applyUpdate() {
  if (applying) return;
  applying = true;
  beforeReload.forEach((fn) => { try { fn(); } catch { /* keep going */ } });
  try { if (available) sessionStorage.setItem(TARGET_KEY, available); } catch { /* private mode */ }
  const root = document.documentElement;
  root.style.transition = 'opacity .18s ease';
  root.style.opacity = '0';
  setTimeout(() => window.location.reload(), 180);
}

function markAvailable(build) {
  if (available === build) return;
  available = build;
  registration?.update().catch(() => {}); // fetch the new files in the background
  listeners.forEach((fn) => fn(build));
}

/** Ask the server which build is live. Quietly does nothing when offline or on errors. */
export async function checkForUpdate(force = false) {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return false;
  const now = Date.now();
  if (!force && now - lastCheck < CHECK_GAP_MS) return false;
  lastCheck = now;
  try {
    const res = await fetch(`/version.json?t=${now}`, { cache: 'no-store' });
    if (!res.ok) return false;
    const { build } = await res.json();
    if (!build || build === BUILD_ID) return false;
    // Loop guard: we already reloaded to get this build and still run the old one (some cache
    // keeps serving it). Don't reload again for the same build.
    let target = null;
    try { target = sessionStorage.getItem(TARGET_KEY); } catch { /* private mode */ }
    if (target === build) return false;
    markAvailable(build);
    return true;
  } catch {
    return false; // try later
  }
}

/** While someone is using the app: say it's ready, and let them choose. */
function offer() {
  if (declined || applying) return;
  notify({
    id: 'update',
    tone: 'info',
    icon: 'arrow-down',
    title: 'Update ready',
    text: 'Installs itself when you next switch apps.',
    action: { label: 'Update', onClick: applyUpdate },
    onClose: () => { if (!applying) declined = true; },
    duration: 15000,
  });
}

/** Found while the app is in use: apply if nobody is looking, else offer. */
function whenFound(justReturned) {
  if (!available || applying) return;
  if (document.visibilityState === 'hidden' || (justReturned && !isBusy())) applyUpdate();
  else offer();
}

/** Put the person back where they were before an update reload (call before first render). */
export function restoreRoute() {
  try {
    const hash = sessionStorage.getItem(ROUTE_KEY);
    sessionStorage.removeItem(ROUTE_KEY);
    if (hash != null && hash !== window.location.hash) {
      window.history.replaceState(null, '', `${window.location.pathname}${window.location.search}${hash}`);
    }
  } catch { /* private mode */ }
}

let started = false;
/** Start watching for new builds. Once, production only. */
export function startUpdateWatcher() {
  if (started || typeof window === 'undefined') return;
  started = true;

  // Remember the page before an update reload.
  onBeforeReload(() => { try { sessionStorage.setItem(ROUTE_KEY, window.location.hash); } catch { /* private mode */ } });

  // A lazily loaded file didn't arrive, perhaps because a deploy replaced it. Look for a new
  // build; no reload here, as this also happens offline and while files are fetched in the
  // background (a page someone is opening handles its own failure, src/lib/pages.jsx).
  window.addEventListener('vite:preloadError', () => {
    if (navigator.onLine === false) return;
    checkForUpdate(true).then((found) => { if (found) whenFound(false); }).catch(() => {});
  });

  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.register('/sw.js', { scope: '/' })
      .then((r) => { registration = r; })
      .catch(() => {});
    navigator.serviceWorker.addEventListener('controllerchange', () => { checkForUpdate(true).then(() => whenFound(false)); });
  }

  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') {
      hiddenAt = Date.now();
      if (available) applyUpdate(); // nobody is looking
      return;
    }
    const away = hiddenAt ? Date.now() - hiddenAt : 0;
    // Back in front: an update found now goes in before they start doing anything.
    checkForUpdate(away > AWAY_MS).then((found) => {
      if (found || available) whenFound(true);
    });
  });
  window.addEventListener('online', () => { checkForUpdate(true).then((found) => { if (found) whenFound(false); }); });
  setInterval(() => {
    if (document.visibilityState === 'visible') checkForUpdate().then((found) => { if (found) whenFound(false); });
  }, EVERY_MS);
  setTimeout(() => { checkForUpdate(true).then((found) => { if (found) whenFound(false); }); }, 4000);
}
