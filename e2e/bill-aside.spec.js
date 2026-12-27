/** "Set aside $X a paycheck" on Today: record what you've saved and watch it add up. */
import { test, expect, openApp, SCENARIOS, STYLES } from './fixtures.js';

const rego = { id: 'rec-rego', type: 'bill', name: 'Car registration', amount: 191, frequency: 'yearly', nextDate: '2027-04-01', isActive: true, category: 'Transportation' };

for (const style of STYLES) {
  test(`${style}: add money set aside for a yearly bill, then undo it`, async ({ page, errors }) => {
    const data = SCENARIOS.full();
    data.recurringItems.push(rego);
    const { saves } = await openApp(page, { style, data });
    await page.getByRole('button', { name: 'Paycheck by paycheck' }).click();
    const tip = page.locator('.ux-pay-later li', { hasText: 'Car registration' });
    await tip.getByRole('button', { name: 'Add what I set aside' }).click();
    const input = tip.getByLabel('Amount set aside for Car registration');
    expect(await input.evaluate((el) => parseFloat(getComputedStyle(el).fontSize))).toBeGreaterThanOrEqual(16);
    await input.fill('50');
    await tip.getByRole('button', { name: 'Save' }).click();
    await expect(tip.getByText('$50 of $191 saved')).toBeVisible();
    await expect.poll(() => saves.some((s) => s.billAsides?.[0]?.amount === 50), { timeout: 10_000 }).toBe(true);
    expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(1);
    await tip.screenshot({ path: `test-results/aside-${style}-${test.info().project.name}.png` });
    await tip.getByRole('button', { name: 'Undo last' }).click();
    await expect(tip.getByText('$50 of $191 saved')).toHaveCount(0);
    expect(errors).toEqual([]);
  });
}
