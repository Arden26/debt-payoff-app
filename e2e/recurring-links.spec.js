/**
 * Recurring ↔ Debt ↔ Activity: one link, seen and set from both sides.
 */
import { test, expect, openApp } from './fixtures.js';

const waitForSave = (saves, pred) => expect.poll(() => saves.some(pred), { timeout: 10_000 }).toBe(true);

test('a recurring bill can pay a debt, and the Debt page shows it', async ({ page, errors }) => {
  const { saves } = await openApp(page, { route: 'subscriptions' });
  await page.getByRole('button', { name: '+ Add' }).first().click();
  await page.getByLabel('Name').fill('Car payment');
  await page.getByLabel('Amount ($)').fill('310');
  await page.getByLabel('Pays a debt?').selectOption({ label: 'Car loan' });
  await expect(page.getByText(/Each payment comes off Car loan/)).toBeVisible();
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
  await expect(page.getByText(/Paid by Phone · \$55 monthly/)).toBeVisible();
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
