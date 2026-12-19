/**
 * Monthly recap page: balances checked against the bank (use the bank's number, confirm one
 * with no bank), last month's recap, and Today pointing to both. Every style, phone first.
 */
import { test, expect, openApp, STYLES, NOW } from './fixtures.js';

const waitForSave = (saves, pred) => expect.poll(() => saves.some(pred), { timeout: 10_000 }).toBe(true);

const data = () => ({
  transactions: [
    { id: 'i1', type: 'income', name: 'Paycheck', amount: 3200, date: '2026-11-06', category: 'Salary', incomeSource: 'cash' },
    { id: 'p1', type: 'expense', name: 'Debt Payment: Store card', amount: 300, date: '2026-11-10', category: 'Debt Payment', debtId: 'd-store' },
    { id: 'p2', type: 'expense', name: 'Debt Payment: Chase Visa', amount: 250, date: '2026-11-12', category: 'Debt Payment', debtId: 'd-visa' },
    { id: 'f1', type: 'expense', name: 'Trader Joe’s', amount: 520, date: '2026-11-14', category: 'Food' },
    { id: 'f2', type: 'expense', name: 'Shell', amount: 60, date: '2026-12-03', category: 'Transport' },
  ],
  recurringItems: [],
  savingsGoals: [],
  budgetCategories: [{ name: 'Food', icon: '🍎', color: '#f97316', limit: 400 }],
  debts: [
    { id: 'd-store', name: 'Store card', balance: 0, apr: 20, minPayment: 35, dueDay: 10, kind: 'card' },
    { id: 'd-visa', name: 'Chase Visa', balance: 2000, apr: 24, minPayment: 60, dueDay: 15, kind: 'card', bankAccountId: 'acc-visa' },
    { id: 'd-qs', name: 'Quicksilver', balance: 1500, apr: 29, minPayment: 45, dueDay: 20, kind: 'card' },
    { id: 'd-mom', name: 'Loan from Mom', balance: 800, apr: 0, minPayment: 100, dueDay: 1 },
  ],
  debtHistory: [
    { month: '2026-10', at: '2026-10-31', total: 4600, byDebt: { 'd-store': 300, 'd-visa': 2300, 'd-qs': 1200, 'd-mom': 800 } },
    { month: '2026-11', at: '2026-11-30', total: 4300, byDebt: { 'd-store': 0, 'd-visa': 2000, 'd-qs': 1500, 'd-mom': 800 } },
  ],
  bankLinks: [{
    itemId: 'item-1', institution: 'Chase', status: 'ok', lastSync: NOW.getTime() - 3600_000,
    accounts: [
      { id: 'acc-visa', name: 'Chase Visa', type: 'credit', balance: 2000, mask: '1111' },
      { id: 'acc-qs', name: 'Quicksilver', type: 'credit', balance: 1640, mask: '4821' },
    ],
  }],
  settings: { extraDebtPayment: 100, debtStrategy: 'avalanche', currency: 'USD', incomeMode: 'mixed' },
});

for (const style of STYLES) {
  test(`${style}: check balances against the bank and read last month's recap`, async ({ page, errors }) => {
    const { saves } = await openApp(page, { style, data: data() });
    // Today points to both.
    await expect(page.getByText('Your November recap').first()).toBeVisible();
    await expect(page.getByText('2 balances to check').first()).toBeVisible();

    await page.evaluate(() => { window.location.hash = '/recap'; });
    await expect(page.getByRole('heading', { name: 'Monthly recap' })).toBeVisible();
    await waitForSave(saves, (s) => s.settings?.recapSeen === '2026-11');

    const check = page.getByRole('region', { name: 'Balances vs your bank' });
    await expect(check.getByText('2 to look at')).toBeVisible();
    // A card typed by hand that a connected account matches: use the bank's number and link it.
    await check.getByRole('button', { name: 'Use $1,640.00' }).click();
    await waitForSave(saves, (s) => s.debts?.some((d) => d.id === 'd-qs' && d.balance === 1640 && d.bankAccountId === 'acc-qs'));
    // No bank: asked once a month.
    await check.getByRole('button', { name: 'Yes, still right' }).click();
    await waitForSave(saves, (s) => s.settings?.balanceConfirmed?.['d-mom'] === '2026-12-07');
    await expect(check.getByText('Everything matches')).toBeVisible();

    const recap = page.getByRole('region', { name: 'Month recap' });
    await expect(recap.getByText('November recap')).toBeVisible();
    await expect(recap.getByText(/Paid off: Store card/)).toBeVisible();
    await expect(recap.getByText('$550', { exact: true })).toBeVisible(); // went to debt
    await expect(recap.getByText('+$120')).toBeVisible(); // food over by
    await expect(recap.getByText(/Debt-free by/)).toBeVisible();
    await recap.getByRole('button', { name: 'Next month' }).click();
    await expect(recap.getByText('December so far')).toBeVisible();

    // Back on Today, nothing left to point to.
    await page.evaluate(() => { window.location.hash = ''; });
    await expect(page.getByText('balances to check')).toHaveCount(0);
    await expect(page.getByText('Your November recap')).toHaveCount(0);
    expect(errors).toEqual([]);
  });
}

const sideways = (page) => page.evaluate(() => {
  const out = [{ what: 'page', by: document.documentElement.scrollWidth - window.innerWidth }];
  for (const el of document.querySelectorAll('main *, [class*="-view"] *')) {
    const r = el.getBoundingClientRect();
    if (r.width && (r.right > window.innerWidth + 1 || r.left < -1)) out.push({ what: `${el.tagName}.${el.className}`.slice(0, 80), by: Math.round(Math.max(r.right - window.innerWidth, -r.left)) });
  }
  return out.filter((o) => o.by > 1);
});

for (const width of [390, 320]) {
  for (const style of STYLES) {
    test(`${style} at ${width}px: the recap page never scrolls sideways`, async ({ page, errors, isMobile }) => {
      test.skip(!isMobile, 'phone only');
      await page.setViewportSize({ width, height: 800 });
      await openApp(page, { style, mode: 'dark', data: data(), route: 'recap' });
      await expect(page.getByRole('heading', { name: 'Monthly recap' })).toBeVisible();
      expect(await sideways(page)).toEqual([]);
      await page.getByRole('button', { name: 'Update it' }).click();
      await expect(page.getByLabel('Balance for Loan from Mom')).toBeVisible();
      expect(await sideways(page)).toEqual([]);
      expect(errors).toEqual([]);
    });
  }
}
