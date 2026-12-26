import { expect } from '@playwright/test';
import { test, openApp, SCENARIOS, NOW, unfold } from './fixtures.js';

/**
 * Apple Pay taps (Settings → Apple Pay taps). The iPhone Shortcut and its automation can't run
 * in a browser, so /api/wallet is faked here; the server, matching and shortcut file are unit
 * tested (src/utils/__tests__/walletTaps.test.js).
 */

const KEY = 'a'.repeat(64);

async function walletApi(page, { taps = [], on = false } = {}) {
  const calls = [];
  const state = { on, lastUsed: null, lastSkipped: null };
  await page.route('**/api/wallet', (route) => {
    const req = route.request();
    if (req.method() === 'GET') {
      const out = { ...state, taps };
      taps = [];
      return route.fulfill({ json: out });
    }
    const body = req.postDataJSON();
    calls.push(body);
    if (body.action === 'key') { state.on = true; return route.fulfill({ json: { key: KEY } }); }
    return route.fulfill({ json: { ok: true } });
  });
  return calls;
}

/** The signed shortcut file (only the Mac mini release makes the real one). */
const shortcutFile = (page) => page.route('**/shortcuts/FinanceOS-Tap.shortcut', (route) => route.fulfill({ status: 200, contentType: 'application/octet-stream', body: 'bplist00' }));

const sideways = (page) => page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);

test('setting up Apple Pay taps makes a key and walks through the two iPhone steps', async ({ page, errors }) => {
  await shortcutFile(page);
  await openApp(page, { route: 'settings' });
  const calls = await walletApi(page); // after openApp: its catch-all route is registered first

  await unfold(page, 'Apple Pay taps');
  const card = page.getByTestId('wallet-taps');
  await card.scrollIntoViewIfNeeded();
  await expect(card.getByText('Log every tap on its own')).toBeVisible();
  await card.getByRole('button', { name: 'Set it up on this iPhone' }).click();

  await expect(card.getByText('Almost there')).toBeVisible();
  await expect(card.getByText(KEY)).toBeVisible();
  await expect(card.getByRole('link', { name: 'Add FinanceOS Tap' })).toHaveAttribute('href', '/shortcuts/FinanceOS-Tap.shortcut');
  await expect(card.getByText(/Automation, \+, Transaction/)).toBeVisible();
  expect(calls.some((c) => c.action === 'key')).toBe(true);
  expect(await sideways(page)).toBeLessThanOrEqual(1);

  await card.getByRole('button', { name: 'Turn off' }).click();
  await expect(card.getByText('Log every tap on its own')).toBeVisible();
  expect(calls.some((c) => c.action === 'off')).toBe(true);
  expect(errors).toEqual([]);
});

test('taps waiting on the server are added when the app opens, and claimed', async ({ page, errors }) => {
  const data = SCENARIOS.full();
  data.settings = { ...data.settings, walletTaps: { on: true, since: NOW.getTime() } };
  const tap = { id: 'wt_0123456789abcdef0123', amount: 6.75, merchant: 'Blue Bottle', card: 'Apple Card', at: NOW.getTime() - 60_000 };
  const { saves } = await openApp(page, { data, route: 'transactions' });
  const calls = await walletApi(page, { taps: [tap], on: true });
  // Coming back to the app a while later brings in what the shortcut sent meanwhile.
  await page.clock.fastForward(30_000);
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));

  await expect(page.getByText('Apple Pay tap logged')).toBeVisible();
  await expect.poll(() => calls.some((c) => c.action === 'claim' && c.ids.includes(tap.id))).toBe(true);
  await expect.poll(() => saves.some((s) => s.transactions?.some((t) => t.walletTapId === tap.id && t.amount === 6.75))).toBe(true);
  await expect(page.getByText('Blue Bottle').first()).toBeVisible();
  expect(errors).toEqual([]);
});
