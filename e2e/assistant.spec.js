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
  await page.locator('.nt').getByRole('button', { name: 'Undo' }).click();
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

// A small receipt-coloured PNG, made for these tests.
const RECEIPT_PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAACgAAAAeCAIAAADRv8uKAAAALElEQVR4nO3NMQ0AAAgDsPnXhgUsoAEZcDTp30zXiYjFYrFYLBaLxWKx+G+8oJckhf2EjAsAAAAASUVORK5CYII=', 'base64');

test('reads a photo you attach, sends your history, and logs the receipt only when you tap Add', async ({ page, errors }) => {
  const data = SCENARIOS.full();
  data.settings.aiEnabled = true;
  const { saves, aiCalls } = await openApp(page, {
    data,
    ai: async () => ({
      chat: {
        reply: 'That receipt is from Target on Dec 6 for $42.18. Tap Add to log it.',
        proposals: [{ kind: 'add_transaction', name: 'Target', amount: 42.18, date: '2026-12-06', type: 'expense', category: 'Shopping' }],
      },
    }),
  });
  const sheet = await openAssistant(page);
  const send = sheet.getByRole('button', { name: 'Send' });
  await expect(send).toBeDisabled();
  await sheet.locator('input[type="file"]').setInputFiles({ name: 'receipt.png', mimeType: 'image/png', buffer: RECEIPT_PNG });
  await expect(sheet.getByAltText('Photo to send')).toBeVisible();
  await expect(send).toBeEnabled(); // a photo alone can be sent
  await send.click();
  await expect(sheet.getByText('That receipt is from Target')).toBeVisible();
  await expect(sheet.locator('.as-msg.is-me img')).toHaveCount(1);
  await expect(sheet.getByAltText('Photo to send')).toHaveCount(0);

  const sent = aiCalls[0];
  const last = sent.messages.at(-1);
  expect(last.role).toBe('user');
  expect(last.images).toHaveLength(1);
  expect(last.images[0].type).toBe('image/jpeg');
  expect(last.images[0].data).toMatch(/^[A-Za-z0-9+/]+=*$/);
  expect(last.images[0].url).toBeUndefined(); // only the photo itself, not the thumbnail copy
  // History so it can answer questions about the past.
  expect(sent.facts.history.paydays.length).toBeGreaterThan(0);
  expect(sent.facts.history.payPeriods[0].current).toBe(true);
  expect(sent.facts.history.recent[0]).toMatch(/^\d{4}-\d{2}-\d{2} [+-]\d/);

  const card = sheet.locator('.as-card').filter({ hasText: 'Target' });
  await expect(card).toContainText('$42.18');
  expect(saves.some((s) => s.transactions?.some((t) => t.amount === 42.18))).toBe(false); // nothing saved yet
  await card.getByRole('button', { name: 'Add' }).click();
  await waitForSave(saves, (s) => s.transactions.some((t) => t.name === 'Target' && t.amount === 42.18 && t.date === '2026-12-06' && t.category === 'Shopping'));

  // A follow-up sends the photo again so the AI can still see it.
  await sheet.getByLabel('Message the assistant').fill('What was the biggest item?');
  await send.click();
  await expect.poll(() => aiCalls.length).toBe(2);
  expect(aiCalls[1].messages.find((m) => m.images)?.images).toHaveLength(1);
  expect(errors).toEqual([]);
});

test('a photo can be removed before sending, and at most 3 wait at once', async ({ page }) => {
  const data = SCENARIOS.full();
  data.settings.aiEnabled = true;
  await openApp(page, { data, ai: async () => ({ chat: { reply: 'ok', proposals: [] } }) });
  const sheet = await openAssistant(page);
  const files = [1, 2, 3, 4].map((i) => ({ name: `p${i}.png`, mimeType: 'image/png', buffer: RECEIPT_PNG }));
  await sheet.locator('input[type="file"]').setInputFiles(files);
  await expect(sheet.getByAltText('Photo to send')).toHaveCount(3);
  await expect(sheet.getByText('Up to 3 photos at a time.')).toBeVisible();
  await expect(sheet.getByRole('button', { name: 'Add a photo' })).toBeDisabled();
  await sheet.getByRole('button', { name: 'Remove photo' }).first().click();
  await expect(sheet.getByAltText('Photo to send')).toHaveCount(2);
});

test('the chat is deleted 25 minutes after you close it, and kept if you come back sooner', async ({ page }) => {
  await openApp(page, {});
  let sheet = await openAssistant(page);
  await sheet.getByRole('button', { name: 'When will I be debt-free?' }).click();
  await expect(sheet.locator('.as-msg.is-bot')).toHaveCount(1);
  await sheet.getByRole('button', { name: 'Close' }).click();
  await expect(sheet).toBeHidden();

  await page.clock.fastForward('10:00');
  sheet = await openAssistant(page);
  await expect(sheet.locator('.as-msg.is-bot')).toHaveCount(1); // still there after 10 minutes
  await sheet.getByRole('button', { name: 'Close' }).click();
  await expect(sheet).toBeHidden();

  await page.clock.fastForward('26:00');
  sheet = await openAssistant(page);
  await expect(sheet.locator('.as-msg')).toHaveCount(0);
  await expect(sheet.getByText('Ask about your money, or tell me what to add.')).toBeVisible();

  // New chat deletes it straight away.
  await sheet.getByRole('button', { name: 'What can I spend today?' }).click();
  await sheet.getByRole('button', { name: 'New chat' }).click();
  await expect(sheet.locator('.as-msg')).toHaveCount(0);
});

test('changes a bill, fixes an entry and removes one only when you tap, with Undo (Dec 19 2026)', async ({ page, errors }) => {
  const data = SCENARIOS.full();
  data.settings.aiEnabled = true;
  const today = data.transactions.find((t) => t.name === 'Shell').date;
  const { saves } = await openApp(page, {
    data,
    ai: async () => ({
      chat: {
        reply: 'Here are the changes. Tap Save or Remove on each one.',
        proposals: [
          { kind: 'delete_recurring', name: 'Spotify' },
          { kind: 'update_recurring', name: 'Phone', newAmount: 65 },
          { kind: 'update_transaction', name: 'Shell', date: today, amount: 38.5, newAmount: 41.2 },
          { kind: 'delete_transaction', name: "Trader Joe's", date: today, amount: 46.2 },
        ],
      },
    }),
  });
  const sheet = await openAssistant(page);
  await sheet.getByLabel('Message the assistant').fill('I cancelled Spotify, my phone is $65 now, Shell today was 41.20 and delete today’s Trader Joe’s');
  await sheet.getByRole('button', { name: 'Send' }).click();
  await expect(sheet.getByText('Here are the changes.')).toBeVisible();

  const spotify = sheet.locator('.as-card').filter({ hasText: 'Remove subscription: Spotify' });
  await expect(spotify).toContainText('$11.99');
  await spotify.getByRole('button', { name: 'Remove' }).click();
  await waitForSave(saves, (s) => !s.recurringItems.some((r) => r.id === 'rec-spotify'));
  await expect(sheet.getByText('Removed', { exact: true })).toBeVisible();
  await page.locator('.nt').getByRole('button', { name: 'Undo' }).click();
  await expect.poll(() => lastSave(saves).recurringItems.some((r) => r.id === 'rec-spotify'), { timeout: 10_000 }).toBe(true);

  const phone = sheet.locator('.as-card').filter({ hasText: 'Change Phone' });
  await expect(phone).toContainText('$55 → $65');
  await phone.getByRole('button', { name: 'Save' }).click();
  await waitForSave(saves, (s) => s.recurringItems.some((r) => r.id === 'rec-phone' && r.amount === 65));

  const shell = sheet.locator('.as-card').filter({ hasText: 'Fix spending: Shell' });
  await expect(shell).toContainText('$38.50 → $41.20');
  await shell.getByRole('button', { name: 'Save' }).click();
  await waitForSave(saves, (s) => s.transactions.some((t) => t.name === 'Shell' && t.date === today && t.amount === 41.2));

  const tj = sheet.locator('.as-card').filter({ hasText: 'Remove spending entry' });
  await expect(tj).toContainText('Trader Joe');
  const before = lastSave(saves).transactions.length;
  await tj.getByRole('button', { name: 'Remove' }).click();
  await waitForSave(saves, (s) => s.transactions.length === before - 1);
  expect(errors).toEqual([]);
});

test('a busy moment is retried quietly; if it stays busy, Try again sends the question again', async ({ page, errors }) => {
  const data = SCENARIOS.full();
  data.settings.aiEnabled = true;
  let busy = 1;
  const { aiCalls } = await openApp(page, {
    data,
    ai: async () => (busy-- > 0 ? { __status: 503, error: 'busy' } : { chat: { reply: 'Back again: you spent $412 this week.', proposals: [] } }),
  });
  const sheet = await openAssistant(page);
  await sheet.getByLabel('Message the assistant').fill('What did I spend this week?');
  await sheet.getByRole('button', { name: 'Send' }).click();
  await expect(sheet.getByText('Back again: you spent $412 this week.')).toBeVisible({ timeout: 10_000 });
  expect(aiCalls).toHaveLength(2);
  await expect(sheet.getByRole('alert')).toHaveCount(0);

  busy = 2; // the first try and the quiet retry both busy
  await sheet.getByLabel('Message the assistant').fill('And last week?');
  await sheet.getByRole('button', { name: 'Send' }).click();
  await expect(sheet.getByRole('alert')).toContainText('busy', { timeout: 10_000 });
  expect(aiCalls).toHaveLength(4);
  await sheet.getByRole('button', { name: 'Try again' }).click();
  await expect(sheet.getByText('Back again: you spent $412 this week.')).toHaveCount(2);
  expect(aiCalls).toHaveLength(5);
  expect(aiCalls[4].messages.at(-1)).toMatchObject({ role: 'user', content: 'And last week?' });
  // The question isn't doubled in the conversation sent to the AI.
  expect(aiCalls[4].messages.filter((m) => m.content === 'And last week?')).toHaveLength(1);
  await expect(sheet.getByRole('alert')).toHaveCount(0);
  expect(errors).toEqual([]);
});

test('the money brain answers decisions on the device, shows its working, and saves only on tap (Dec 24 2026)', async ({ page, errors }) => {
  const data = SCENARIOS.full();
  data.settings.aiEnabled = true;
  const { saves, aiCalls } = await openApp(page, { data, ai: async () => ({ chat: { reply: 'AI reply', proposals: [] } }) });
  const sheet = await openAssistant(page);
  const last = () => sheet.locator('.as-msg.is-bot').last();

  await sheet.getByLabel('Message the assistant').fill('Can I afford $40 for dinner tonight?');
  await sheet.getByRole('button', { name: 'Send' }).click();
  await expect(last()).toContainText(/^(Yes|Not|Only)/);
  await expect(last()).toContainText('Worked out on this device');
  await last().getByText('How I worked it out').click();
  await expect(last()).toContainText('Spare until payday');

  await sheet.getByRole('button', { name: 'What should I do next?' }).click();
  await expect(last()).toContainText(/matters? most right now|Nothing needs you/);

  await sheet.getByLabel('Message the assistant').fill('What if I paid $100 more a month?');
  await sheet.getByRole('button', { name: 'Send' }).click();
  await expect(last()).toContainText(/sooner|debt-free/);
  const card = last().locator('.as-card').filter({ hasText: 'Extra toward debt each month' });
  await expect(card).toContainText('$50 → $150');
  await card.getByRole('button', { name: 'Save' }).click();
  await waitForSave(saves, (s) => s.settings.extraDebtPayment === 150);

  // None of that went to the AI. An open question still does, with the brain's moves.
  expect(aiCalls).toHaveLength(0);
  await sheet.getByLabel('Message the assistant').fill('Where does most of my money go?');
  await sheet.getByRole('button', { name: 'Send' }).click();
  await expect(sheet.getByText('AI reply')).toBeVisible();
  expect(aiCalls).toHaveLength(1);
  expect(Array.isArray(aiCalls[0].facts.moves)).toBe(true);
  expect(errors).toEqual([]);
});

test('a two-step card plan is judged as a whole, and "should I do that" still means the plan (Dec 24 2026)', async ({ page, errors }) => {
  const data = SCENARIOS.full();
  data.settings.aiEnabled = true;
  const { aiCalls } = await openApp(page, { data, ai: async () => ({ chat: { reply: 'AI reply', proposals: [] } }) });
  const sheet = await openAssistant(page);
  const last = () => sheet.locator('.as-msg.is-bot').last();
  const send = async (q) => {
    await sheet.getByLabel('Message the assistant').fill(q);
    await sheet.getByRole('button', { name: 'Send' }).click();
  };

  await send('I have 300 for debt, thinking to pay some of my Chase card then use it for the car loan payment for cash back');
  await expect(last()).toContainText('that plan works');
  await expect(last()).toContainText('Pay Chase Visa today');
  await expect(last()).toContainText('Put Car loan on the card by');
  // A long answer opens at its first line.
  await expect(last().locator('p').first()).toBeInViewport({ ratio: 0.2 });
  await send('Should I do that or do I have more urgent debt to pay');
  await expect(sheet.locator('.as-msg.is-bot')).toHaveCount(2);
  await expect(last()).toContainText('that plan works');
  expect(aiCalls).toHaveLength(0);

  // Anything else goes to the AI with the plan worked out.
  await send('Is the cash back worth the interest?');
  await expect(sheet.getByText('AI reply')).toBeVisible();
  expect(aiCalls[0].facts.plan).toMatchObject({ chargeFits: true });
  expect(errors).toEqual([]);
});

for (const [who, account, text] of [
  ['the owner', { ...ACCOUNT, admin: true, aiServer: 'own' }, /goes to your own AI server, before you ask anything/],
  ['anyone else', { ...ACCOUNT, aiServer: 'owner' }, /goes to an AI server run by this app’s owner, before you ask anything/],
]) {
  test(`Faster answers is off until ${who} turns it on, then sends the summary when the chat opens (Dec 25 2026)`, async ({ page, errors }) => {
    const data = SCENARIOS.full();
    data.settings.aiEnabled = true;
    let finishReading;
    const { aiCalls, saves } = await openApp(page, {
      data,
      account,
      ai: async (body) => {
        if (body.action === 'warm') { await new Promise((r) => { finishReading = r; }); return { warm: true }; }
        return { chat: { reply: 'Mostly on rent.', proposals: [] } };
      },
    });
    const sheet = await openAssistant(page);
    await expect(sheet.getByText(text)).toBeVisible();
    const toggle = sheet.getByRole('switch', { name: 'Faster answers' });
    await expect(toggle).toHaveAttribute('aria-checked', 'false');
    await page.waitForTimeout(1500);
    expect(aiCalls).toHaveLength(0); // nothing leaves before they choose it
    if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}-${account.aiServer}.png` });

    await toggle.click();
    await waitForSave(saves, (s) => s.settings.aiReadAhead === true);
    await expect.poll(() => aiCalls.length).toBe(1);
    expect(aiCalls[0].action).toBe('warm');
    expect(aiCalls[0].messages).toBeUndefined();

    // A question asked meanwhile waits for it, then goes with the same summary.
    await sheet.getByLabel('Message the assistant').fill('Where does most of my money go?');
    await sheet.getByRole('button', { name: 'Send' }).click();
    await expect(sheet.getByLabel('Thinking')).toBeVisible();
    expect(aiCalls).toHaveLength(1);
    finishReading();
    await expect(sheet.getByText('Mostly on rent.')).toBeVisible();
    expect(aiCalls.map((c) => c.action)).toEqual(['warm', 'chat']);
    const summary = ({ page: _page, plan: _plan, ...rest }) => JSON.stringify(rest);
    expect(summary(aiCalls[1].facts)).toBe(summary(aiCalls[0].facts));

    // Off again in Settings: opening the chat sends nothing.
    await sheet.getByRole('button', { name: 'Close' }).click();
    await page.goto('/#/settings');
    await page.getByRole('switch', { name: 'Faster answers' }).click();
    await waitForSave(saves, (s) => s.settings.aiReadAhead === false);
    await openAssistant(page);
    await page.waitForTimeout(1500);
    expect(aiCalls).toHaveLength(2);
    expect(errors).toEqual([]);
  });
}

test('Faster answers isn’t offered while the owner’s server isn’t in use', async ({ page }) => {
  const data = SCENARIOS.full();
  data.settings.aiEnabled = true;
  data.settings.aiReadAhead = true;
  const { aiCalls } = await openApp(page, { data, ai: async () => ({ warm: true }) });
  const sheet = await openAssistant(page);
  await expect(sheet.getByText(/Typed questions and photos are sent with a summary/)).toBeVisible();
  await expect(sheet.getByRole('switch')).toHaveCount(0);
  await page.waitForTimeout(1500);
  expect(aiCalls).toHaveLength(0);
});

test('Admin: a made-up question has to pass before the assistant uses your server', async ({ page, errors }) => {
  const aiServer = { ready: true, on: false, testedAt: null, result: null };
  await openApp(page, { account: { ...ACCOUNT, admin: true } });
  const actions = [];
  await page.route('**/api/admin', async (route) => {
    if (route.request().method() === 'POST') {
      const { action } = route.request().postDataJSON();
      actions.push(action);
      Object.assign(aiServer, { on: action === 'ai_server_test', result: { ok: true, warmMs: 17200, askMs: 3100, model: 'phi4-mini' } });
      return route.fulfill({ json: { ok: true } });
    }
    return route.fulfill({ json: { totals: { accounts: 0, signups30: 0, logins30: 0, active7: 0, newFeedback: 0 }, days: ['2026-12-25'], series: { signups: [0], logins: [0], active: [0] }, features: [], accounts: [], invites: [], access: [], feedback: [], safety: {}, aiServer } });
  });
  await page.goto('/#/admin');
  await page.getByRole('button', { name: /^People/ }).or(page.getByRole('tab', { name: /^People/ })).first().click();
  const card = page.getByRole('region', { name: 'Your AI server' });
  await expect(card).toContainText('Off.');
  await card.getByRole('button', { name: 'Test and switch on' }).click();
  await expect(card).toContainText('Test passed: 17 s to get ready, then 3.1 s to answer.');
  if (process.env.SHOT) await card.screenshot({ path: `${process.env.SHOT}-admin.png` });
  await card.getByRole('button', { name: 'Switch off' }).click();
  await expect(card).toContainText('Off.');
  expect(actions).toEqual(['ai_server_test', 'ai_server_off']);
  expect(errors).toEqual([]);
});


test('spending mentioned with a question is counted and offered to log, even if the AI forgets it (Dec 25 2026)', async ({ page, errors }) => {
  const data = SCENARIOS.full();
  data.settings.aiEnabled = true;
  const { aiCalls, saves } = await openApp(page, { data, ai: async () => ({ chat: { reply: 'You’re fine until payday.', proposals: [] } }) });
  const sheet = await openAssistant(page);
  const send = async (q) => {
    await sheet.getByLabel('Message the assistant').fill(q);
    await sheet.getByRole('button', { name: 'Send' }).click();
  };
  await send('I spent 23.50 at Chipotle, am I ok until payday?');
  await expect(sheet.getByText('Tap Add to log the $23.50 at Chipotle.')).toBeVisible();
  await expect(sheet.getByText('Log spending: Chipotle')).toBeVisible();
  expect(aiCalls[0].messages.at(-1).content).toBe('I spent 23.50 at Chipotle, am I ok until payday?');
  expect(saves.some((s) => s.transactions.some((t) => t.name === 'Chipotle' && t.amount === 23.5))).toBe(false);
  await sheet.locator('.as-card').filter({ hasText: 'Chipotle' }).getByRole('button', { name: 'Add' }).click();
  await waitForSave(saves, (s) => s.transactions.some((t) => t.name === 'Chipotle' && t.amount === 23.5 && t.type === 'expense'));

  // Answered on the phone: the spending is taken off first, and nothing goes to the AI.
  await send('I spent 18.25 at Walgreens, what can I spend today?');
  await expect(sheet.getByText(/Tap Add to log (it|the \$18\.25 at Walgreens)\./)).toBeVisible();
  await expect(sheet.getByText('Log spending: Walgreens')).toBeVisible();
  expect(aiCalls).toHaveLength(1);
  expect(errors).toEqual([]);
});

test('an answer shows as it’s written, then its cards arrive (Dec 27 2026)', async ({ page, errors }) => {
  const data = SCENARIOS.full();
  data.settings.aiEnabled = true;
  // A route can't answer in pieces, so the page's own fetch does.
  await page.addInitScript(() => {
    const real = window.fetch;
    window.fetch = (url, init) => {
      if (!String(url).includes('/api/ai')) return real(url, init);
      window.askedToStream = JSON.parse(init.body).stream;
      const enc = new TextEncoder();
      return Promise.resolve(new Response(new ReadableStream({
        start(c) { window.piece = (d) => (d ? c.enqueue(enc.encode(`${JSON.stringify(d)}\n`)) : c.close()); },
      }), { headers: { 'Content-Type': 'application/x-ndjson' } }));
    };
  });
  await openApp(page, { data });
  const sheet = await openAssistant(page);
  await sheet.getByLabel('Message the assistant').fill('Where does most of my money go?');
  await sheet.getByRole('button', { name: 'Send' }).click();
  await expect(sheet.getByLabel('Thinking')).toBeVisible();
  await expect.poll(() => page.evaluate(() => window.askedToStream)).toBe(true);

  await page.evaluate(() => window.piece({ partial: 'Mostly on' }));
  await expect(sheet.getByText('Mostly on')).toBeVisible();
  await expect(sheet.getByLabel('Thinking')).toBeHidden();
  // A long one is followed only until its first line reaches the top, so it can be read from the start.
  const long = Array.from({ length: 60 }, (_, i) => `Line ${i + 1} of the answer.`).join('\n');
  for (const n of [200, 700, 1500]) await page.evaluate((t) => window.piece({ partial: t }), long.slice(0, n));
  await expect(sheet.locator('.as-writing')).toContainText('Line 50');
  const gap = await sheet.locator('.as-writing').evaluate((el) => el.getBoundingClientRect().top - el.closest('.as-list').getBoundingClientRect().top);
  expect(gap).toBeGreaterThanOrEqual(0);

  // Another model takes over: back to the dots, then the finished answer once.
  await page.evaluate(() => window.piece({ partial: '' }));
  await expect(sheet.getByLabel('Thinking')).toBeVisible();
  await page.evaluate(() => { window.piece({ status: 200, body: { chat: { reply: 'Mostly on rent.', proposals: [{ kind: 'set_budget', category: 'Food', amount: 300 }] } } }); window.piece(null); });
  await expect(sheet.getByText('Mostly on rent.')).toHaveCount(1);
  await expect(sheet.locator('.as-writing')).toHaveCount(0);
  await expect(sheet.locator('.as-card')).toHaveCount(1);
  expect(errors).toEqual([]);
});

test('spending on its own is offered to log at once, without the AI (Dec 27 2026)', async ({ page, errors }) => {
  const data = SCENARIOS.full();
  const { aiCalls, saves } = await openApp(page, { data });
  const sheet = await openAssistant(page);
  await sheet.getByLabel('Message the assistant').fill('I spent $23.50 at Chipotle today');
  await sheet.getByRole('button', { name: 'Send' }).click();
  await expect(sheet.locator('.as-msg.is-bot').last()).toContainText('Got it, $23.50 at Chipotle.');
  expect(aiCalls).toHaveLength(0);
  expect(saves.some((s) => s.transactions?.some((t) => t.amount === 23.5))).toBe(false); // only after a tap
  await sheet.locator('.as-card').getByRole('button', { name: 'Add' }).click();
  await waitForSave(saves, (s) => s.transactions.some((t) => t.name === 'Chipotle' && t.amount === 23.5));
  expect(errors).toEqual([]);
});

test('"I used up $1200 from it" offers the change, asks which money when unsure, and Undo puts it back', async ({ page, errors }) => {
  const data = SCENARIOS.full();
  data.savingsGoals = [
    { id: 'g1', name: 'Starter fund', targetAmount: 2000, currentAmount: 1500, color: '#10b981', icon: '🏦' },
    { id: 'g2', name: 'Summer trip', targetAmount: 3000, currentAmount: 1300, color: '#10b981', icon: '🏖️' },
  ];
  const { saves, aiCalls } = await openApp(page, { data });
  const sheet = await openAssistant(page);
  await sheet.getByLabel('Message the assistant').fill('Change it I used up $1200 from it');
  await sheet.getByRole('button', { name: 'Send' }).click();
  await expect(sheet.getByText('Where did the $1,200 come from?')).toBeVisible();
  await sheet.getByRole('button', { name: /Starter fund \(\$1,500\)/ }).click();
  const card = sheet.locator('.as-card').last();
  await expect(card).toContainText('Was$1,500');
  await expect(card).toContainText('Now$300');
  await expect(sheet.locator('.as-picks')).toHaveCount(0);
  await page.screenshot({ path: test.info().outputPath('change.png') });
  await card.getByRole('button', { name: 'Save' }).click();
  await waitForSave(saves, (s) => s.savingsGoals?.find((g) => g.id === 'g1')?.currentAmount === 300);
  await page.getByRole('button', { name: 'Undo' }).click();
  await waitForSave(saves.slice(-1), () => lastSave(saves).savingsGoals.find((g) => g.id === 'g1').currentAmount === 1500);
  expect(aiCalls).toHaveLength(0);
  expect(errors).toEqual([]);
});

test('an AI answer is laid out in short lines without repeating itself', async ({ page }) => {
  const data = SCENARIOS.full();
  data.settings.aiEnabled = true;
  const replies = ['Your internet is $60 a month. It is due on the 14th. It comes out of checking.', 'Your internet is $60 a month. It went up by $5 in October.'];
  await openApp(page, { data, ai: async () => ({ chat: { reply: replies.shift(), proposals: [] } }) });
  const sheet = await openAssistant(page);
  const send = async (t) => { await sheet.getByLabel('Message the assistant').fill(t); await sheet.getByRole('button', { name: 'Send' }).click(); };
  await send('tell me about my internet');
  const last = sheet.locator('.as-msg.is-bot').last();
  await expect(last.locator('b')).toHaveText('$60');
  await expect(last.locator('li')).toHaveCount(2);
  await page.screenshot({ path: test.info().outputPath('layout.png') });
  await send('did the internet price change');
  await expect(last).toHaveText('It went up by $5 in October.');
});

test('never says it saved something: a card that fits nothing is dropped, and one that fits says to tap', async ({ page, errors }) => {
  const data = SCENARIOS.full();
  data.settings.aiEnabled = true;
  const replies = [
    { reply: 'I took Hulu off. I removed Hulu from your bills.', proposals: [{ kind: 'delete_recurring', name: 'Hulu' }] },
    { reply: 'I added Hulu to your subscriptions.', proposals: [{ kind: 'add_recurring', name: 'Hulu', amount: 9.99, frequency: 'monthly', type: 'subscription' }] },
  ];
  const { saves } = await openApp(page, { data, ai: async () => ({ chat: replies.shift() }) });
  const sheet = await openAssistant(page);
  const send = async (t) => { await sheet.getByLabel('Message the assistant').fill(t); await sheet.getByRole('button', { name: 'Send' }).click(); };
  const last = sheet.locator('.as-msg.is-bot').last();
  await send('remove hulu please');
  await expect(last).toContainText('Nothing changed in your app.');
  await expect(sheet.locator('.as-card')).toHaveCount(0);
  await send('add hulu 9.99 monthly');
  await expect(last).toContainText('Check it, then tap Add.');
  await expect(last).not.toContainText('I added');
  await expect(last.locator('.as-card').getByRole('button', { name: 'Add' })).toBeVisible();
  expect(saves.some((s) => s.recurringItems?.some((r) => r.name === 'Hulu'))).toBe(false);
  expect(errors).toEqual([]);
});
