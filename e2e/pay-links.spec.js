/** A bill's or debt's payment website: typed once, then one tap away wherever it shows. */
import { test, expect, openApp, STYLES, SCENARIOS, unfold } from './fixtures.js';

const rent = (s) => s.recurringItems?.find((r) => r.id === 'rec-rent');

test('type a bill’s payment website, then find it on Recurring and Today', async ({ page, errors }) => {
  const { saves } = await openApp(page, { route: 'subscriptions' });
  const data = SCENARIOS.full();
  const item = data.recurringItems.find((r) => r.id === 'rec-rent');
  const row = page.locator('div.group', { has: page.getByText(item.name, { exact: true }) });
  await row.getByRole('button', { name: 'Edit subscription' }).dispatchEvent('click');
  const sheet = page.getByRole('dialog', { name: 'Edit Recurring Item' });
  await sheet.getByText('Pays a debt, payment website').click();
  await sheet.getByLabel('Payment website (optional)').fill('not a website');
  await sheet.getByRole('button', { name: 'Save Changes' }).click();
  await expect(sheet.getByText('That doesn’t look like a website')).toBeVisible();
  await sheet.getByLabel('Payment website (optional)').fill('rentportal.example.com/pay');
  await sheet.getByRole('button', { name: 'Save Changes' }).click();
  await expect(sheet).toBeHidden();
  await expect.poll(() => saves.some((s) => rent(s)?.payLink === 'https://rentportal.example.com/pay'), { timeout: 10_000 }).toBe(true);

  const link = page.getByRole('link', { name: `Pay online for ${item.name}` }).last(); // the row (a missed bill's card has one too)
  await expect(link).toHaveAttribute('href', 'https://rentportal.example.com/pay');
  await expect(link).toHaveAttribute('target', '_blank');
  expect(errors).toEqual([]);
});

for (const style of STYLES) {
  test(`${style}: Today offers Pay for a linked bill and debt, and it opens their site`, async ({ page, context, errors }) => {
    const data = SCENARIOS.full();
    for (const r of data.recurringItems) if (r.type !== 'income') r.payLink = 'https://bills.example.com/';
    for (const d of data.debts) d.payLink = 'https://debts.example.com/';
    await context.route(/example\.com/, (route) => route.fulfill({ contentType: 'text/html', body: '<p>pay here</p>' }));
    await openApp(page, { style, data });
    const links = page.locator('a.pay-link');
    await expect(links.first()).toBeVisible();
    const [popup] = await Promise.all([context.waitForEvent('page'), links.first().click()]);
    await expect(popup.getByText('pay here')).toBeVisible();
    await popup.close();
    const wide = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    expect(wide).toBeLessThanOrEqual(1);
    expect(errors).toEqual([]);
  });
}

test('a debt’s link shows on the Debt page', async ({ page, errors }) => {
  const data = SCENARIOS.full();
  data.debts[0].payLink = 'https://debts.example.com/';
  await openApp(page, { data, route: 'debt' });
  await expect(page.getByRole('link', { name: `Pay online for ${data.debts[0].name}` }).first()).toHaveAttribute('href', 'https://debts.example.com/');
  expect(errors).toEqual([]);
});

test('add a link from the row, then hand the payment to an agent', async ({ page, context, errors }) => {
  const data = SCENARIOS.full();
  const item = data.recurringItems.find((r) => r.id === 'rec-rent');
  const { saves } = await openApp(page, { data });
  let apps = [];
  await page.route('**/api/agents', (route) => route.fulfill({ json: route.request().method() === 'GET' ? { allowed: true, apps } : { ticket: 't' } }));
  await page.evaluate(() => { location.hash = '#/subscriptions'; });

  await page.getByRole('button', { name: `Pay ${item.name} for me` }).click();
  await page.getByRole('button', { name: 'Add its pay link first' }).click();
  const sheet = page.getByRole('dialog', { name: `Pay link for ${item.name}` });
  await sheet.getByLabel('Payment website (optional)').fill('rent.example.com');
  await sheet.getByRole('button', { name: 'Save link' }).click();
  await expect.poll(() => saves.some((s) => rent(s)?.payLink === 'https://rent.example.com/'), { timeout: 10_000 }).toBe(true);
  await expect(page.getByRole('link', { name: `Pay online for ${item.name}` }).last()).toBeVisible();

  await page.getByRole('button', { name: `Pay ${item.name} for me` }).click();
  await page.getByRole('dialog', { name: `Pay ${item.name} for me` }).getByRole('button', { name: 'Set it up' }).click();
  await expect(page.getByRole('heading', { name: 'Agent apps' })).toBeInViewport();

  apps = [{ id: 'a', name: 'Claude', connectedAt: 0 }];
  await page.evaluate(() => { location.hash = '#/subscriptions'; });
  await page.evaluate(() => {
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: async (t) => { window.copied = t; } } });
  });
  // Only Claude connected and a link saved: one tap goes straight to Claude Duet's one chat, with
  // the message copied. It names the site.
  const direct = page.getByRole('link', { name: `Pay ${item.name} for me with Claude` });
  await expect(direct).toHaveAttribute('href', 'https://claude.ai/duet');
  await context.route('https://claude.ai/**', (route) => route.fulfill({ contentType: 'text/html', body: 'ok' }));
  const popup = page.waitForEvent('popup');
  await direct.click();
  await (await popup).close();
  expect(await page.evaluate(() => window.copied)).toMatch(/^Pay my Rent bill at rent\.example\.com using FinanceOS.*mark it paid in FinanceOS/);

  // Switched off in Settings: a new Claude chat with the message typed in.
  await page.evaluate(() => { location.hash = '#/settings'; });
  await unfold(page, 'Agent apps');
  await page.getByRole('switch', { name: 'Keep bill payments in one chat' }).click();
  await expect.poll(() => saves.some((s) => s.settings?.payInDuet === false), { timeout: 10_000 }).toBe(true);
  await page.evaluate(() => { location.hash = '#/subscriptions'; });
  await expect(direct).toHaveAttribute('href', /claude\.ai\/new\?q=Pay%20my%20Rent%20bill%20at%20rent\.example\.com/);

  // With another app connected too, it asks which one.
  apps = [...apps, { id: 'b', name: 'Muse', connectedAt: 0 }];
  await page.evaluate(() => { location.hash = '#/today'; });
  await expect(direct).toHaveCount(0);
  await page.evaluate(() => { location.hash = '#/subscriptions'; });
  await page.getByRole('button', { name: `Pay ${item.name} for me` }).click();
  await expect(page.getByRole('link', { name: 'Ask Claude' })).toHaveAttribute('href', /claude\.ai\/new\?q=Pay%20my%20Rent%20bill/);
  await page.waitForTimeout(600);
  await page.screenshot({ path: `/tmp/ask-${test.info().project.name}.png` });
  await page.keyboard.press('Escape');
  await page.screenshot({ path: `/tmp/rows-${test.info().project.name}.png` });
  expect(errors).toEqual([]);
});
