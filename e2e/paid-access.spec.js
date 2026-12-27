/**
 * Paid features (cloud AI, Plaid, the assistant): the owner switches them on per person in the
 * admin panel, and people don't see what's off. The server side is in adminPanel.test.js.
 */
import { test, expect, openApp, mockApi, ACCOUNT } from './fixtures.js';

const person = (email, username, role = 'user') => ({
  email, username, role, created_at: 1, last_login: null, logins: 0, last_active: null, uses_30d: 0, days_30d: 0,
});

test('the owner chooses each person’s features', async ({ page, errors }) => {
  const calls = [];
  let access = [];
  await mockApi(page, {}, { account: { ...ACCOUNT, admin: true } });
  await page.route('**/api/admin', async (route) => {
    if (route.request().method() === 'GET') {
      return route.fulfill({ json: {
        totals: { accounts: 2, signups30: 0, logins30: 0, active7: 0, newFeedback: 0 }, days: ['2026-12-07'], series: { signups: [0], logins: [0], active: [0] },
        features: [], accounts: [person('tester@example.com', 'tester', 'admin'), person('a.very.long.address.indeed@example-company.com', 'friend')],
        invites: [], inviteLinks: [], access, feedback: [], safety: {}, requests: [],
      } });
    }
    const body = route.request().postDataJSON();
    calls.push(body);
    access = body.on ? [{ email: body.email, features: [body.feature], locked: [] }] : [];
    return route.fulfill({ json: { ok: true } });
  });
  await page.goto('/#/admin');
  await page.getByRole('tab', { name: 'People' }).or(page.getByRole('button', { name: 'People' })).first().click();
  const card = page.getByTestId('paid-access');
  const rows = card.getByRole('listitem');
  await expect(rows).toHaveCount(1); // the owner isn't listed: they always have everything
  const plaid = card.getByRole('switch', { name: /Plaid banks for a\.very/ });
  await expect(plaid).not.toBeChecked();
  await plaid.click();
  await expect(plaid).toBeChecked();
  await card.getByLabel('Email to choose features for').fill('Soon@Example.com');
  await card.getByRole('button', { name: 'Add person' }).click();
  await expect(rows).toHaveCount(2);
  await expect(card).toContainText('No account yet');
  expect(calls).toEqual([{ action: 'access', email: 'a.very.long.address.indeed@example-company.com', feature: 'plaid', on: true }]);
  if (process.env.SHOT) await card.screenshot({ path: `${process.env.SHOT}/admin-paid-features.png` });
  expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
  expect(errors).toEqual([]);
});

test('without cloud AI there is no photo button, and no gap where it was', async ({ page, errors }) => {
  await openApp(page, { account: { ...ACCOUNT, cloud: false } });
  await page.getByRole('button', { name: 'Assistant' }).first().click();
  const sheet = page.getByRole('dialog', { name: 'Assistant' });
  await expect(sheet.getByPlaceholder('Ask about your money…')).toBeVisible();
  await expect(sheet.getByRole('button', { name: 'Add a photo' })).toHaveCount(0);
  await expect(sheet).not.toContainText('photo of a receipt');
  if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}/assistant-no-cloud.png` });
  expect(errors).toEqual([]);
});
