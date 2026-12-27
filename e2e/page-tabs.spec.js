/** Tabs inside Plan and Debt: one short section at a time, and the tab you tap is the one lit. */
import { test, expect, openApp, SCENARIOS, STYLES } from './fixtures.js';

const PAGES = [['plan', ['Until payday', 'Your month', 'Next steps']], ['debt', ['Debts', 'Progress', 'Pay it faster']]];

for (const style of STYLES) {
  test(`${style}: each tab shows its own section, with room between cards`, async ({ page, errors }) => {
    await openApp(page, { style, mode: 'dark' });
    for (const [route, tabs] of PAGES) {
      await page.evaluate((r) => { window.location.hash = `/${r}`; }, route);
      let before = null;
      for (const name of tabs) {
        const tab = page.getByRole('tab', { name });
        await tab.click();
        await expect(tab).toHaveAttribute('aria-selected', 'true');
        await expect(page.locator('.ux-tabs [aria-selected="true"]')).toHaveCount(1);
        const pane = page.locator('.ux-pane');
        const section = await pane.getAttribute('data-section');
        expect(section).not.toBe(before);
        before = section;
        // Cards never touch the one below them.
        const gaps = await pane.evaluate((el) => {
          const boxes = [...el.querySelectorAll('.card, .ui-card')].filter((c) => !c.parentElement.closest('.card, .ui-card'))
            .map((c) => c.getBoundingClientRect()).filter((r) => r.height);
          return boxes.flatMap((a) => boxes.filter((b) => b !== a && b.top >= a.bottom - 2 && b.left < a.right && b.right > a.left).map((b) => b.top - a.bottom));
        });
        for (const g of gaps) expect(g, `${route} ${name}`).toBeGreaterThanOrEqual(8);
      }
    }
    // Back on Plan, you are where you left it.
    await page.evaluate(() => { window.location.hash = '/plan'; });
    await expect(page.getByRole('tab', { name: 'Next steps' })).toHaveAttribute('aria-selected', 'true');
    expect(errors).toEqual([]);
  });
}

test('the You vs the plan chart is drawn', async ({ page, errors }) => {
  await openApp(page, { route: 'debt' });
  await page.getByRole('tab', { name: 'Progress' }).click();
  const canvas = page.getByRole('img', { name: 'Actual balance compared with the plan' });
  await expect(canvas).toBeVisible();
  const inked = () => canvas.evaluate((c) => c.getContext('2d').getImageData(0, 0, c.width, c.height).data.some((v) => v > 0));
  await expect.poll(inked).toBe(true);
  expect(errors).toEqual([]);
});

test('a bill paid in cash comes out of the cash you hold', async ({ page, errors }) => {
  const data = SCENARIOS.noOnHand();
  data.bankLinks = [{ id: 'b', institution: 'Bank', lastSync: Date.now(), accounts: [{ id: 'a', type: 'depository', subtype: 'checking', available: 900 }] }];
  data.pockets = [{ id: 'cash', kind: 'cash', name: 'Cash', put: 1500, at: '2026-12-06' }];
  const { saves } = await openApp(page, { data, route: 'subscriptions' });
  await page.getByText('Rent', { exact: true }).first().waitFor();
  const row = page.locator('.ux-swipe').filter({ has: page.getByText('Rent', { exact: true }) });
  await row.getByRole('button', { name: /Edit/ }).first().dispatchEvent('click');
  await page.getByRole('radio', { name: 'Cash' }).click();
  await page.getByRole('button', { name: 'Save Changes' }).click();
  await expect(page.getByTestId('cash-bills')).toContainText('$1,500 of $1,200');
  await expect(row).toContainText('Cash');
  await page.getByRole('button', { name: 'Mark Rent as paid' }).click();
  await expect.poll(() => saves.at(-1)?.transactions.find((t) => t.recurringId === 'rec-rent')?.fromCash).toBe(1200);
  await page.goto('/#/savings');
  await expect(page.getByTestId('money-you-have')).toContainText('$300');
  expect(errors).toEqual([]);
});
