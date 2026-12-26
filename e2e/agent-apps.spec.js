import { expect } from '@playwright/test';
import { test, openApp, unfold } from './fixtures.js';

/** Settings → Agent apps. The connector itself is tested in workers/mcp and agentApps.test.js. */

const TICKET = 'a'.repeat(64);
const DAY = 86400000;

async function agentsApi(page, { apps = [], allowed = true } = {}) {
  const calls = [];
  await page.route('**/api/agents', (route) => {
    const req = route.request();
    if (req.method() === 'GET') return route.fulfill({ json: { allowed, apps } });
    const body = req.postDataJSON();
    calls.push(body);
    if (body.action === 'link') return route.fulfill({ json: { ticket: TICKET } });
    apps = apps.filter((a) => a.id !== body.id);
    return route.fulfill({ json: { ok: true, apps } });
  });
  return calls;
}

/** Open Settings with /api/agents faked (after openApp: its catch-all route is registered first). */
async function openSettings(page, opts) {
  await openApp(page);
  const calls = await agentsApi(page, opts);
  await page.evaluate(() => { location.hash = '#/settings'; });
  return calls;
}

test('Connect Claude and Connect Muse are one tap, with the sign-in already carried along', async ({ page, context, errors }) => {
  await context.route('https://financeos-mcp.spotterlink.app/**', (route) => route.fulfill({ contentType: 'text/html', body: 'ok' }));
  await openSettings(page);
  await unfold(page, 'Agent apps');
  const card = page.getByTestId('agent-apps');
  const claude = card.getByRole('link', { name: 'Connect Claude' });
  await expect(claude).toHaveAttribute('href', `https://financeos-mcp.spotterlink.app/start?to=claude&ticket=${TICKET}`);
  await expect(card.getByRole('link', { name: 'Connect Muse' })).toHaveAttribute('href', `https://financeos-mcp.spotterlink.app/start?to=muse&ticket=${TICKET}`);
  const popup = page.waitForEvent('popup');
  await claude.click();
  await (await popup).close();
  await expect(card.getByText(/tap Add, then Connect, then Allow/)).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(1);
  expect(errors).toEqual([]);
});

test('with Claude connected, one button hands Claude Duet the bills routine', async ({ page, context, errors }) => {
  await context.route('https://claude.ai/**', (route) => route.fulfill({ contentType: 'text/html', body: 'ok' }));
  await openSettings(page, { apps: [{ id: 'app1', name: 'Claude', connectedAt: Date.now() }] });
  await unfold(page, 'Agent apps');
  await page.evaluate(() => {
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: async (t) => { window.copied = t; } } });
  });
  const button = page.getByTestId('agent-apps').getByRole('link', { name: 'Set it up in Claude Duet' });
  await expect(button).toHaveAttribute('href', 'https://claude.ai/duet');
  await button.scrollIntoViewIfNeeded();
  await page.screenshot({ path: `/tmp/agents-${test.info().project.name}.png` });
  const popup = page.waitForEvent('popup');
  await button.click();
  await (await popup).close();
  expect(await page.evaluate(() => window.copied)).toMatch(/Never pay without my yes/);
  await expect(page.getByText('Paste it in Claude Duet and send.')).toBeVisible();
  expect(errors).toEqual([]);
});

test('a connected app is listed and can be disconnected', async ({ page, errors }) => {
  const now = Date.now();
  const calls = await openSettings(page, { apps: [{ id: 'app1', name: 'Claude', connectedAt: now - 3 * DAY, lastUsed: now - DAY }] });
  await unfold(page, 'Agent apps');
  const card = page.getByTestId('agent-apps');
  await expect(card.getByText(/Last used/)).toBeVisible();
  await expect(card.getByRole('link', { name: 'Connect Claude' })).toHaveCount(0);
  await card.getByRole('button', { name: 'Disconnect Claude' }).click();
  await page.getByRole('button', { name: 'Disconnect', exact: true }).last().click();
  await expect(card.getByText(/Last used/)).toHaveCount(0);
  await expect(card.getByRole('link', { name: 'Connect Claude' })).toBeVisible();
  expect(calls).toContainEqual({ action: 'disconnect', id: 'app1' });
  expect(errors).toEqual([]);
});

test('accounts that can’t connect don’t see the section', async ({ page }) => {
  await openSettings(page, { allowed: false });
  await unfold(page, 'Apple Pay taps');
  await expect(page.getByTestId('wallet-taps')).toBeVisible();
  await expect(page.getByTestId('agent-apps')).toHaveCount(0);
});
