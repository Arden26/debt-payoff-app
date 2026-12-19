/* FinanceOS service worker (built by vite-plugin-pwa's injectManifest; see docs/RELEASES.md).
 *
 * - Every deploy is a new worker with its own cache: the 'BUILD_ID' placeholder below becomes the
 *   build's id at build time (vite.config.js `define`), and old caches are deleted on activate.
 * - /version.json is NEVER cached: the app asks it which build is live (src/lib/updates.js).
 * - Page loads: network first, the cached app after ~3 s or offline.
 * - Hashed files (/assets/...): cache first. API calls: never cached.
 */

/* global __BUILD_ID__ */
const BUILD = typeof __BUILD_ID__ === 'string' ? __BUILD_ID__ : 'BUILD_ID';
const CACHE = `financeos-${BUILD}`;
const SHELL = 'index.html';
const NAV_TIMEOUT_MS = 3000;

// Filled in at build time with the app's files.
const PRECACHE = (self.__WB_MANIFEST || []).map((e) => (typeof e === 'string' ? e : e.url));

const toUrl = (path) => new URL(path, self.registration.scope).href;

self.addEventListener('install', (event) => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE);
    // One missing file shouldn't stop the update; the shell must be there.
    await Promise.all(PRECACHE.map(async (path) => {
      try {
        const res = await fetch(toUrl(path), { cache: 'reload' });
        if (res.ok) await cache.put(toUrl(path), res);
      } catch { /* fetched again when needed */ }
    }));
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    const names = await caches.keys();
    await Promise.all(names.filter((n) => n !== CACHE).map((n) => caches.delete(n)));
    await self.clients.claim();
  })());
});

async function shell() {
  const cache = await caches.open(CACHE);
  return (await cache.match(toUrl(SHELL))) || (await cache.match(toUrl('/')));
}

async function navigate(request) {
  const network = fetch(request);
  const timeout = new Promise((resolve) => { setTimeout(() => resolve(null), NAV_TIMEOUT_MS); });
  try {
    const res = await Promise.race([network, timeout]);
    if (res) return res;
    return (await shell()) || (await network);
  } catch {
    return (await shell()) || Response.error();
  }
}

async function cacheFirst(request) {
  const cache = await caches.open(CACHE);
  const hit = await cache.match(request);
  if (hit) return hit;
  const res = await fetch(request);
  if (res.ok && new URL(request.url).pathname.startsWith('/assets/')) cache.put(request, res.clone());
  return res;
}

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  // Straight to the network, never cached.
  if (url.pathname === '/version.json' || url.pathname.startsWith('/api/')) return;
  if (request.mode === 'navigate') {
    event.respondWith(navigate(request));
    return;
  }
  event.respondWith(cacheFirst(request));
});
