/**
 * Debt payments on Today: what's due soon first, paycheck by paycheck, then the extra on the
 * plan's debt. And a debt paid weekly lands on its own dates.
 */
import { test, expect, openApp, STYLES } from './fixtures.js';

const waitForSave = (saves, pred) => expect.poll(() => saves.some(pred), { timeout: 10_000 }).toBe(true);

const sideways = (page) => page.evaluate(() => {
  const out = [{ what: 'page', by: document.documentElement.scrollWidth - window.innerWidth }];
  for (const el of document.querySelectorAll('.ux-pay, .ux-pay *')) {
    const r = el.getBoundingClientRect();
    if (r.width && (r.right > window.innerWidth + 1 || r.left < -1)) out.push({ what: `${el.tagName}.${el.className}`.slice(0, 80), by: Math.round(Math.max(r.right - window.innerWidth, -r.left)) });
  }
  return out.filter((o) => o.by > 1);
});

for (const style of STYLES) {
  test(`${style}: Today shows debt payments, due-soon first`, async ({ page, errors }) => {
    await openApp(page, { style });
    const card = page.locator('.ux-pay');
    await expect(card.getByRole('heading', { name: 'Debt payments' })).toBeVisible();
    await expect(card.getByText(/Next up|Pay now/)).toBeVisible();
    await card.getByRole('button', { name: 'Paycheck by paycheck' }).click();
    // Payday groups and the extra for debt on the plan's first debt (avalanche: the Visa).
    await expect(card.getByText(/^Payday /).first()).toBeVisible();
    await expect(card.getByText('Extra on Chase Visa').first()).toBeVisible();
    await card.getByRole('button', { name: /Then payday/ }).click();
    await expect(card.getByText(/^Payday /)).toHaveCount(2);
    await card.getByRole('button', { name: 'Plan' }).click();
    await expect(page).toHaveURL(/#\/debt/);
    expect(errors).toEqual([]);
  });
}

for (const width of [390, 320]) {
  for (const style of STYLES) {
    test(`${style} at ${width}px: debt payments never scroll sideways`, async ({ page, errors, isMobile }) => {
      test.skip(!isMobile, 'phone only');
      await page.setViewportSize({ width, height: 800 });
      await openApp(page, { style, mode: 'dark' });
      await page.locator('.ux-pay').getByRole('button', { name: 'Paycheck by paycheck' }).click();
      expect(await sideways(page)).toEqual([]);
      expect(errors).toEqual([]);
    });
  }
}

test('a debt paid weekly: saved with its own schedule and shown on Today', async ({ page, errors }) => {
  const { saves } = await openApp(page, { scenario: 'empty', route: 'debt' });
  await page.getByRole('button', { name: /add debt/i }).first().click();
  await page.getByLabel('Debt Name').fill('Sofa plan');
  await page.getByLabel('Balance ($)').fill('400');
  await page.getByLabel('APR (%)').fill('0');
  await page.getByLabel('Paid how often').selectOption('weekly');
  await page.getByLabel('Payment weekly ($)').fill('25');
  await page.getByLabel('Next payment').fill('2026-12-09');
  await page.getByRole('button', { name: 'Add Debt', exact: true }).click();
  await waitForSave(saves, (s) => s.debts.some((d) => d.name === 'Sofa plan' && d.payFrequency === 'weekly' && d.payAmount === 25 && d.nextDue === '2026-12-09' && Math.abs(d.minPayment - 108.33) < 0.01));
  await page.goto('/#/');
  const card = page.locator('.ux-pay');
  await expect(card.getByText('Sofa plan').first()).toBeVisible();
  await card.getByRole('button', { name: 'Paycheck by paycheck' }).click();
  await expect(card.getByText('Weekly').first()).toBeVisible();
  expect(errors).toEqual([]);
});
