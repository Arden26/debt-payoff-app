/**
 * FinanceOS inside Trailhead's frame (public/_headers, src/lib/embedded.js).
 * A small server answers for the real addresses over HTTPS (the browser reaches it as its proxy),
 * so the browser itself applies our headers and the sign-in cookie, as it would live:
 * - only https://trailhead.spotterlink.app may show the app, and only on financeos.spotterlink.app;
 * - signing in there works and survives a reload, with the cookie exactly as the server sets it;
 * - the admin panel and account security never render in the frame.
 */
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createReadStream, existsSync, mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs';
import http from 'node:http';
import https from 'node:https';
import net from 'node:net';
import { tmpdir } from 'node:os';
import { extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';
import { test, expect, ACCOUNT, SCENARIOS } from './fixtures.js';
import { headersFor } from './headers.js';
import { CHANGELOG } from '../src/data/changelog.js';
import { sessionCookie } from '../server/auth.js';

const APP = 'https://financeos.spotterlink.app';
const HUB = 'https://trailhead.spotterlink.app';
const OLD = 'https://debt-payoff-app.pages.dev';
const DIST = fileURLToPath(new URL('../dist', import.meta.url));
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png', '.json': 'application/json', '.woff2': 'font/woff2' };
const TOKEN = 'e'.repeat(64);

let web; let proxy; let dir; let asked; // asked: app pages the browser requested

const isApp = (host) => host === new URL(APP).host || host.endsWith(new URL(OLD).host);

function answer(req, res) {
  const url = new URL(req.url, `https://${req.headers.host}`);
  // Not signed in to Trailhead: its small page in the frame takes the whole tab to its sign-in, which
  // then opens the app again with the same request.
  if (url.origin === HUB && url.pathname === '/login') {
    res.writeHead(200, { 'Content-Type': 'text/html', 'Set-Cookie': 'hub=1; Path=/; Secure; HttpOnly; SameSite=Lax' });
    res.end(`<!doctype html><a href="/?show=${encodeURIComponent(url.searchParams.get('next'))}">Sign in to the hub</a>`);
    return;
  }
  if (url.origin === HUB && url.pathname === '/oauth/authorize' && url.searchParams.get('prompt') === 'login' && !(req.headers.cookie || '').includes('hub=1')) {
    asked.push('detour');
    res.writeHead(200, { 'Content-Type': 'text/html' });
    res.end(`<!doctype html><script>window.top.location.href = '/login?next=' + encodeURIComponent(location.href)</script>`);
    return;
  }
  if (url.origin === HUB && url.pathname === '/oauth/authorize') { // already signed in there: straight back
    asked.push('authorize');
    res.writeHead(302, { Location: `${APP}/api/auth/trailhead/callback?code=c&state=${url.searchParams.get('prompt') === 'login' ? 'reset' : 's'}`, 'Content-Security-Policy': "frame-ancestors 'none'" });
    res.end();
    return;
  }
  if (!isApp(url.host)) { // Trailhead, or someone else: a page that frames whatever ?show= says
    res.setHeader('Content-Type', 'text/html');
    res.end(`<!doctype html><title>Hub</title><iframe id="app" src="${url.searchParams.get('show').replaceAll('"', '&quot;')}" style="width:100%;height:90vh;border:0"></iframe>`);
    return;
  }
  const signedIn = (req.headers.cookie || '').includes(TOKEN);
  const json = (body, status = 200, headers = {}) => { res.writeHead(status, { 'Content-Type': 'application/json', ...headers }); res.end(JSON.stringify(body)); };
  if (url.pathname.startsWith('/api/')) {
    if (url.pathname === '/api/auth/login') return json({ account: { ...ACCOUNT, admin: true, role: 'admin' } }, 200, { 'Set-Cookie': sessionCookie(TOKEN) });
    if (url.pathname === '/api/auth/trailhead/start') { res.writeHead(303, { Location: `${HUB}/oauth/authorize?state=s${url.searchParams.get('for') === 'reset' ? '&prompt=login' : ''}`, 'Set-Cookie': `fos_th=${TOKEN.replaceAll('e', 'f')}; Path=/api/auth; HttpOnly; Secure; SameSite=Lax` }); return res.end(); }
    if (url.pathname === '/api/auth/trailhead/callback') {
      const ours = (req.headers.cookie || '').includes('fos_th=');
      res.writeHead(303, { Location: `/?trailhead=${!ours ? 'expired' : url.searchParams.get('state') === 'reset' ? 'reset' : 'in'}#/dashboard`, ...(ours && url.searchParams.get('state') !== 'reset' ? { 'Set-Cookie': sessionCookie(TOKEN) } : {}) });
      return res.end();
    }
    if (!signedIn) return json({ error: 'auth', trailhead: true }, 401);
    if (url.pathname === '/api/auth/me') return json({ account: { ...ACCOUNT, admin: true, role: 'admin' } });
    if (url.pathname === '/api/admin') return json({ error: 'unavailable' }, 503); // its numbers aren't what's tested here
    if (url.pathname === '/api/load') return json({ data: { ...SCENARIOS.full(), updatedAt: Date.now() } });
    return json({ ok: true });
  }
  for (const [k, v] of Object.entries(headersFor(url.href))) res.setHeader(k, v);
  const file = join(DIST, normalize(url.pathname === '/' ? '/index.html' : url.pathname));
  if (!file.startsWith(DIST) || !existsSync(file) || !statSync(file).isFile()) { res.statusCode = 404; return res.end(); }
  if (url.pathname === '/') asked.push(url.origin);
  res.setHeader('Content-Type', TYPES[extname(file)] || 'application/octet-stream');
  return createReadStream(file).pipe(res);
}

const listen = (server) => new Promise((done) => { server.listen(0, '127.0.0.1', () => done(server.address().port)); });

test.beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), 'financeos-frame-'));
  execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '2', '-subj', '/CN=localhost', '-keyout', join(dir, 'key'), '-out', join(dir, 'cert')], { stdio: 'ignore' });
  web = https.createServer({ key: readFileSync(join(dir, 'key')), cert: readFileSync(join(dir, 'cert')) }, answer);
  const port = await listen(web);
  // Every address the browser asks for ends up at the server above: nothing goes to the internet.
  proxy = http.createServer((req, res) => { res.statusCode = 502; res.end(); });
  proxy.on('connect', (req, socket, head) => {
    const up = net.connect(port, '127.0.0.1', () => { socket.write('HTTP/1.1 200 OK\r\n\r\n'); up.write(head); up.pipe(socket).pipe(up); });
    up.on('error', () => socket.destroy());
    socket.on('error', () => up.destroy());
  });
  await listen(proxy);
});

test.afterAll(() => {
  web?.closeAllConnections(); web?.close();
  proxy?.closeAllConnections(); proxy?.close();
  if (dir) rmSync(dir, { recursive: true, force: true });
});

const it = test.extend({
  hub: async ({ browser }, use) => {
    asked = [];
    const context = await browser.newContext({ ignoreHTTPSErrors: true, proxy: { server: `http://127.0.0.1:${proxy.address().port}` } });
    await context.addInitScript((v) => {
      try { localStorage.setItem('financeos-seen-version', v); localStorage.setItem('financeos-holiday-greeted', 'hanukkah:2026'); } catch { /* a refused frame has no storage */ }
    }, CHANGELOG[0].version);
    const page = await context.newPage();
    await use({
      page,
      context,
      show: async (from, what) => { await page.goto(`${from}/?show=${encodeURIComponent(what)}`); return page.frameLocator('#app'); },
    });
    await context.close();
  },
});

async function signIn(app) {
  await app.getByLabel('Email or username').fill('tester');
  await app.getByLabel('Password', { exact: true }).fill('a-long-password');
  await app.getByRole('button', { name: 'Sign in', exact: true }).click();
  await app.locator('[aria-label="Add transaction"]').first().waitFor({ state: 'attached' });
}

test('only the frame rule differs between the two addresses', () => {
  const app = headersFor(`${APP}/`);
  const old = headersFor(`${OLD}/`);
  expect(old['content-security-policy']).toContain("frame-ancestors 'none'");
  expect(app['content-security-policy']).toBe(old['content-security-policy'].replace("frame-ancestors 'none'", `frame-ancestors 'self' ${HUB}`));
  expect(old['x-frame-options']).toBe('DENY');
  expect({ ...app, 'x-frame-options': 'DENY', 'content-security-policy': '' }).toEqual({ ...old, 'content-security-policy': '' });
  // Previews, and names made to look like ours, get the strict rule.
  for (const host of ['abc123.debt-payoff-app.pages.dev', 'x.financeos.spotterlink.app', 'xfinanceos.spotterlink.app', 'financeos.spotterlink.app.example']) {
    expect(headersFor(`https://${host}/`), host).toEqual(old);
  }
});

it('signing in inside Trailhead works, and lasts', async ({ hub }) => {
  let app = await hub.show(HUB, `${APP}/`);
  await signIn(app);
  const [cookie] = (await hub.context.cookies(APP)).filter((c) => c.value === TOKEN);
  expect(cookie).toMatchObject({ sameSite: 'Lax', secure: true, httpOnly: true });
  await hub.page.reload();
  app = hub.page.frameLocator('#app');
  await app.locator('[aria-label="Add transaction"]').first().waitFor({ state: 'attached' });
  await expect(app.getByLabel('Email or username')).toHaveCount(0);
});

for (const [name, from, what] of [
  ['another site', 'https://evil.example', `${APP}/`],
  ['another app on the same domain', 'https://workflow.spotterlink.app', `${APP}/`],
  ['a look-alike name', 'https://trailhead.spotterlink.app.evil.example', `${APP}/`],
  ['Trailhead on another port', 'https://trailhead.spotterlink.app:8443', `${APP}/`],
  ['another site around Trailhead', 'https://evil.example', `${HUB}/?show=${encodeURIComponent(`${APP}/`)}`],
  ['Trailhead, on the pages.dev address', HUB, `${OLD}/`],
  ['Trailhead, on a preview address', HUB, 'https://abc123.debt-payoff-app.pages.dev/'],
]) {
  it(`refused: ${name}`, async ({ hub }) => {
    await hub.show(from, what);
    const target = what.startsWith(HUB) ? `${APP}/` : what;
    await expect.poll(() => asked).toContain(new URL(target).origin); // it was asked for...
    await hub.page.waitForTimeout(1000);
    for (const frame of hub.page.frames()) expect(await frame.locator('#root').count()).toBe(0); // ...and not shown
  });
}

it('admin and account security open in their own tab instead', async ({ hub }) => {
  const app = await hub.show(HUB, `${APP}/#/settings`);
  await signIn(app);
  await expect(app.getByRole('heading', { name: 'Settings', exact: true })).toBeVisible();
  for (const title of ['Password & security', 'Admin panel', 'Backup & sync', 'Payment reminders', 'Banks, bank emails and other connections']) {
    await expect(app.getByRole('link', { name: title })).toHaveAttribute('target', '_blank');
    await expect(app.getByRole('button', { name: title })).toHaveCount(0);
  }
  await expect(app.getByText('Username @tester')).toHaveCount(0);
  // The owner's page asked for by its address: still only the way out.
  const inner = hub.page.frames().find((f) => f.url().startsWith(APP));
  await inner.evaluate(() => { window.location.hash = '/admin'; });
  await expect(app.getByRole('heading', { name: 'Settings', exact: true })).toHaveCount(0);
  const [tab] = await Promise.all([hub.context.waitForEvent('page'), app.getByRole('link', { name: 'Admin panel' }).click()]);
  // Its own tab is already signed in and has the real thing.
  await expect(tab).toHaveURL(`${APP}/#/admin`);
  await tab.locator('[aria-label="Add transaction"]').first().waitFor({ state: 'attached' }); // started up
  await expect(tab.getByRole('link', { name: 'Admin panel' })).toHaveCount(0);
  await tab.evaluate(() => { window.location.hash = '/settings'; });
  await expect(tab.getByRole('button', { name: /Password & security/ })).toBeVisible();
});

it('Sign in with Trailhead stays in the frame, with no new window', async ({ hub }) => {
  const app = await hub.show(HUB, `${APP}/`);
  let opened = 0;
  hub.context.on('page', () => { opened += 1; });
  await expect(app.getByRole('link', { name: 'What is Trailhead?' })).toHaveAttribute('target', '_top');
  await app.getByRole('button', { name: 'Sign in with Trailhead' }).click();
  // Out to Trailhead and back in the same frame, and the session cookie set on the way works there.
  await app.locator('[aria-label="Add transaction"]').first().waitFor({ state: 'attached' });
  expect(asked.filter((x) => x === 'authorize')).toHaveLength(1);
  expect(opened).toBe(0);
});

it('forgot password survives Trailhead taking the whole tab to sign in', async ({ hub }) => {
  let app = await hub.show(HUB, `${APP}/`);
  await app.getByRole('button', { name: 'Forgot password?' }).click();
  await app.getByRole('button', { name: 'Sign in with Trailhead' }).click();
  await hub.page.waitForURL(`${HUB}/login?**`);
  await hub.page.getByRole('link', { name: 'Sign in to the hub' }).click();
  // The app is in a new frame now, and the cookie from before the trip still carries it.
  app = hub.page.frameLocator('#app');
  await expect(app.getByRole('heading', { name: 'Choose a new password' })).toBeVisible();
  expect(asked).toContain('detour');
});

it("Trailhead's helper: tells it our colour in every look, keeps our pages out of its history", async ({ hub }) => {
  // The exact copy we checked. A new version from Trailhead has to be read again before it goes in.
  expect(createHash('sha256').update(readFileSync(join(DIST, 'trailhead-embed.js'))).digest('hex')).toBe('100c174d975c32821a6d9f37b899dd5a9eae6922a730a446aa211e8892df1a24');
  await hub.page.addInitScript(() => {
    window.heard = [];
    window.addEventListener('message', (e) => window.heard.push({ from: e.origin, data: e.data }));
  });
  const app = await hub.show(HUB, `${APP}/`);
  await signIn(app);
  await expect(app.locator('html')).toHaveClass(/in-trailhead/);
  const frame = () => hub.page.frames().find((f) => f.url().startsWith(APP));
  for (const [style, mode] of [['aura', 'light'], ['aura', 'dark'], ['pulse', 'light'], ['pulse', 'dark']]) {
    await frame().evaluate(([s, m]) => { localStorage.setItem('financeos_style', s); localStorage.setItem('financeos_theme', m); }, [style, mode]);
    await hub.page.reload();
    await app.locator('[aria-label="Add transaction"]').first().waitFor({ state: 'attached' });
    const color = await frame().evaluate(() => `rgb(${getComputedStyle(document.documentElement).getPropertyValue('--background').trim().split(' ').join(', ')})`);
    const heard = () => hub.page.evaluate(() => window.heard);
    await expect.poll(async () => (await heard()).at(-1)?.data).toEqual({ type: 'trailhead:color', color });
    // A colour is all it ever says, and only the app says it.
    for (const m of await heard()) expect(m).toEqual({ from: APP, data: { type: 'trailhead:color', color: expect.stringMatching(/^rgb\(\d+, \d+, \d+\)$/) } });
  }
  // Back inside the app goes to the app's last page.
  await frame().evaluate(() => { window.location.hash = '/settings'; });
  await expect(app.getByRole('heading', { name: 'Settings', exact: true })).toBeVisible();
  await frame().evaluate(() => { window.history.back(); });
  await expect(app.getByRole('heading', { name: 'Settings', exact: true })).toHaveCount(0);
});

it("Trailhead's helper does nothing in the app's own tab", async ({ hub }) => {
  await hub.page.addInitScript(() => { window.realPush = window.history.pushState; });
  await hub.page.goto(`${APP}/`);
  await expect(hub.page.getByLabel('Email or username')).toBeVisible();
  await expect(hub.page.locator('html')).not.toHaveClass(/in-trailhead/);
  expect(await hub.page.evaluate(() => window.history.pushState === window.realPush && !Object.hasOwn(window.history, 'back'))).toBe(true);
});

it('the top bar gets the right colour even when the styles arrive late', async ({ hub }) => {
  await hub.page.addInitScript(() => { try { localStorage.setItem('financeos_theme', 'light'); } catch { /* no storage yet */ } });
  await hub.page.route('**/assets/*.css', async (route) => { await new Promise((r) => { setTimeout(r, 600); }); await route.continue(); });
  await hub.page.goto(`${APP}/`);
  await expect(hub.page.getByLabel('Email or username')).toBeVisible();
  await expect(hub.page.locator('meta[name="theme-color"]')).toHaveAttribute('content', 'rgb(245,243,250)');
});
