/** New-account moments: recovery code, tour, home screen steps, the guide and "Did you pay this?". */
import { test, expect, openApp, ACCOUNT, NOW, SCENARIOS } from './fixtures.js';

test('creating an account shows the recovery code, then the tour, once', async ({ page, errors }) => {
  let signedIn = false;
  await page.clock.install({ time: NOW });
  await page.route('**/api/**', async (route) => {
    const path = new URL(route.request().url()).pathname.replace(/^\/api\//, '');
    const json = (body, status = 200) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
    if (path === 'auth/me') return signedIn ? json({ account: ACCOUNT }) : json({ error: 'auth' }, 401);
    if (path === 'auth/signup') { signedIn = true; return json({ account: ACCOUNT, recovery: 'ABCD-EFGH-JKMN-PQRS' }); }
    if (path === 'load') return json({ data: { ...SCENARIOS.empty(), updatedAt: NOW.getTime() } });
    return json({ ok: true });
  });
  await page.goto('/');
  await page.getByRole('button', { name: 'Create your account' }).click();
  await page.getByLabel('Email').fill('new@example.com');
  await page.getByLabel('Username').fill('newbie');
  await page.getByLabel('Password').fill('a-long-password');
  await page.getByRole('button', { name: 'Create account' }).click();
  await expect(page.getByTestId('recovery-code')).toHaveText('ABCD-EFGH-JKMN-PQRS');
  await page.getByRole('button', { name: 'I saved it' }).click();
  await expect(page.getByRole('dialog', { name: 'Welcome to FinanceOS' })).toBeVisible();
  await page.getByRole('dialog').getByRole('button', { name: 'Skip' }).click();
  await page.reload();
  await page.waitForLoadState('networkidle');
  await expect(page.getByRole('dialog')).toHaveCount(0);
  expect(errors).toEqual([]);
});

test('Settings has How it works, which opens pages', async ({ page, errors }) => {
  await openApp(page, { route: 'settings' });
  await page.getByRole('button', { name: /How it works/ }).click();
  const guide = page.getByRole('dialog', { name: 'How it works' });
  await guide.getByText('Debt', { exact: true }).click();
  await guide.getByRole('button', { name: 'Open Debt' }).click();
  await expect(page).toHaveURL(/#\/debt$/);
  expect(errors).toEqual([]);
});

test('a phone browser can see the home screen steps', async ({ page, isMobile }) => {
  test.skip(!isMobile, 'phones only');
  await page.route('**/api/**', (route) => route.fulfill({ status: 401, contentType: 'application/json', body: '{"error":"auth"}' }));
  await page.goto('/');
  await page.getByRole('button', { name: 'Add FinanceOS to your home screen' }).click();
  await expect(page.getByRole('dialog', { name: 'Add to your home screen' })).toContainText('Share');
});

test('a passed due date asks “Did you pay this?” and saves the answer', async ({ page, errors }) => {
  const data = SCENARIOS.empty();
  data.debts = [{ id: 'v', name: 'Visa', balance: 500, minPayment: 35, apr: 20, dueDay: NOW.getDate() > 6 ? NOW.getDate() - 5 : 25, type: 'Credit Card' }];
  const { saves } = await openApp(page, { data });
  const card = page.getByRole('region', { name: 'Did you pay this?' });
  await expect(card).toContainText('Did you pay Visa?');
  await card.getByRole('button', { name: 'Yes, log it' }).click();
  await expect(card).toHaveCount(0);
  await page.clock.runFor(5000);
  await expect.poll(() => saves.at(-1)?.debts?.[0]?.balance).toBe(465);
  expect(errors).toEqual([]);
});
