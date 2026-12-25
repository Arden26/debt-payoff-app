/**
 * When the cloud can't be reached, say why: "Offline" only when the device has no connection,
 * and a server message when the server is the problem (500s, the preview's 503). Either way the
 * changes stay on this device and the save is retried on its own.
 */
import { test, expect, openApp } from './fixtures.js';

// Sync messages are notices: a short title, then the detail.
// The short message, or the staying banner that takes its place after 5 s (a slow machine can miss the first).
const OFFLINE = /Offline\.\s*Changes are kept on this device|saved when the connection comes back/;
const SERVER = /Can’t reach the FinanceOS server right now|The server isn’t responding, so we’ll keep trying/;
const notice = (page, text) => page.locator('.nt', { hasText: text });

async function addCoffee(page) {
  await page.getByRole('button', { name: 'Add transaction' }).first().click();
  const sheet = page.getByRole('dialog', { name: 'Add a transaction' });
  for (const k of '4') await sheet.getByRole('button', { name: k, exact: true }).click();
  await sheet.getByLabel('Description').fill('Coffee beans');
  await sheet.getByRole('button', { name: 'Add money out' }).click();
  await expect(sheet).toBeHidden({ timeout: 5_000 });
}

test('a save that gets a 500 says the server is unavailable, not Offline, and retries on its own', async ({ page, errors }) => {
  const { saves } = await openApp(page);
  let failing = true;
  await page.route('**/api/save', (route) => (failing
    ? route.fulfill({ status: 500, contentType: 'application/json', body: '{"error":"boom"}' })
    : route.fallback()));
  await addCoffee(page);
  await expect(notice(page, SERVER)).toBeVisible();
  await expect(notice(page, OFFLINE)).toHaveCount(0);
  await expect(page.getByLabel('Sync: Server unavailable').first()).toBeAttached();

  // The server comes back: the waiting change is saved without the user doing anything.
  failing = false;
  await page.clock.fastForward(31_000);
  await expect.poll(() => saves.some((s) => s.transactions.some((t) => t.name === 'Coffee beans')), { timeout: 10_000 }).toBe(true);
  await expect(notice(page, /Saved\.\s*Your changes are in the cloud again\./)).toBeVisible();
  expect(errors).toEqual([]);
});

test('a load that gets 503 (DB not configured) does not say Offline', async ({ page, errors }) => {
  await openApp(page);
  await page.route('**/api/load', (route) => route.fulfill({ status: 503, contentType: 'application/json', body: '{"error":"DB not configured"}' }));
  await page.waitForLoadState('networkidle'); // the pages fetched in the background (WebKit gotcha)
  await page.reload();
  await expect(notice(page, SERVER)).toBeVisible();
  await expect(notice(page, OFFLINE)).toHaveCount(0);
  expect(errors).toEqual([]);
});

test('with no connection it still says Offline, and saves when the connection is back', async ({ page, context, errors }) => {
  const { saves } = await openApp(page);
  // Mocked routes still answer while offline, so drop the request the way a lost connection does.
  let offline = true;
  await page.route('**/api/save', (route) => (offline ? route.abort('internetdisconnected') : route.fallback()));
  await context.setOffline(true);
  await addCoffee(page);
  await expect(notice(page, OFFLINE)).toBeVisible();
  await expect(notice(page, SERVER)).toHaveCount(0);
  offline = false;
  await context.setOffline(false);
  await expect.poll(() => saves.some((s) => s.transactions.some((t) => t.name === 'Coffee beans')), { timeout: 10_000 }).toBe(true);
  await expect(notice(page, 'Back online and saved.')).toBeVisible();
  expect(errors.filter((e) => !/ERR_INTERNET_DISCONNECTED|Failed to fetch/.test(e))).toEqual([]);
});
