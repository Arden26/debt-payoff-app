/**
 * Opening the app from the service worker (slow or no connection).
 *
 * Cloudflare Pages answers /index.html with a 308 to /, which `vite preview` doesn't do. A cached
 * copy that came through a redirect is refused by Safari ("Response served by service worker has
 * redirections"), so this serves the built app the way Pages does.
 */
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';
import { test, expect } from '@playwright/test';

test.use({ serviceWorkers: 'allow' });

const DIST = fileURLToPath(new URL('../dist/', import.meta.url));
const TYPES = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.woff2': 'font/woff2', '.webmanifest': 'application/manifest+json',
};

// What releases up to 1.32.0 did, cut down: cache index.html as fetched, serve it when the network fails.
const BROKEN_WORKER = `
self.addEventListener('install', (e) => e.waitUntil((async () => {
  const cache = await caches.open('financeos-old');
  await cache.put('/index.html', await fetch('/index.html'));
  await self.skipWaiting();
})()));
self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()));
self.addEventListener('fetch', (e) => {
  if (e.request.mode === 'navigate') e.respondWith(fetch(e.request).catch(() => caches.match('/index.html')));
});
`;

/** dist/ served like Cloudflare Pages. `net.down` drops page loads; `net.worker` replaces /sw.js. */
async function pagesServer() {
  const net = { down: false, worker: null };
  const server = createServer(async (req, res) => {
    const { pathname } = new URL(req.url, 'http://localhost');
    if (net.down && pathname === '/') { req.socket.destroy(); return; }
    if (pathname === '/index.html') { res.writeHead(308, { Location: '/' }).end(); return; }
    if (pathname.startsWith('/api/')) { res.writeHead(401, { 'Content-Type': 'application/json' }).end('{}'); return; }
    const file = pathname === '/' ? 'index.html' : normalize(pathname).slice(1);
    try {
      const body = pathname === '/sw.js' && net.worker ? net.worker : await readFile(join(DIST, file));
      res.writeHead(200, { 'Content-Type': TYPES[extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-cache' }).end(body);
    } catch { res.writeHead(404).end(); }
  });
  await new Promise((resolve) => { server.listen(0, 'localhost', resolve); });
  const close = () => { server.closeAllConnections(); server.close(); };
  return { url: `http://localhost:${server.address().port}/`, net, close };
}

const controlled = (page) => page.waitForFunction(() => navigator.serviceWorker.controller
  && navigator.serviceWorker.controller.state === 'activated');
const opened = (page) => expect(page.locator('#root > *').first()).toBeVisible();

test('the app opens from the cache when the network fails', async ({ page }) => {
  const site = await pagesServer();
  try {
    await page.goto(site.url);
    await controlled(page);
    site.net.down = true;
    await page.goto(`${site.url}?again`);
    await opened(page);
  } finally { site.close(); }
});

test('a phone holding the broken cached page recovers by itself', async ({ page }) => {
  const site = await pagesServer();
  try {
    site.net.worker = BROKEN_WORKER;
    await page.goto(site.url);
    await controlled(page);
    site.net.down = true;
    await expect(page.goto(`${site.url}?stuck`)).rejects.toThrow();

    // The fix is deployed. The person just tries again: nothing to clear.
    site.net.worker = null;
    site.net.down = false;
    const again = await page.context().newPage(); // the first one is still showing the error
    await again.goto(`${site.url}?retry`);
    // Trying again makes the browser fetch the new worker, which replaces the broken cache.
    await expect.poll(() => again.evaluate(async () => {
      const names = await caches.keys();
      return names.length === 1 && names[0] !== 'financeos-old';
    }), { timeout: 20_000 }).toBe(true);
    await controlled(again);
    site.net.down = true;
    await again.goto(`${site.url}?offline`);
    await opened(again);
  } finally { site.close(); }
});
