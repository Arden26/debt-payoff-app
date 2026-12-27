/**
 * The everyday flows, done the way a person does them: tap +, type on the keypad, pick a
 * category, save; edit and delete with Undo; pay a bill; switch styles. Each checks what the
 * screen shows and what was saved to the cloud.
 */
import { test, expect, openApp, STYLES } from './fixtures.js';

const lastSave = (saves) => saves[saves.length - 1];
const waitForSave = (saves, pred) => expect.poll(() => saves.some(pred), { timeout: 10_000 }).toBe(true);

/** Edit or delete a row: swipe left on a phone (like Mail), the icon buttons with a mouse. */
async function rowAction(page, isMobile, rowText, action) {
  const row = page.locator('.ux-swipe').filter({ hasText: rowText }).first();
  if (!isMobile) {
    await row.hover();
    await row.getByRole('button', { name: `${action} transaction` }).click();
    return;
  }
  const front = row.locator('.ux-swipe-front');
  const box = await front.boundingBox();
  const y = box.y + box.height / 2;
  const at = (x) => ({ pointerType: 'touch', pointerId: 7, isPrimary: true, clientX: x, clientY: y, bubbles: true });
  await front.dispatchEvent('pointerdown', at(box.x + box.width - 20));
  for (let x = box.x + box.width - 30; x > box.x + box.width - 240; x -= 30) await front.dispatchEvent('pointermove', at(x));
  await front.dispatchEvent('pointerup', at(box.x + box.width - 240));
  await row.locator('.ux-swipe-acts').getByText(action, { exact: true }).click();
}

async function addTransaction(page, { type = 'expense', amount, name, category }) {
  await page.getByRole('button', { name: 'Add transaction' }).first().click();
  const sheet = page.getByRole('dialog', { name: 'Add a transaction' });
  await expect(sheet).toBeVisible();
  if (type === 'income') await sheet.getByRole('tab', { name: 'Money in' }).click();
  for (const k of String(amount)) await sheet.getByRole('button', { name: k, exact: true }).click();
  if (name) await sheet.getByLabel('Description').fill(name);
  if (category) await sheet.getByRole('option', { name: category === 'Debt Payment' ? 'Debt' : category, exact: true }).click();
  // Put the keyboard away and let the sheet finish moving back down, so the tap can't miss.
  await sheet.getByLabel('Description').evaluate((el) => el.blur());
  await expect(page.locator('html')).not.toHaveClass(/kb-open/);
  await sheet.evaluate((el) => Promise.all(el.parentElement.getAnimations({ subtree: true }).map((anim) => anim.finished.catch(() => {}))));
  await sheet.getByRole('button', { name: /^Add (money in|money out|payment)$/ }).click();
  await expect(sheet).toBeHidden({ timeout: 5_000 });
}

for (const style of STYLES) {
  test(`${style}: add money out with the keypad, then find it in Activity`, async ({ page, errors }) => {
    const { saves } = await openApp(page, { style });
    await addTransaction(page, { amount: '12.50', name: 'Coffee beans', category: 'Food' });
    await waitForSave(saves, (s) => s.transactions.some((t) => t.name === 'Coffee beans' && t.amount === 12.5 && t.category === 'Food' && t.type === 'expense'));
    await page.evaluate(() => { window.location.hash = '/transactions'; });
    await expect(page.getByText('Coffee beans').first()).toBeVisible();
    expect(errors).toEqual([]);
  });
}

test('add money in offers to split the paycheck', async ({ page, errors }) => {
  const { saves } = await openApp(page);
  await addTransaction(page, { type: 'income', amount: '900', name: 'Paycheck' });
  await waitForSave(saves, (s) => s.transactions.some((t) => t.type === 'income' && t.amount === 900 && t.date === '2026-12-07'));
  await expect(page.getByText(/split/i).first()).toBeVisible();
  expect(errors).toEqual([]);
});

test('the amount keypad: decimals, two places max, delete, and typing on a keyboard', async ({ page }) => {
  await openApp(page, { route: '' });
  await page.getByRole('button', { name: 'Add transaction' }).first().click();
  const sheet = page.getByRole('dialog', { name: 'Add a transaction' });
  const amount = sheet.getByRole('group', { name: 'Amount' });
  for (const k of ['1', '.', '2', '5', '9']) await sheet.getByRole('button', { name: k, exact: true }).click();
  await expect(amount).toContainText('1.25');
  await sheet.getByRole('button', { name: 'Delete', exact: true }).click();
  await expect(amount).toContainText('1.2');
  await page.keyboard.type('');
  await page.keyboard.press('Backspace');
  await page.keyboard.press('Backspace');
  await page.keyboard.press('Backspace');
  await page.keyboard.type('4000');
  await expect(amount).toContainText('4,000');
  await page.keyboard.press('Escape');
  await expect(sheet).toBeHidden();
});

test('saving with no amount does not add anything', async ({ page }) => {
  const { saves } = await openApp(page);
  await page.getByRole('button', { name: 'Add transaction' }).first().click();
  const sheet = page.getByRole('dialog', { name: 'Add a transaction' });
  await sheet.getByLabel('Description').fill('Nothing');
  // The button stays tappable (it shakes the amount) but is marked aria-disabled.
  await sheet.getByRole('button', { name: 'Add money out' }).dispatchEvent('click');
  await expect(sheet).toBeVisible();
  await page.waitForTimeout(1500);
  expect(saves.every((s) => !s.transactions.some((t) => t.name === 'Nothing'))).toBe(true);
});

test('a debt payment lowers that debt', async ({ page, errors }) => {
  const { saves } = await openApp(page, { route: 'debt' });
  await addTransaction(page, { amount: '200', name: 'Chase Visa payment', category: 'Debt Payment' });
  await waitForSave(saves, (s) => s.debts.find((d) => d.id === 'debt-visa')?.balance === 3000);
  await expect(page.getByText('$3,000 left')).toBeVisible();
  expect(errors).toEqual([]);
});

test('delete a transaction, then Undo brings it back', async ({ page, errors, isMobile }) => {
  const { saves, payload } = await openApp(page, { route: 'transactions' });
  const all = payload.transactions.length;
  const shown = page.getByText("Trader Joe's");
  await expect(shown.first()).toBeVisible();
  const before = await shown.count();
  await rowAction(page, isMobile, "Trader Joe's", 'Delete');
  await expect(shown).toHaveCount(before - 1);
  await waitForSave(saves, (s) => s.transactions.length === all - 1);
  await page.getByRole('button', { name: /Undo/ }).click();
  await expect(shown).toHaveCount(before);
  await waitForSave(saves, (s) => s === lastSave(saves) && s.transactions.length === all);
  expect(errors).toEqual([]);
});

test('edit a transaction amount', async ({ page, errors, isMobile }) => {
  const { saves } = await openApp(page, { route: 'transactions' });
  await rowAction(page, isMobile, 'Shell', 'Edit');
  const amount = page.getByLabel('Amount ($)');
  await amount.fill('47.99');
  await page.getByRole('button', { name: 'Save Changes' }).click();
  await waitForSave(saves, (s) => s.transactions.some((t) => t.amount === 47.99));
  await expect(page.getByText('−$48').first()).toBeVisible();
  expect(errors).toEqual([]);
});

test('mark an overdue bill as paid', async ({ page, errors }) => {
  const { saves } = await openApp(page, { route: 'subscriptions' });
  await page.getByRole('button', { name: 'Mark Rent as paid' }).click();
  await waitForSave(saves, (s) => s.transactions.some((t) => t.recurringId === 'rec-rent' && t.amount === 1200)
    && s.recurringItems.find((r) => r.id === 'rec-rent').nextDate === '2027-01-01');
  expect(errors).toEqual([]);
});

test('switch style and colour mode in Settings, and it sticks after reload', async ({ page, errors }) => {
  await openApp(page, { route: 'settings' });
  const html = page.locator('html');
  await expect(html).toHaveAttribute('data-theme', 'aura');
  for (const style of ['Pulse', 'Aura']) {
    // goto reloads; let Settings finish asking for its files first (WebKit gotcha).
    await page.waitForLoadState('networkidle');
    await page.goto('/#/settings');
    // The style list is folded, with the current style on its row.
    const styles = page.getByRole('button', { name: /^Style/ });
    if (await styles.getAttribute('aria-expanded') === 'false') await styles.click();
    await page.getByRole('radio', { name: new RegExp(`Add ${style} `) }).click();
    await expect(styles).toContainText(style);
    await expect(html).toHaveAttribute('data-theme', style.toLowerCase());
    await page.waitForTimeout(400);
    expect(errors, `${style}: ${errors.join('\n')}`).toEqual([]);
  }
  await page.waitForLoadState('networkidle');
  await page.goto('/#/settings');
  await page.getByRole('radio', { name: 'Dark', exact: true }).click();
  await expect(html).toHaveClass(/dark/);
  await page.waitForLoadState('networkidle'); // Settings asks for files as it opens (WebKit gotcha)
  await page.reload();
  await expect(html).toHaveClass(/dark/);
  await expect(html).toHaveAttribute('data-theme', 'aura');
});

test('check-in: answer each bill and finish', async ({ page, errors }) => {
  const { saves } = await openApp(page, { route: 'checkin' });
  const paid = page.getByRole('button', { name: 'Paid', exact: true });
  const count = await paid.count();
  for (let i = 0; i < count; i++) await paid.nth(0).click().catch(() => {});
  await page.getByRole('button', { name: 'Finish check-in' }).click();
  await waitForSave(saves, (s) => s.settings.lastCheckIn === '2026-12-07');
  expect(errors).toEqual([]);
});

test('Plan: update what you have now, and the page keeps working', async ({ page, errors }) => {
  const { saves } = await openApp(page, { scenario: 'noOnHand', route: 'plan' });
  await page.getByRole('button', { name: 'Add what you have now' }).first().click();
  const input = page.locator('#fr-onhand');
  await input.fill('725');
  await input.press('Enter');
  await waitForSave(saves, (s) => Number(s.settings.onHand?.amount) === 725);
  await expect(page.getByRole('button', { name: 'Try again' })).toHaveCount(0);
  await expect(page.getByText(/Essentials only today|Safe to spend/).first()).toBeVisible();
  expect(errors).toEqual([]);
});

test('Plan: accepting a trade-off asks first and is saved', async ({ page, errors }) => {
  const { saves } = await openApp(page, { scenario: 'full', route: 'plan' });
  await page.getByRole('button', { name: 'Do this' }).first().click();
  await waitForSave(saves, (s) => Boolean(s.settings.shortPlan));
  expect(errors).toEqual([]);
});

test('split calculator splits a typed amount', async ({ page, errors }) => {
  await openApp(page, { route: 'split' });
  await page.getByPlaceholder('0.00').fill('1234.57');
  await expect(page.getByText(/Not assigned/)).toHaveCount(1); // your plan alone, until you ask to compare
  await page.getByRole('radio', { name: 'All plans' }).click();
  // Flexible (from your own bills), Ideal, Conservative, Reconstruction and Emergency.
  await expect(page.getByText(/Not assigned/)).toHaveCount(5);
  expect(errors).toEqual([]);
});

test('Plan: the Flexible plan is used by default and explains itself', async ({ page, errors }) => {
  const { saves } = await openApp(page, { route: 'plan' });
  await page.getByRole('tab', { name: 'Your month' }).click();
  await page.getByRole('button', { name: /Suggested budget/ }).click();
  await expect(page.getByRole('radio', { name: /Flexible/ })).toBeChecked();
  await expect(page.getByText(/Built from your own bills/)).toBeVisible();
  await expect(page.getByText('Spend a bit more')).toBeVisible();
  await page.getByRole('radio', { name: 'Ideal' }).click();
  await waitForSave(saves, (s) => s.settings.planChoice === 'ideal');
  await expect(page.getByText(/You picked Ideal/)).toBeVisible();
  expect(errors).toEqual([]);
});

test('budget: use all suggested limits', async ({ page, errors }) => {
  const { saves } = await openApp(page, { route: 'budget' });
  await page.getByRole('button', { name: 'Review' }).click();
  await page.getByRole('button', { name: 'Use all suggested limits' }).click();
  await waitForSave(saves, (s) => s.budgetCategories.some((c) => c.name === 'Food' && Number(c.limit ?? c.budget ?? c.monthlyLimit) > 0));
  expect(errors).toEqual([]);
});

test('works offline from the last copy on this device', async ({ page, errors }) => {
  await openApp(page);
  // openApp only waits for the frame; the cloud copy must have loaded (and been kept on this
  // device) before the connection drops, or there is nothing local to reload from.
  await expect(page.getByText('Rent').first()).toBeVisible();
  await page.unroute('**/api/**');
  await page.route('**/api/**', (r) => r.abort('internetdisconnected'));
  await page.reload();
  await expect(page.getByRole('button', { name: 'Add transaction' }).first()).toBeVisible();
  await expect(page.getByText('Rent').first()).toBeVisible();
  // Safari's words for a request the reload or the lost connection cut off: "access control checks".
  expect(errors.filter((e) => !/internet|ERR_|\/api\/\S+ due to access control checks/.test(e))).toEqual([]);
});

test('add a debt from scratch (empty account)', async ({ page, errors }) => {
  const { saves } = await openApp(page, { scenario: 'empty', route: 'debt' });
  await page.getByRole('button', { name: /add debt/i }).first().click();
  await page.getByLabel('Debt Name').fill('Capital One');
  await page.getByLabel('Balance ($)').fill('1850.40');
  await page.getByLabel('APR (%)').fill('27.9');
  await page.getByLabel('Minimum Monthly Payment ($)').fill('55');
  await page.getByRole('button', { name: 'Add Debt', exact: true }).click();
  await waitForSave(saves, (s) => s.debts.some((d) => d.name === 'Capital One' && Number(d.balance) === 1850.4));
  await expect(page.getByText('Capital One').first()).toBeVisible();
  await expect(page.getByRole('button', { name: 'Try again' })).toHaveCount(0);
  expect(errors).toEqual([]);
});

test('add a monthly bill', async ({ page, errors }) => {
  const { saves } = await openApp(page, { route: 'subscriptions' });
  await page.getByRole('button', { name: '+ Add', exact: true }).click();
  await page.getByLabel('Name').fill('Gym');
  await page.getByLabel('Amount ($)').fill('29.99');
  await page.getByRole('button', { name: 'Add Recurring' }).click();
  await waitForSave(saves, (s) => s.recurringItems.some((r) => r.name === 'Gym' && Number(r.amount) === 29.99 && r.isActive));
  await expect(page.getByText('Gym').first()).toBeVisible();
  expect(errors).toEqual([]);
});

test('savings goal: create one and add money to it', async ({ page, errors }) => {
  const { saves } = await openApp(page, { scenario: 'noDebts', route: 'savings' });
  await page.getByRole('button', { name: /Add goal/i }).first().click();
  await page.getByLabel('Goal Name').fill('Holiday');
  await page.getByLabel('Target ($)').fill('600');
  await page.getByRole('button', { name: 'Add Goal', exact: true }).click();
  await waitForSave(saves, (s) => s.savingsGoals.some((g) => g.name === 'Holiday'));
  await page.getByRole('button', { name: '+ Add Funds' }).first().click();
  await page.getByLabel('Amount to add to Holiday').fill('75');
  await page.getByLabel('Amount to add to Holiday').press('Enter');
  await waitForSave(saves, (s) => s.savingsGoals.some((g) => g.name === 'Holiday' && Number(g.currentAmount) === 75));
  expect(errors).toEqual([]);
});

test('add sheet: "done" on the keyboard puts it away', async ({ page }) => {
  await openApp(page);
  await page.getByRole('button', { name: 'Add transaction' }).first().click();
  const desc = page.getByRole('dialog', { name: 'Add a transaction' }).getByLabel('Description');
  await desc.fill('Lunch');
  await desc.press('Enter');
  await expect(desc).not.toBeFocused();
  await expect(page.getByRole('dialog', { name: 'Add a transaction' })).toBeVisible();
});

test('add sheet: category chips only slide sideways, never up and down', async ({ page }) => {
  await openApp(page);
  await page.getByRole('button', { name: 'Add transaction' }).first().click();
  const sheet = page.getByRole('dialog', { name: 'Add a transaction' });
  for (const tab of ['Money out', 'Money in']) {
    await sheet.getByRole('tab', { name: tab }).click();
    const chips = sheet.getByRole('listbox', { name: 'Category' });
    // Pick the last chip so the selected (slightly bigger) chip is in the row.
    await chips.getByRole('option').last().click();
    // The picked chip grows with a small spring: measure it once that has finished.
    await chips.evaluate((el) => Promise.all(el.getAnimations({ subtree: true }).map((x) => x.finished.catch(() => {}))));
    const m = await chips.evaluate((el) => {
      el.scrollTop = 40;
      const cs = getComputedStyle(el);
      const row = el.getBoundingClientRect();
      const on = el.querySelector('.is-on').getBoundingClientRect();
      return { top: el.scrollTop, oy: cs.overflowY, sh: el.scrollHeight, ch: el.clientHeight, fits: on.top >= row.top && on.bottom <= row.bottom };
    });
    expect(m.top, `${tab}: row moved vertically`).toBe(0);
    expect(m.sh, `${tab}: chips taller than the row`).toBeLessThanOrEqual(m.ch);
    expect(m.fits, `${tab}: selected chip clipped`).toBe(true);
    if (m.oy !== 'visible') expect(m.oy).toBe('hidden');
  }
});

test('a change made on another device is merged, not lost', async ({ page, errors }) => {
  const { saves } = await openApp(page);
  // The phone in the other room added a transaction after this page loaded.
  let conflictSent = false;
  await page.route('**/api/save', async (route) => {
    if (conflictSent) return route.fallback();
    conflictSent = true;
    const body = route.request().postDataJSON();
    const theirs = {
      ...body.data,
      transactions: [{ id: 'other-device', type: 'expense', name: 'Bus pass', amount: 40, date: '2026-12-07', category: 'Transport', notes: '' },
        ...body.data.transactions.filter((t) => t.name !== 'Coffee beans')],
      updatedAt: Date.now() + 5,
    };
    return route.fulfill({ status: 409, contentType: 'application/json', body: JSON.stringify({ conflict: true, data: theirs }) });
  });
  await addTransaction(page, { amount: '4', name: 'Coffee beans', category: 'Food' });
  await waitForSave(saves, (s) => s.transactions.some((t) => t.name === 'Coffee beans') && s.transactions.some((t) => t.id === 'other-device'));
  expect(errors).toEqual([]);
});

for (const style of STYLES) {
  test(`${style}: tapping tabs quickly never errors`, async ({ page, errors }) => {
    await openApp(page, { style });
    for (let round = 0; round < 3; round++) {
      for (const hash of ['/transactions', '/budget', '/debt', '', '/plan', '/settings']) {
        await page.evaluate((h) => { window.location.hash = h; }, hash);
        await page.waitForTimeout(40);
      }
    }
    await page.waitForTimeout(800);
    await expect(page.getByRole('button', { name: 'Try again' })).toHaveCount(0);
    expect(errors).toEqual([]);
  });
}

test('a missed bill becomes a debt, and paying it back from Recurring lowers that debt', async ({ page, errors }) => {
  const { saves } = await openApp(page, { route: 'subscriptions' });
  const card = page.getByTestId('missed-bills');
  await expect(card).toContainText('Rent');
  await expect(card).toContainText('1 payment of $1,200 missed');
  await card.getByRole('button', { name: 'Add as debt' }).click();
  await waitForSave(saves, (s) => s.debts.some((d) => d.fromRecurringId === 'rec-rent' && d.balance === 1200 && d.apr === 0)
    && s.recurringItems.find((r) => r.id === 'rec-rent').nextDate === '2027-01-01');
  await expect(card).toHaveCount(0);

  await page.getByRole('button', { name: 'Pay back Rent' }).click();
  const amount = page.getByLabel('Amount');
  await amount.fill('200');
  await page.getByRole('button', { name: 'Pay $200' }).click();
  await waitForSave(saves, (s) => s.debts.some((d) => d.fromRecurringId === 'rec-rent' && d.balance === 1000)
    && s.transactions.some((t) => t.category === 'Debt Payment' && t.amount === 200 && t.debtId));
  await expect(page.getByText('$1,000 behind')).toBeVisible();
  await expect(page.getByText(/^1 missed payment: .*oldest partly paid$/)).toBeVisible();

  // An earlier month is added only when you pick it, and the monthly pay-back can be lowered.
  await page.getByRole('button', { name: 'Pay back Rent' }).click();
  const earlier = page.getByLabel('Missed an earlier month too?');
  await earlier.selectOption({ index: 1 });
  await page.getByRole('button', { name: 'Add $1,200' }).click();
  await waitForSave(saves, (s) => s.debts.some((d) => d.fromRecurringId === 'rec-rent' && d.balance === 2200 && d.missedDates.length === 2));
  const monthly = page.getByLabel('Planned to pay back each month');
  await monthly.fill('300');
  await monthly.blur();
  await waitForSave(saves, (s) => s.debts.some((d) => d.fromRecurringId === 'rec-rent' && d.minPayment === 300));
  await page.keyboard.press('Escape');
  await expect(page.getByText(/^2 missed payments: /)).toBeVisible();

  await page.goto('/#/debt');
  await expect(page.getByText('Rent (missed payments)').first()).toBeVisible();
  await expect(page.getByText('Missed Rent payments').first()).toBeVisible();
  expect(errors).toEqual([]);
});

test('a missed bill you did pay is logged for its due date', async ({ page, errors }) => {
  const { saves } = await openApp(page, { route: 'subscriptions' });
  await page.getByTestId('missed-bills').getByRole('button', { name: 'I paid it' }).click();
  await waitForSave(saves, (s) => s.transactions.some((t) => t.recurringId === 'rec-rent' && t.date === '2026-12-01')
    && !s.debts.some((d) => d.fromRecurringId));
  expect(errors).toEqual([]);
});
