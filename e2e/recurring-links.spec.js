/**
 * Recurring ↔ Debt ↔ Activity: one link, seen and set from both sides.
 */
import { test, expect, openApp, SCENARIOS } from './fixtures.js';

const waitForSave = (saves, pred) => expect.poll(() => saves.some(pred), { timeout: 10_000 }).toBe(true);

test('a recurring bill can pay a debt, and the Debt page shows it', async ({ page, errors }) => {
  const { saves } = await openApp(page, { route: 'subscriptions' });
  await page.getByRole('button', { name: '+ Add' }).first().click();
  await page.getByLabel('Name').fill('Car payment');
  await page.getByLabel('Amount ($)').fill('310');
  await page.getByText('Pays a debt, payment website').click();
  await page.getByRole('group', { name: 'Pays which debts?' }).getByRole('button', { name: /Car loan/ }).click();
  await expect(page.getByText(/Car loan’s payment is \$310 a month/)).toBeVisible();
  // Put the keyboard away and let the sheet settle, so the tap can't miss (as in flows.spec.js).
  await page.getByLabel('Amount ($)').evaluate((el) => el.blur());
  await expect(page.locator('html')).not.toHaveClass(/kb-open/);
  await page.getByRole('dialog').evaluate((el) => Promise.all(el.parentElement.getAnimations({ subtree: true }).map((a) => a.finished.catch(() => {}))));
  await page.getByRole('button', { name: 'Add Recurring' }).click();
  await waitForSave(saves, (s) => s.recurringItems.some((r) => r.name === 'Car payment' && r.debtId === 'debt-car' && r.category === 'Debt Payment'));
  await expect(page.getByText('Pays Car loan')).toBeVisible();

  await page.goto('/#/debt');
  await expect(page.getByText(/Paid by Car payment · \$310 monthly/)).toBeVisible();
  expect(errors).toEqual([]);
});

test('a debt can pick the recurring payment that pays it', async ({ page, errors }) => {
  const { saves } = await openApp(page, { route: 'debt' });
  await page.locator('.debt-item').filter({ hasText: 'Chase Visa' }).getByTitle('Edit').click();
  await page.getByLabel('Paid by a recurring payment?').selectOption({ label: 'Phone · $55 monthly' });
  await page.getByRole('button', { name: 'Save Changes' }).click();
  await waitForSave(saves, (s) => s.recurringItems.find((r) => r.id === 'rec-phone')?.debtId === 'debt-visa'
    && !s.debts.some((d) => 'paidByRecurringId' in d));
  // Linked from the debt's side, the bill follows the debt's payment.
  await expect(page.getByText(/Paid by Phone · \$95 monthly/)).toBeVisible();
  expect(errors).toEqual([]);
});

for (const style of ['aura', 'pulse']) {
  test(`${style}: adding a transaction autofills from a recurring bill or a debt`, async ({ page, errors }) => {
    const { saves } = await openApp(page, { style });
    await page.getByRole('button', { name: 'Add transaction' }).first().click();
    const sheet = page.getByRole('dialog', { name: 'Add a transaction' });
    await sheet.getByLabel('Description').fill('spot');
    await sheet.getByRole('button', { name: /^Fill in Spotify/ }).click();
    await expect(sheet.getByText('Filled in from')).toBeVisible();
    await expect(sheet.getByRole('group', { name: 'Amount' })).toHaveText(/11\.99/);
    await sheet.getByRole('button', { name: 'Add money out' }).click();
    await waitForSave(saves, (s) => s.transactions.some((t) => t.name === 'Spotify' && t.amount === 11.99 && t.recurringId === 'rec-spotify' && t.category === 'Subscriptions'));

    await page.getByRole('button', { name: 'Add transaction' }).first().click();
    await sheet.getByLabel('Description').fill('chase');
    await sheet.getByRole('button', { name: /^Fill in Chase Visa/ }).click();
    await sheet.getByRole('button', { name: 'Add payment' }).click();
    await waitForSave(saves, (s) => s.transactions.some((t) => t.debtId === 'debt-visa' && t.amount === 95 && t.category === 'Debt Payment'));
    expect(errors).toEqual([]);
  });
}

test('one recurring bill pays several debts, its amount is their payments, and it knows what they owe', async ({ page, errors }) => {
  const { saves } = await openApp(page, { route: 'subscriptions' });
  await page.getByRole('button', { name: '+ Add' }).first().click();
  await page.getByLabel('Name').fill('Card payments');
  await page.getByText('Pays a debt, payment website').click();
  const debts = page.getByRole('group', { name: 'Pays which debts?' });
  await debts.getByRole('button', { name: /Chase Visa/ }).click();
  await debts.getByRole('button', { name: /Klarna/ }).click();
  await expect(page.getByLabel('Amount ($)')).toHaveValue('155');
  await expect(page.getByText(/These 2 debts’ payments add up to \$155 a month/)).toBeVisible();
  await page.getByRole('button', { name: 'Add Recurring' }).click();
  await waitForSave(saves, (s) => s.recurringItems.some((r) => r.name === 'Card payments' && r.amount === 155 && r.syncAmount === true
    && JSON.stringify(r.debtIds) === JSON.stringify(['debt-visa', 'debt-klarna'])));
  await expect(page.getByText('Pays 2 debts: Chase Visa, Klarna')).toBeVisible();
  await expect(page.getByText('$3,440 left to pay in total')).toBeVisible();
  await page.goto('/#/debt');
  await expect(page.getByText(/Paid by Card payments · \$95 of \$155 monthly/)).toBeVisible();
  expect(errors).toEqual([]);
});

test('a bank payment that doesn’t match its bill asks you, and Update bill fixes the amount', async ({ page, errors }) => {
  const data = SCENARIOS.full();
  data.transactions.unshift({ id: 'bank-phone', type: 'expense', name: 'PHONE CO', amount: 70, date: '2026-12-06', category: 'Utilities', notes: '', source: 'bank' });
  const { saves } = await openApp(page, { data });
  await expect(page.getByText('Phone was $70')).toBeVisible();
  await page.goto('/#/subscriptions');
  const card = page.getByTestId('recurring-checks');
  await expect(card.getByText(/Phone is \$55\.00, this is \$15\.00 more/)).toBeVisible();
  await card.getByRole('button', { name: 'Update bill to $70.00' }).click();
  await waitForSave(saves, (s) => {
    const phone = s.recurringItems.find((r) => r.id === 'rec-phone');
    const t = s.transactions.find((x) => x.id === 'bank-phone');
    return phone.amount === 70 && phone.nextDate === '2027-01-12' && t.recurringId === 'rec-phone' && !t.recurringCheck;
  });
  await expect(card).toHaveCount(0);
  expect(errors).toEqual([]);
});
