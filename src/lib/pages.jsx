import { lazy, useState } from 'react';

/**
 * Pages load when first visited, so the app opens with less to download. They're all fetched
 * again quietly once the app is up (preloadPages), so moving around stays instant and works
 * offline, and a new deploy can't take away a page this copy hasn't opened yet.
 */
const loaders = [];
const RELOADED = 'financeos-page-reload'; // sessionStorage: when a missing page last reloaded us

export function page(load, name) {
  let Loaded = null;
  const fetchPage = () => load().then((m) => { Loaded = m[name]; return { default: Loaded }; });
  const Lazy = lazy(() => fetchPage().catch((err) => {
    // Usually a deploy replaced the files: reload into the new build, once.
    let last = 0;
    try { last = Number(sessionStorage.getItem(RELOADED)) || 0; } catch { /* private mode */ }
    if (!navigator.onLine || Date.now() - last < 60_000) throw err;
    try { sessionStorage.setItem(RELOADED, String(Date.now())); } catch { throw err; }
    window.location.reload();
    return new Promise(() => {});
  }));
  loaders.push(fetchPage);
  return function Page(props) {
    // Chosen once per visit: switching component types later would remount the page.
    const [Component] = useState(() => Loaded ?? Lazy);
    return <Component {...props} />;
  };
}

/** Fetch every page in the background once the first screen is done. */
export function preloadPages() {
  // Offline, a failed fetch would be remembered by the browser: wait for a connection.
  const all = () => {
    if (navigator.onLine === false) { window.addEventListener('online', all, { once: true }); return; }
    loaders.forEach((l) => l().catch(() => {})); // a visit retries
  };
  if (window.requestIdleCallback) window.requestIdleCallback(all, { timeout: 4000 });
  else setTimeout(all, 1500);
}
