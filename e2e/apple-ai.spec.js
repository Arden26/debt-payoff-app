/**
 * Apple's on-device AI as a third choice (src/lib/appleAi.js). The phone's side is faked; the real
 * model is tested with scripts/apple-ai. What matters most here: picked, nothing goes to a server.
 */
import { test, expect, openApp, ACCOUNT } from './fixtures.js';

const FRIEND = { ...ACCOUNT, admin: false, ai: true, cloud: false, aiChoices: { server: true, cloud: false, apple: true } };
const OWNER = { ...ACCOUNT, admin: true, ai: true, cloud: true, aiChoices: { server: true, cloud: true, apple: true } };
const NO_ACCESS = { ...ACCOUNT, admin: false, ai: false, cloud: false, aiChoices: { server: false, cloud: false, apple: true } };

/** Inside the iPhone app, with this Apple Intelligence status and answer. */
const onIPhone = (page, { status = 'ready', answer = { json: '{"reply":"You have $9,800 left on it."}' }, text = '' } = {}) => page.addInitScript(([s, a, t]) => {
  window.asked = [];
  window.Capacitor = {
    isNativePlatform: () => true,
    Plugins: { AppleAI: {
      availability: async () => ({ status: s }),
      respond: async (r) => { window.asked.push(r); return a; },
      readText: async () => ({ text: t }),
    } },
  };
}, [status, answer, text]);
const pickApple = (page) => page.addInitScript(() => localStorage.setItem('financeos_ai_engine', 'apple'));
const withAi = (scenario = {}) => ({ ai: () => ({ chat: { reply: 'From the server.', proposals: [] } }), ...scenario });

const openAssistant = async (page) => {
  await page.getByRole('button', { name: 'Assistant' }).first().click();
  return page.getByRole('dialog', { name: 'Assistant' });
};
const ask = async (page, sheet, question) => {
  await sheet.getByRole('textbox').fill(question);
  await sheet.getByRole('button', { name: 'Send' }).click();
  const on = sheet.getByRole('button', { name: 'Turn on AI and ask' });
  await expect(sheet.locator('.as-msg.is-bot').last()).toBeVisible();
  if (await on.isVisible()) await on.click();
};

test('picked, it answers on the phone and nothing is sent to an AI server', async ({ page, errors }) => {
  await onIPhone(page);
  const { aiCalls } = await openApp(page, withAi({ account: FRIEND }));
  const requests = [];
  page.on('request', (r) => { if (/\/api\/ai|read-?ahead/i.test(r.url())) requests.push(r.url()); });
  const sheet = await openAssistant(page);
  await sheet.getByRole('radio', { name: /Apple’s AI on this iPhone/ }).check();
  await ask(page, sheet, 'How much is left on my car loan?');
  await expect(sheet.getByText('You have $9,800 left on it.')).toBeVisible();
  const [asked] = await page.evaluate(() => window.asked);
  expect(asked.prompt).toContain('Debt Car loan: $9,800 left');
  expect(requests).toEqual([]);
  expect(aiCalls).toEqual([]);
  expect(errors).toEqual([]);
});

test('a change it suggests still waits for a tap', async ({ page, errors }) => {
  await onIPhone(page, { answer: { json: '{"change":{"kind":"update_recurring","name":"Phone","newAmount":65}}' } });
  await pickApple(page);
  const { saves } = await openApp(page, withAi({ account: FRIEND }));
  const sheet = await openAssistant(page);
  await ask(page, sheet, 'My phone bill is 65 now');
  await expect(sheet.getByText(/Check it, then tap/)).toBeVisible();
  expect(saves.some((s) => s.recurringTransactions?.some((r) => r.name === 'Phone' && r.amount === 65))).toBe(false);
  expect(errors).toEqual([]);
});

test('when it can’t answer it says so, and asks another AI only on a tap', async ({ page }) => {
  await onIPhone(page, { answer: { error: 'refused' } });
  await pickApple(page);
  const { aiCalls } = await openApp(page, withAi({ account: FRIEND }));
  const sheet = await openAssistant(page);
  await ask(page, sheet, 'How much is left on my car loan?');
  await expect(sheet.getByText(/Apple’s AI won’t answer that one/)).toBeVisible();
  expect(aiCalls).toEqual([]);
  await sheet.getByRole('button', { name: /this once/ }).click();
  await expect(sheet.getByText('From the server.')).toBeVisible();
  expect(aiCalls).toHaveLength(1);
  expect(await page.evaluate(() => localStorage.getItem('financeos_ai_engine'))).toBe('apple');
});

for (const [name, account, choices] of [['a friend', FRIEND, 2], ['the owner', OWNER, 3]]) {
  test(`on the web ${name} sees ${choices} choices, Apple’s greyed out with the reason`, async ({ page, errors }) => {
    await openApp(page, withAi({ account, route: 'settings' }));
    const group = page.getByRole('group', { name: 'Which AI answers' });
    await expect(group.getByRole('radio')).toHaveCount(choices);
    await expect(group.getByRole('radio', { name: /Apple’s AI/ })).toBeDisabled();
    await expect(group).toContainText('Only in the FinanceOS iPhone app.');
    await expect(group.getByText('Cloud AI', { exact: true })).toHaveCount(choices - 2);
    expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
    if (process.env.SHOT) await group.screenshot({ path: `${process.env.SHOT}/picker-${choices}-${test.info().project.name}.png` });
    expect(errors).toEqual([]);
  });
}

test('Apple Intelligence off: the reason and where to turn it on', async ({ page }) => {
  await onIPhone(page, { status: 'notEnabled' });
  await openApp(page, withAi({ account: FRIEND, route: 'settings' }));
  await expect(page.getByText('Turn on Apple Intelligence first: iPhone Settings → Apple Intelligence & Siri.')).toBeVisible();
});

test('picked on the phone, another device waits for a new pick instead of sending anything', async ({ page }) => {
  await pickApple(page);
  const { aiCalls } = await openApp(page, withAi({ account: FRIEND }));
  const sheet = await openAssistant(page);
  await ask(page, sheet, 'How much is left on my car loan?');
  await expect(sheet.getByText(/This device is set to Apple’s AI/)).toBeVisible();
  expect(aiCalls).toEqual([]);
});

test('someone without the assistant gets it on a capable iPhone, on the phone only', async ({ page, errors }) => {
  await onIPhone(page);
  const { aiCalls } = await openApp(page, withAi({ account: NO_ACCESS }));
  const sheet = await openAssistant(page);
  await expect(sheet.getByRole('radio')).toHaveCount(1);
  await expect(sheet.getByRole('radio')).toBeChecked();
  await ask(page, sheet, 'How much is left on my car loan?');
  await expect(sheet.getByText('You have $9,800 left on it.')).toBeVisible();
  expect(aiCalls).toEqual([]);
  expect(errors).toEqual([]);
});

test('the picker doesn’t move while the phone is asked again', async ({ page }) => {
  await onIPhone(page);
  await page.addInitScript(() => localStorage.setItem('financeos_apple_ai', 'ready'));
  await openApp(page, withAi({ account: FRIEND, route: 'settings' }));
  const group = page.getByRole('group', { name: 'Which AI answers' });
  await group.scrollIntoViewIfNeeded();
  const before = await group.boundingBox();
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  await group.getByRole('radio', { name: /Apple’s AI/ }).check();
  await expect(group.getByRole('radio', { name: /Apple’s AI/ })).toBeChecked();
  expect((await group.boundingBox()).height).toBeCloseTo(before.height, 1);
});
