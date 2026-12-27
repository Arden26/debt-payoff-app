/** The Safe to spend card on Today: today's spending against the day's limit, and past days. */
import { test, expect, openApp, SCENARIOS, STYLES } from './fixtures.js';

const tx = (id, amount, date) => ({ id, type: 'expense', name: 'Shop', category: 'Food', amount, date, notes: '' });

for (const style of STYLES) {
  test(`${style}: shows today against the limit and the days before`, async ({ page, errors }) => {
    const data = SCENARIOS.full();
    data.transactions = data.transactions.filter((t) => t.type === 'income');
    data.transactions.push(tx('a', 400, '2026-12-07'), tx('b', 30, '2026-12-06'), tx('c', 80, '2026-12-05'), tx('d', 12, '2026-12-03'));
    data.settings.dayLimits = { '2026-12-06': 45, '2026-12-05': 50 };
    const { saves } = await openApp(page, { data, style });
    const card = page.locator('.ux-safe');
    await expect(card.getByRole('progressbar')).toHaveAttribute('aria-valuenow', '100');
    await expect(card.locator('.ux-day-bar > span')).toBeVisible(); // where the limit was
    await expect(card.locator('.ux-day-sum')).toContainText('over');
    await expect(card.getByText(/In range 1 of 3 days/)).toBeVisible();
    await card.getByRole('button', { name: /Dec 5: \$80.* over/ }).click();
    await expect(card.locator('.ux-day-chart p')).toContainText('Dec 5');
    await expect.poll(() => saves.at(-1)?.settings.dayLimits?.['2026-12-07']).toBeGreaterThan(0);
    const sideways = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    expect(sideways).toBeLessThanOrEqual(0);
    if (process.env.DAILY_SHOTS) await card.screenshot({ path: `${process.env.DAILY_SHOTS}/${style}-over-${test.info().project.name}.png` });
    expect(errors).toEqual([]);
  });
}

test('under the limit, in dark mode', async ({ page, errors }) => {
  const data = SCENARIOS.full();
  data.settings.dayLimits = Object.fromEntries(Array.from({ length: 9 }, (_, i) => [`2026-11-${28 + (i % 3)}`, 60]));
  data.settings.dayLimits['2026-12-04'] = 90;
  data.settings.dayLimits['2026-12-06'] = 40;
  await openApp(page, { data, mode: 'dark' });
  const card = page.locator('.ux-safe');
  await expect(card.locator('.ux-day-sum')).toContainText('spent');
  if (process.env.DAILY_SHOTS) await card.screenshot({ path: `${process.env.DAILY_SHOTS}/dark-${test.info().project.name}.png` });
  expect(errors).toEqual([]);
});

test('the Plan page shows the same limit as Today, and what is left', async ({ page, errors }) => {
  const data = SCENARIOS.full();
  data.transactions.push(tx('z', 9, '2026-12-07'));
  await openApp(page, { data });
  const shown = (await page.locator('.ux-safe-l b').innerText()).replace(/\s*today$/i, '').trim();
  await page.locator('.ux-safe-head').click();
  const card = page.locator('[data-section="payday"] section').first();
  await expect(card).toContainText(shown);
  await expect(card).toContainText('spent today');
  expect(errors).toEqual([]);
});
