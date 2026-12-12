/**
 * Settings → Banks: connect SimpleFIN Bridge with a setup token, see its banks, and see a Plaid
 * bank that quietly stopped sending data flagged with a Reconnect button. Every style.
 */
import { test, expect, openApp, STYLES, SCENARIOS } from './fixtures.js';

const sideways = (page) => page.evaluate(() => {
  const out = [{ what: 'page', by: document.documentElement.scrollWidth - window.innerWidth }];
  for (const el of document.querySelectorAll('[data-testid="simplefin-card"], [data-testid="simplefin-card"] *')) {
    const r = el.getBoundingClientRect();
    if (r.width && (r.right > window.innerWidth + 1 || r.left < -1)) out.push({ what: `${el.tagName}.${el.className}`.slice(0, 80), by: Math.round(Math.max(r.right - window.innerWidth, -r.left)) });
  }
  return out.filter((o) => o.by > 1);
});

const SF_RESULT = {
  added: [{ id: 'sf_chk_t1', accountId: 'sf_chk', accountType: 'depository', amount: 23.45, date: '2026-12-11', name: 'Corner Market', pending: false, category: null, detailed: null, details: {} }],
  modified: [], removed: [], messages: [], needsLogin: false,
  accounts: [{ id: 'sf_chk', name: 'Everyday Checking', shortName: 'Everyday Checking', type: 'depository', balance: 812.5, institution: 'Bank of America' }],
};

async function mockSimplefin(page) {
  await page.route('**/api/simplefin', async (route) => {
    const body = route.request().postDataJSON();
    const json = (b, status = 200) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(b) });
    if (body.action === 'connect') {
      if (body.setupToken !== 'GOOD-TOKEN') return json({ error: 'token_used' }, 403);
      return json({ linkId: 'abc123abc123', institutions: ['Bank of America'], accounts: SF_RESULT.accounts, messages: [] });
    }
    if (body.action === 'sync') return json(SF_RESULT);
    return json({ ok: true });
  });
}

for (const style of STYLES) {
  test(`${style}: connect SimpleFIN Bridge with a setup token`, async ({ page, errors, isMobile }) => {
    if (isMobile) await page.setViewportSize({ width: 320, height: 800 });
    const { saves } = await openApp(page, { style, scenario: 'empty', route: 'settings' });
    await mockSimplefin(page);
    const card = page.getByTestId('simplefin-card');
    await card.scrollIntoViewIfNeeded();
    await expect(card.getByText('Connect with SimpleFIN Bridge')).toBeVisible();
    expect(await sideways(page)).toEqual([]);

    await card.getByLabel('SimpleFIN setup token').fill('USED-TOKEN');
    await card.getByRole('button', { name: 'Connect' }).click();
    await expect(page.getByRole('alert').filter({ hasText: 'already used' })).toBeVisible();

    await card.getByLabel('SimpleFIN setup token').fill('GOOD-TOKEN');
    await card.getByRole('button', { name: 'Connect' }).click();
    await expect(card.getByText('SimpleFIN · Bank of America')).toBeVisible();
    await expect(card.getByText('Everyday Checking')).toBeVisible();
    await expect.poll(() => saves.some((s) => (s.transactions || []).some((t) => t.name === 'Corner Market' && t.bankTxnId === 'sf_chk_t1')), { timeout: 10_000 }).toBe(true);
    await expect.poll(() => saves.at(-1)?.bankLinks?.[0]?.provider).toBe('simplefin');
    expect(await sideways(page)).toEqual([]);
    expect(errors).toEqual([]);
  });
}

test('a Plaid bank that stopped sending data shows Reconnect', async ({ page, errors }) => {
  const data = SCENARIOS.empty();
  data.bankLinks = [{
    itemId: 'item-boa', institution: 'Bank of America', accounts: [], cursor: 'c', lastSync: Date.now(), status: 'stale',
    error: 'Bank of America hasn’t sent new transactions since Dec 7. Reconnect to get it syncing again.', ignoredAccounts: [],
  }];
  await openApp(page, { data, route: 'settings', account: { sessionId: 'e2e-session', email: 'tester@example.com', username: 'tester', admin: true, plaid: true, ai: true } });
  await expect(page.getByText('hasn’t sent new transactions since Dec 7')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Reconnect' })).toBeVisible();
  expect(errors).toEqual([]);
});
