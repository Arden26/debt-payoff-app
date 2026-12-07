/**
 * The assistant: opens from every style's header, answers the quick questions from the app's own
 * numbers (no AI), and saves what the AI suggests only when you tap Add, with Undo.
 */
import { test, expect, openApp, STYLES, SCENARIOS, ACCOUNT } from './fixtures.js';

const waitForSave = (saves, pred) => expect.poll(() => saves.some(pred), { timeout: 10_000 }).toBe(true);
const lastSave = (saves) => saves[saves.length - 1];

async function openAssistant(page) {
  await page.getByRole('button', { name: 'Ask the assistant' }).filter({ visible: true }).first().click();
  const sheet = page.getByRole('dialog', { name: 'Assistant' });
  await expect(sheet).toBeVisible();
  return sheet;
}

for (const style of STYLES) {
  test(`${style}: opens from the header and answers quick questions without the AI`, async ({ page, errors }) => {
    const { aiCalls } = await openApp(page, { style, route: 'debt' });
    const sheet = await openAssistant(page);
    await sheet.getByRole('button', { name: 'What can I spend today?' }).click();
    await expect(sheet.locator('.as-msg.is-bot').last()).toContainText(/a day until payday/);
    await sheet.getByRole('button', { name: 'When will I be debt-free?' }).click();
    await expect(sheet.locator('.as-msg.is-bot').last()).toContainText(/Debt-free by/);
    // Typed, but plainly a quick question: still answered locally.
    await sheet.getByLabel('Message the assistant').fill('what’s due this week?');
    await sheet.getByRole('button', { name: 'Send' }).click();
    await expect(sheet.locator('.as-msg.is-bot').last()).toContainText(/due in the next 7 days|Nothing in the next 7 days/);
    expect(aiCalls).toHaveLength(0);
    await sheet.getByRole('button', { name: 'Close' }).click();
    await expect(sheet).toBeHidden();
    expect(errors).toEqual([]);
  });
}

test('fills in a debt and a recurring payment you confirm, with Undo', async ({ page, errors }) => {
  const data = SCENARIOS.full();
  data.settings.aiEnabled = true;
  const { saves, aiCalls } = await openApp(page, {
    data,
    ai: async () => ({
      chat: {
        reply: 'Here they are. Tap Add to save each one.',
        proposals: [
          { kind: 'add_debt', name: 'Amex Gold', balance: 1850, apr: 22.9, minPayment: 45, dueDay: 12, debtKind: 'card' },
          { kind: 'add_recurring', name: 'Car payment', amount: 310, frequency: 'monthly', date: '2026-12-28', type: 'bill', debt: 'Car loan' },
        ],
      },
    }),
  });
  const sheet = await openAssistant(page);
  await sheet.getByLabel('Message the assistant').fill('Add my Amex Gold, $1,850 at 22.9%, $45 min due the 12th, and my car payment $310 on the 28th');
  await sheet.getByRole('button', { name: 'Send' }).click();
  await expect(sheet.getByText('Here they are.')).toBeVisible();

  // What was sent: the question and a summary of the numbers, not raw transactions.
  expect(aiCalls).toHaveLength(1);
  expect(aiCalls[0].action).toBe('chat');
  expect(aiCalls[0].messages.at(-1)).toMatchObject({ role: 'user' });
  expect(aiCalls[0].facts.debt.debts.map((d) => d.name)).toContain('Chase Visa');
  expect(aiCalls[0].transactions).toBeUndefined();

  const debtCard = sheet.locator('.as-card').filter({ hasText: 'Add debt: Amex Gold' });
  await expect(debtCard).toContainText('$1,850');
  await expect(debtCard).toContainText('22.9%');
  await debtCard.getByRole('button', { name: 'Add' }).click();
  await waitForSave(saves, (s) => s.debts.some((d) => d.name === 'Amex Gold' && d.balance === 1850 && d.apr === 22.9));
  await expect(sheet.getByText('Saved')).toBeVisible();

  // Undo takes it back out.
  await page.locator('.ux-toast').getByRole('button', { name: 'Undo' }).click();
  await expect.poll(() => lastSave(saves).debts.some((d) => d.name === 'Amex Gold'), { timeout: 10_000 }).toBe(false);
  await expect(sheet.locator('.as-card').filter({ hasText: 'Add debt: Amex Gold' })).toBeVisible();

  const billCard = sheet.locator('.as-card').filter({ hasText: 'Car payment' });
  await expect(billCard).toContainText('Car loan');
  await billCard.getByRole('button', { name: 'Add' }).click();
  await waitForSave(saves, (s) => s.recurringItems.some((r) => r.name === 'Car payment' && r.debtId === 'debt-car' && r.nextDate === '2026-12-28' && r.category === 'Debt Payment'));
  expect(errors).toEqual([]);
});

test('asks before turning the AI on, then answers', async ({ page, errors }) => {
  const { saves, aiCalls } = await openApp(page, {
    scenario: 'full',
    ai: async () => ({ chat: { reply: 'Your biggest spending is Trader Joe’s.', proposals: [] } }),
  });
  const sheet = await openAssistant(page);
  await sheet.getByLabel('Message the assistant').fill('Where does most of my money go?');
  await sheet.getByRole('button', { name: 'Send' }).click();
  await expect(sheet.getByRole('button', { name: 'Turn on AI and ask' })).toBeVisible();
  expect(aiCalls).toHaveLength(0);
  await sheet.getByRole('button', { name: 'Turn on AI and ask' }).click();
  await expect(sheet.getByText('Your biggest spending is Trader Joe’s.')).toBeVisible();
  expect(aiCalls).toHaveLength(1);
  await waitForSave(saves, (s) => s.settings.aiEnabled === true);
  expect(errors).toEqual([]);
});

test('says why when the AI is unavailable, and keeps working', async ({ page, errors }) => {
  const data = SCENARIOS.empty();
  data.settings.aiEnabled = true;
  await openApp(page, { data });
  const sheet = await openAssistant(page);
  await sheet.getByLabel('Message the assistant').fill('How do I get out of debt faster?');
  await sheet.getByRole('button', { name: 'Send' }).click();
  await expect(sheet.getByRole('alert')).toBeVisible();
  await sheet.getByRole('button', { name: 'How’s this month going?' }).click();
  await expect(sheet.locator('.as-msg.is-bot').last()).toContainText('Nothing logged');
  expect(errors).toEqual([]);
});

for (const style of STYLES) {
  test(`${style}: hidden for accounts without assistant access`, async ({ page, errors }) => {
    await openApp(page, { style, account: { ...ACCOUNT, ai: false } });
    await expect(page.getByRole('button', { name: 'Add transaction' }).first()).toBeVisible();
    await expect(page.getByRole('button', { name: 'Ask the assistant' })).toHaveCount(0);
    expect(errors).toEqual([]);
  });
}
