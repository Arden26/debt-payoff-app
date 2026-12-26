/**
 * Settings → Banks: connect SimpleFIN Bridge with a setup token, see its banks, and see a Plaid
 * bank that quietly stopped sending data flagged with a Reconnect button. Every style.
 */
import { test, expect, openApp, STYLES, SCENARIOS, unfold } from './fixtures.js';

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
    await unfold(page, 'Banks');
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
  // The sync itself stays unanswered: a mocked "ok" would clear the warning.
  await openApp(page, { data, route: 'settings', hang: ['plaid'], account: { sessionId: 'e2e-session', email: 'tester@example.com', username: 'tester', admin: true, plaid: true, ai: true } });
  await expect(page.getByText('hasn’t sent new transactions since Dec 7')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Reconnect' })).toBeVisible();
  expect(errors).toEqual([]);
});

const TELLER_ACCOUNT = { sessionId: 'e2e-session', email: 'friend@example.com', username: 'friend', admin: false, plaid: false, teller: true, ai: true };

async function mockTeller(page, { remaining = 97 } = {}) {
  const calls = [];
  // Teller's Connect window, faked: logging in succeeds straight away.
  await page.addInitScript(() => {
    window.TellerConnect = {
      setup: (opts) => ({
        open: () => { window.__tellerOpts = { applicationId: opts.applicationId, environment: opts.environment, enrollmentId: opts.enrollmentId || null }; setTimeout(() => opts.onSuccess({ accessToken: 'token_e2e', user: { id: 'usr_1' }, enrollment: { id: 'enr_1', institution: { name: 'Chase' } } }), 50); },
      }),
    };
  });
  await page.route('**/api/teller', async (route) => {
    const body = route.request().postDataJSON();
    calls.push(body);
    const json = (b, status = 200) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(b) });
    if (body.action === 'config') return json({ applicationId: 'app_e2e', environment: 'development', cap: 100, used: 100 - remaining, remaining });
    if (body.action === 'save') return json({ linkId: 'abcdef123456', institution: 'Chase', enrollmentId: 'enr_1' });
    if (body.action === 'sync') {
      return json({
        added: [{ id: 'tl_tx1', accountId: 'tl_acc', accountType: 'depository', amount: 18.75, date: '2026-12-06', name: 'Blue Bottle', pending: false, category: 'FOOD_AND_DRINK', detailed: null, details: {} }],
        modified: [], removed: [],
        accounts: [{ id: 'tl_acc', name: 'Total Checking', shortName: 'Total Checking', mask: '9876', type: 'depository', balance: 1234.56, institution: 'Chase' }],
      });
    }
    return json({ ok: true });
  });
  return calls;
}

for (const style of STYLES) {
  test(`${style}: any user connects a bank through Teller with one tap`, async ({ page, errors, isMobile }) => {
    if (isMobile) await page.setViewportSize({ width: 320, height: 800 });
    const { saves } = await openApp(page, { style, scenario: 'empty', route: 'settings', account: TELLER_ACCOUNT });
    const calls = await mockTeller(page);
    // Routes were added after the app opened: open Settings again so config is asked through them.
    await page.waitForLoadState('networkidle'); // Safari reports a request cut off by the reload as an error
    await page.reload();
    await unfold(page, 'Banks');
    const connect = page.getByRole('button', { name: 'Connect a bank' });
    await connect.scrollIntoViewIfNeeded();
    await connect.click();
    await expect(page.getByText('Total Checking ••9876')).toBeVisible();
    expect(await page.evaluate(() => window.__tellerOpts)).toEqual({ applicationId: 'app_e2e', environment: 'development', enrollmentId: null });
    expect(calls.find((c) => c.action === 'save')).toMatchObject({ accessToken: 'token_e2e', enrollmentId: 'enr_1', institution: 'Chase' });
    await expect.poll(() => saves.some((s) => (s.transactions || []).some((t) => t.bankTxnId === 'tl_tx1'))).toBe(true);
    await expect.poll(() => saves.at(-1)?.bankLinks?.[0]).toMatchObject({ provider: 'teller', enrollmentId: 'enr_1' });
    // No Plaid for this account, and SimpleFIN stays out of the way.
    await expect(page.getByRole('button', { name: 'Connect with Plaid' })).toHaveCount(0);
    await expect(page.getByLabel('SimpleFIN setup token')).toHaveCount(0);
    expect(await sideways(page)).toEqual([]);
    expect(errors).toEqual([]);
  });
}

test('Connect hides when the free Teller connections are used up', async ({ page, errors }) => {
  await openApp(page, { scenario: 'empty', route: 'settings', account: TELLER_ACCOUNT });
  await mockTeller(page, { remaining: 0 });
  await page.waitForLoadState('networkidle'); // Safari reports a request cut off by the reload as an error
  await page.reload();
  await unfold(page, 'Banks');
  await expect(page.getByTestId('teller-full')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Connect a bank' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Import a CSV' })).toBeVisible();
  expect(errors).toEqual([]);
});

test('Connect with Plaid hides when the Plaid plan is full', async ({ page, errors }) => {
  await openApp(page, { scenario: 'empty', route: 'settings', account: { ...TELLER_ACCOUNT, admin: true, plaid: true, teller: false } });
  await page.route('**/api/plaid', (r) => r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ cap: 10, used: 10, remaining: 0 }) }));
  await page.waitForLoadState('networkidle'); // Safari reports a request cut off by the reload as an error
  await page.reload();
  await unfold(page, 'Banks');
  await expect(page.getByTestId('plaid-full')).toContainText('All 10 Plaid connections');
  await expect(page.getByRole('button', { name: 'Connect a bank' })).toHaveCount(0);
  expect(errors).toEqual([]);
});
