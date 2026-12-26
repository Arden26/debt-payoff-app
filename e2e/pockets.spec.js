/** Savings page: all your money in one total, cash, and a pocket that pays rent. */
import { test, expect, openApp, SCENARIOS, STYLES, NOW } from './fixtures.js';

const noSideways = async (page) => expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(1);
const shot = (name) => `test-results/pockets-${name}-${test.info().project.name}.png`;

const withBank = () => {
  const data = SCENARIOS.full();
  data.plannedExpenses = [];
  delete data.settings.onHand;
  data.bankLinks = [{ itemId: 'item-1', institution: 'Test Bank', status: 'ok', lastSync: NOW.getTime() - 3600_000, accounts: [
    { id: 'acc-1', name: 'Checking', type: 'depository', subtype: 'checking', available: 900, balance: 900 },
  ] }];
  return data;
};

for (const style of STYLES) {
  test(`${style}: add cash and a rent pocket, then pay rent from it`, async ({ page, errors }) => {
    const { saves } = await openApp(page, { style, data: withBank(), route: 'savings' });
    const card = page.getByTestId('money-you-have');
    // $900 in the bank and $260 toward a goal.
    await expect(card.getByText('$1,160', { exact: true })).toBeVisible();
    await card.getByRole('button', { name: 'Somewhere else' }).click();
    await card.getByRole('button', { name: 'Add cash' }).click();
    const input = card.getByLabel(/Cash you have right now/);
    expect(await input.evaluate((el) => parseFloat(getComputedStyle(el).fontSize))).toBeGreaterThanOrEqual(16);
    await input.fill('150');
    await card.getByRole('button', { name: 'Save' }).click();
    await expect(card.getByText('$1,310', { exact: true })).toBeVisible();

    await page.getByRole('button', { name: '+ Add pocket' }).click();
    const sheet = page.getByRole('dialog', { name: 'New pocket' });
    await sheet.getByLabel('Pays a bill?').selectOption({ label: 'Rent ($1,200)' });
    await expect(sheet.getByLabel('Name')).toHaveValue('Rent');
    await sheet.getByLabel(/in it now/).fill('800');
    await page.waitForTimeout(500); // the sheet slides up
    await page.screenshot({ path: shot(`form-${style}`) });
    await sheet.getByRole('button', { name: 'Add pocket' }).click();
    await expect(sheet).toHaveCount(0);
    await expect(card.getByText('$2,110', { exact: true })).toBeVisible();

    // The rest of the rent, $100 of it from the cash above: the total stays right.
    const pocket = page.getByTestId('pocket');
    await expect(pocket.getByText('$400 more covers it')).toBeVisible();
    await pocket.getByRole('button', { name: 'Add money' }).click();
    await pocket.getByLabel('Add to Rent').fill('100');
    await expect(pocket.getByLabel('Take it from the $150 cash I hold')).toBeChecked();
    await pocket.getByRole('button', { name: 'Add', exact: true }).click();
    await expect(pocket.getByText('$900', { exact: true })).toBeVisible();
    await expect(card.getByText('$2,110', { exact: true })).toBeVisible();
    await noSideways(page);
    await page.screenshot({ path: shot(`page-${style}`), fullPage: true });

    await page.goto('/#/subscriptions');
    await expect(page.getByText('Rent pocket: $900 of $1,200')).toBeVisible();
    await page.getByRole('button', { name: 'Mark Rent as paid' }).click();
    await expect(page.getByText('$900 taken from your Rent pocket')).toBeVisible();
    await expect(page.getByText('Rent pocket: $0 of $1,200')).toBeVisible();
    await expect.poll(() => saves.at(-1)?.transactions.filter((t) => t.recurringId === 'rec-rent').map((t) => t.fromPocket), { timeout: 10_000 }).toEqual([900]);
    expect(errors).toEqual([]);
  });
}

test('typed money: a pocket comes out of what you said you have', async ({ page, errors }) => {
  await openApp(page, { route: 'savings' });
  const card = page.getByTestId('money-you-have');
  const total = await card.locator('p').first().textContent();
  await page.getByRole('button', { name: '+ Add pocket' }).click();
  const sheet = page.getByRole('dialog', { name: 'New pocket' });
  await sheet.getByLabel('Name').fill('Gifts');
  await sheet.getByLabel(/in it now/).fill('60');
  await expect(sheet.getByLabel(/part of the/)).toBeChecked();
  await sheet.getByRole('button', { name: 'Add pocket' }).click();
  await expect(page.getByTestId('pocket').getByText('$60', { exact: true })).toBeVisible();
  expect(await card.locator('p').first().textContent()).toBe(total);
  expect(errors).toEqual([]);
});
