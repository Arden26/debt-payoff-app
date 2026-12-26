import { expect } from '@playwright/test';
import { test, openApp, NOW, unfold } from './fixtures.js';

/** Settings → Bank emails. /api/mail is faked; reading and matching are unit tested. */

async function mailApi(page) {
  let links = [];
  let items = [{ id: 'em_00000000000000000001', type: 'expense', amount: 23.1, merchant: 'Trader Joes', card: 'Chase', at: NOW.getTime() }];
  await page.route('**/api/mail', (route) => {
    const req = route.request();
    if (req.method() === 'GET') return route.fulfill({ json: { google: false, links } });
    const body = req.postDataJSON();
    if (body.action === 'connect') {
      if (body.password !== 'right') return route.fulfill({ status: 400, json: { error: 'bad_login' } });
      links = [{ address: body.email, kind: 'imap', lastSync: NOW.getTime(), error: null }];
      return route.fulfill({ json: { links } });
    }
    if (body.action === 'sync') { const out = items; items = []; return route.fulfill({ json: { links, items: out } }); }
    return route.fulfill({ json: { ok: true, links: [] } });
  });
}

test('connecting an iCloud inbox adds its bank alerts', async ({ page, errors }) => {
  await openApp(page, { route: 'settings' });
  await mailApi(page); // after openApp: its catch-all route is registered first
  // Leave and come back so the card asks again.
  await page.evaluate(() => { window.location.hash = '#/dashboard'; });
  await expect(page.getByTestId('email-alerts')).toHaveCount(0);
  await page.evaluate(() => { window.location.hash = '#/settings'; });

  await unfold(page, 'Bank emails');
  const card = page.getByTestId('email-alerts');
  await card.scrollIntoViewIfNeeded();
  await card.getByLabel('Your email address').fill('arden@icloud.com');
  await expect(card.getByRole('link', { name: 'Make one' })).toHaveAttribute('href', 'https://account.apple.com/account/manage');
  await card.getByLabel('App password').fill('wrong');
  await card.getByRole('button', { name: 'Connect' }).click();
  await expect(card.getByRole('alert')).toContainText('app password');
  await card.getByLabel('App password').fill('right');
  await card.getByRole('button', { name: 'Connect' }).click();

  await expect(card.getByText('Reading your bank alerts')).toBeVisible();
  await expect(page.getByText('Added from your email')).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(1);
  await page.screenshot({ path: `test-results/email-${test.info().project.name}.png` });
  expect(errors.filter((e) => !/status of 400/.test(e))).toEqual([]);
});
