/** A bill's or debt's payment website: typed once, then one tap away wherever it shows. */
import { test, expect, openApp, STYLES, SCENARIOS } from './fixtures.js';

const rent = (s) => s.recurringItems?.find((r) => r.id === 'rec-rent');

test('type a bill’s payment website, then find it on Recurring and Today', async ({ page, errors }) => {
  const { saves } = await openApp(page, { route: 'subscriptions' });
  const data = SCENARIOS.full();
  const item = data.recurringItems.find((r) => r.id === 'rec-rent');
  const row = page.locator('div.group', { has: page.getByText(item.name, { exact: true }) });
  await row.getByRole('button', { name: 'Edit subscription' }).dispatchEvent('click');
  const sheet = page.getByRole('dialog', { name: 'Edit Recurring Item' });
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
