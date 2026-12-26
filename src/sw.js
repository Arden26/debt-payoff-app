/* FinanceOS service worker (built by vite-plugin-pwa's injectManifest; see docs/RELEASES.md).
 *
 * - Every deploy is a new worker with its own cache: the 'BUILD_ID' placeholder below becomes the
 *   build's id at build time (vite.config.js `define`), and old caches are deleted on activate.
 * - /version.json is NEVER cached: the app asks it which build is live (src/lib/updates.js).
 * - Page loads: network first, the cached app after ~3 s or offline.
 * - Cloudflare answers /index.html with a redirect to /, and Safari refuses to open a page from a
 *   response that was redirected, so files are cached without that mark (see `unredirected`).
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

/** The same response without the "redirected" mark, which a page load from the cache can't have. */
const unredirected = (res) => (res.redirected
  ? new Response(res.body, { status: res.status, statusText: res.statusText, headers: res.headers })
  : res);

self.addEventListener('install', (event) => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE);
    // One missing file shouldn't stop the update; the shell must be there.
    await Promise.all(PRECACHE.map(async (path) => {
      try {
        const res = await fetch(toUrl(path), { cache: 'reload' });
        if (res.ok) await cache.put(toUrl(path), unredirected(res));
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
  // A missing file can come back as the app's HTML page with a 200; never keep that as an asset.
  const html = res.headers.get('Content-Type')?.includes('text/html');
  if (res.ok && !html && new URL(request.url).pathname.startsWith('/assets/')) cache.put(request, res.clone());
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

// ── Reminders when the app is closed (Web Push, see docs/REMINDERS.md) ─────────
// The server sends { title, body, tag, url }, encrypted for this device.

self.addEventListener('push', (event) => {
  let msg = {};
  try { msg = event.data ? event.data.json() : {}; } catch { msg = { body: event.data?.text() }; }
  const title = msg.title || 'FinanceOS';
  // iPhone requires every push to show a notification, so there's always one.
  event.waitUntil(self.registration.showNotification(title, {
    body: msg.body || '',
    tag: msg.tag || undefined,
    icon: toUrl('icon-192.png'),
    badge: toUrl('icon-192.png'),
    data: { url: typeof msg.url === 'string' && msg.url.startsWith('/') ? msg.url : '/' },
  }));
});

// Tapping a reminder opens the app on the right page (or brings an open one forward).
self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const url = toUrl(event.notification.data?.url || '/');
  event.waitUntil((async () => {
    const open = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    const app = open.find((c) => new URL(c.url).origin === self.location.origin);
    if (app) {
      try { await app.focus(); } catch { /* some browsers only allow one of these */ }
      try { await app.navigate(url); } catch { app.postMessage({ type: 'open', url }); }
      return;
    }
    await self.clients.openWindow(url);
  })());
});

// The browser swapped this device's push address: tell the server the new one.
self.addEventListener('pushsubscriptionchange', (event) => {
  event.waitUntil((async () => {
    try {
      const old = event.oldSubscription;
      const sub = event.newSubscription || await self.registration.pushManager.subscribe(old?.options || { userVisibleOnly: true });
      const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
      await fetch('/api/push', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'subscribe', subscription: sub.toJSON(), tz }),
      });
      if (old && old.endpoint !== sub.endpoint) {
        await fetch('/api/push', {
          method: 'POST',
          credentials: 'same-origin',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ action: 'unsubscribe', endpoint: old.endpoint }),
        });
      }
    } catch { /* the app re-subscribes next time it opens (src/lib/push.js) */ }
  })());
});
