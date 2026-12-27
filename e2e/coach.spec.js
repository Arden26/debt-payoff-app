/**
 * The money coach on the Plan page and "where can I cut?" in the assistant: worked out by the app,
 * from real subscriptions only. Something you owe is never something to cancel.
 */
import { test, expect, openApp, STYLES, SCENARIOS } from './fixtures.js';

const withSubs = () => {
  const data = SCENARIOS.full();
  const next = data.recurringItems[0].nextDate;
  const sub = (id, name, amount) => ({ id, name, amount, frequency: 'monthly', nextDate: next, category: 'Subscriptions', type: 'subscription', isActive: true });
  data.recurringItems.push(sub('s1', 'Klarna (50.25 x 24)', 50.25), sub('s2', 'Big Tool', 100), sub('s3', 'Movie Club', 20));
  return data;
};

for (const style of STYLES) {
  test(`${style}: the coach needs no AI, and never says to cancel a debt`, async ({ page, errors }) => {
    const { aiCalls } = await openApp(page, { style, route: 'plan', data: withSubs() });
    await page.getByRole('tab', { name: 'Next steps' }).click();
    const card = page.locator('.card, [class*="card"]').filter({ has: page.getByRole('heading', { name: 'Money coach' }) }).last();
    await expect(card).toContainText('Big Tool');
    await expect(card).toContainText('$100/mo');
    await expect(card).not.toContainText('Klarna');
    await expect(card.getByRole('button', { name: /update|refresh/i })).toHaveCount(0);
    if (process.env.COACH_SHOTS) await card.screenshot({ path: `${process.env.COACH_SHOTS}/${style}-${test.info().project.name}.png` });
    expect(aiCalls).toHaveLength(0);
    expect(errors).toEqual([]);
  });
}

test('the assistant answers where to cut from the same list, at once', async ({ page, errors }) => {
  const { aiCalls } = await openApp(page, { route: 'plan', data: withSubs() });
  await page.getByRole('tab', { name: 'Next steps' }).click();
  await page.getByRole('button', { name: 'Ask about this' }).click();
  const sheet = page.getByRole('dialog', { name: 'Assistant' });
  await sheet.getByLabel('Message the assistant').fill('Where can I cut costs?');
  await sheet.getByRole('button', { name: 'Send' }).click();
  const answer = sheet.locator('.as-msg.is-bot').last();
  await expect(answer).toContainText('Big Tool: $100 a month');
  await expect(answer).not.toContainText('Klarna');
  expect(aiCalls).toHaveLength(0);
  expect(errors).toEqual([]);
});
