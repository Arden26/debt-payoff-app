/**
 * Money coming in (#/income): paydays that are logged for you, remind you, or are just shown,
 * pay that varies, and expected money (with or without a date) with where it would help most.
 */
import { test, expect, openApp, SCENARIOS, NOW } from './fixtures.js';

const SHOTS = process.env.COMING_SHOTS; // folder for screenshots when set
const day = (offset) => {
  const d = new Date(NOW);
  d.setDate(d.getDate() + offset);
  return d.toISOString().slice(0, 10);
};
const waitForSave = (saves, pred) => expect.poll(() => saves.some(pred), { timeout: 10_000 }).toBe(true);

/** Arden's setup: paid every two weeks, the amount changes, and payday is just for information. */
function data({ mode = 'info', next = 4 } = {}) {
  const d = SCENARIOS.full();
  d.recurringItems = d.recurringItems.map((r) => (r.id === 'rec-pay'
    ? { ...r, frequency: 'biweekly', amount: 0, amountVaries: true, payMode: mode, nextDate: day(next) }
    : r));
  d.expectedIncome = [
    { id: 'ex-refund', name: 'Tax refund', amount: 1400, date: '', createdAt: day(-10), target: '' },
    { id: 'ex-deposit', name: 'Deposit back', amount: 300, date: day(-1), createdAt: day(-20), target: '' },
  ];
  return d;
}

for (const mode of ['light', 'dark']) {
  test(`aura ${mode}: paydays and expected money in one place`, async ({ page, errors }) => {
    await openApp(page, { data: data(), mode, route: 'income' });
    await expect(page.getByRole('heading', { name: 'Money coming in' })).toBeVisible();
    // The payday: info only, the amount worked out from logged pay.
    const payCard = page.locator('.card').filter({ hasText: 'Paycheck' }).filter({ hasText: 'Biweekly' }).first();
    await expect(payCard).toContainText('Info only');
    await expect(payCard).toContainText(/about \$[\d,]+, varies/);
    // Expected money: what it would do, and the dated one asks if it came.
    const refund = page.locator('.card').filter({ hasText: 'Tax refund' }).first();
    await expect(refund).toContainText('No date yet');
    await expect(refund).toContainText('When it comes, put it here');
    await expect(page.getByText('Did it come in?')).toBeVisible();
    if (SHOTS) await page.screenshot({ path: `${SHOTS}/income-${mode}-${page.viewportSize().width}.png`, fullPage: true });
    expect(errors).toEqual([]);
  });
}

test('add expected money without a date', async ({ page, errors }) => {
  const { saves } = await openApp(page, { data: data(), route: 'income' });
  await page.getByRole('button', { name: '+ Expected money' }).click();
  await page.getByLabel('What is it?').fill('Money from Sam');
  await page.getByLabel('About how much ($)').fill('250');
  await page.getByRole('radio', { name: 'Not sure yet' }).click();
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/expected-form-${page.viewportSize().width}.png` });
  await page.getByRole('button', { name: 'Add expected money' }).click();
  await waitForSave(saves, (s) => (s.expectedIncome || []).some((e) => e.name === 'Money from Sam' && e.amount === 250 && e.date === ''));
  await expect(page.locator('.card').filter({ hasText: 'Money from Sam' }).first()).toBeVisible();
  expect(errors).toEqual([]);
});

test('expected money came in: logged as income, then put to work in one tap', async ({ page, errors }) => {
  const { saves } = await openApp(page, { data: data(), route: 'income' });
  const card = page.locator('.card').filter({ hasText: 'Tax refund' }).first();
  await card.getByRole('button', { name: 'It came in' }).click();
  await page.getByLabel('Amount ($)').fill('1380');
  await page.getByRole('button', { name: 'Log it', exact: true }).click();
  await waitForSave(saves, (s) => s.transactions.some((t) => t.type === 'income' && t.amount === 1380 && t.expectedId === 'ex-refund'));
  const came = page.locator('.card').filter({ hasText: 'Tax refund: $1,380' });
  await expect(came).toBeVisible();
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/received-${page.viewportSize().width}.png`, fullPage: true });
  const first = came.locator('li button').first();
  await first.click();
  await waitForSave(saves, (s) => (s.expectedIncome || []).some((e) => e.id === 'ex-refund' && (e.done || []).length === 1));
  expect(errors).toEqual([]);
});

test('Remind me: Today asks on payday, and you log what you got', async ({ page, errors }) => {
  const { saves } = await openApp(page, { data: data({ mode: 'ask', next: 0 }) });
  await expect(page.getByText('Payday: Paycheck').first()).toBeVisible();
  await page.evaluate(() => { window.location.hash = '/income'; });
  await page.getByRole('button', { name: 'Log it' }).first().click();
  await page.getByLabel('You got ($)').fill('912.40');
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/log-pay-${page.viewportSize().width}.png` });
  await page.getByRole('button', { name: 'Log pay' }).click();
  await waitForSave(saves, (s) => s.transactions.some((t) => t.type === 'income' && t.amount === 912.4 && t.recurringId === 'rec-pay'));
  expect(errors).toEqual([]);
});

test('payday form: Log it for me needs a set amount', async ({ page, errors }) => {
  const { saves } = await openApp(page, { data: data(), route: 'income' });
  await page.getByRole('button', { name: 'Edit payday' }).first().click();
  await expect(page.getByRole('radio', { name: 'Log it for me' })).toBeDisabled();
  await page.getByLabel('The amount changes each time').uncheck();
  await page.getByLabel('Amount ($)').fill('800');
  await page.getByRole('radio', { name: 'Log it for me' }).click();
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/payday-form-${page.viewportSize().width}.png` });
  await page.getByRole('button', { name: 'Save Changes' }).click();
  await waitForSave(saves, (s) => s.recurringItems.some((r) => r.id === 'rec-pay' && r.payMode === 'log' && r.amount === 800 && r.logFrom));
  expect(errors).toEqual([]);
});
