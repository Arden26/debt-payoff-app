/**
 * Planned expenses: add one with a range and urgency, set money aside, pay for it, and see it
 * on Today and the Plan page, in every style.
 */
import { test, expect, openApp, STYLES } from './fixtures.js';

const waitForSave = (saves, pred) => expect.poll(() => saves.some(pred), { timeout: 10_000 }).toBe(true);

for (const style of STYLES) {
  test(`${style}: plan an expense, set money aside, then pay for it`, async ({ page, errors }) => {
    const { saves } = await openApp(page, { style, scenario: 'empty', route: 'planned' });
    await expect(page.getByRole('heading', { name: 'Planned expenses' })).toBeVisible();
    await page.getByRole('button', { name: '+ Add planned' }).first().click();
    const sheet = page.getByRole('dialog', { name: 'Plan an expense' });
    await sheet.getByLabel('What is it?').fill('Windshield');
    await sheet.getByLabel('Lowest cost').fill('300');
    await sheet.getByLabel('Highest cost').fill('500');
    await sheet.getByRole('radio', { name: /Urgent/ }).click();
    await sheet.getByLabel('Category when you pay').selectOption('Transport');
    await sheet.getByRole('button', { name: 'Add to the list' }).click();
    await expect(sheet).toBeHidden();
    await waitForSave(saves, (s) => (s.plannedExpenses || []).some((p) => p.name === 'Windshield' && p.low === 300 && p.high === 500 && p.urgency === 'urgent' && p.how === 'save'));

    const card = page.getByRole('article', { name: 'Windshield' });
    await expect(card.getByText('$300–$500')).toBeVisible();
    await card.getByRole('button', { name: 'Set aside' }).click();
    await card.getByLabel('Amount to set aside for Windshield').fill('120');
    await card.getByRole('button', { name: 'Add', exact: true }).click();
    await waitForSave(saves, (s) => s.plannedExpenses?.[0]?.saved === 120 && s.transactions.some((t) => t.name === 'Set aside: Windshield' && t.amount === 120));
    await expect(card.getByText('$120 set aside')).toBeVisible();

    await card.getByRole('button', { name: 'Paid for it' }).click();
    const pay = page.getByRole('dialog', { name: 'Paid for Windshield' });
    await pay.getByLabel('What did it cost?').fill('420');
    await expect(pay.getByText('$300.00', { exact: true })).toBeVisible(); // from your money now
    await pay.getByRole('button', { name: 'Mark as paid' }).click();
    await waitForSave(saves, (s) => s.plannedExpenses?.[0]?.doneAt && s.transactions.some((t) => t.name === 'Windshield' && t.amount === 420 && t.fromSaved === 120 && t.category === 'Transport'));
    await expect(page.getByText('Nothing planned yet')).toBeVisible();
    await page.getByRole('button', { name: /Show done/ }).click();
    await expect(page.getByText(/Paid \$420/)).toBeVisible();
    expect(errors).toEqual([]);
  });

  test(`${style}: planned expenses show on Today and the Plan page`, async ({ page, errors }) => {
    await openApp(page, { style });
    // The dentist is dated before payday and not covered: Today flags it.
    await expect(page.getByText('Dentist cleaning').first()).toBeVisible();
    await page.evaluate(() => { window.location.hash = '/plan'; });
    await expect(page.getByRole('heading', { name: 'Planned expenses' })).toBeVisible();
    await expect(page.getByText(/3 planned · \$1,295–\$1,895/)).toBeVisible();
    await page.evaluate(() => { window.location.hash = '/planned'; });
    await expect(page.getByRole('article', { name: 'Windshield' })).toBeVisible();
    await expect(page.getByRole('article', { name: 'New laptop' })).toBeVisible();
    expect(errors).toEqual([]);
  });
}

/**
 * Mobile first: the page and every planned-expense sheet only move up and down. Filled in like a
 * person would (a date picked, long text), at 390px and the narrowest 320px phones.
 */
const sideways = (page) => page.evaluate(() => {
  const out = [{ what: 'page', by: document.documentElement.scrollWidth - window.innerWidth }];
  for (const el of document.querySelectorAll('[role="dialog"], [role="dialog"] *')) {
    const cs = getComputedStyle(el);
    if (el.scrollWidth - el.clientWidth > 1 && /(auto|scroll)/.test(cs.overflowX)) out.push({ what: el.className || el.tagName, by: el.scrollWidth - el.clientWidth });
    const r = el.getBoundingClientRect();
    if (r.width && (r.right > window.innerWidth + 1 || r.left < -1)) out.push({ what: `${el.tagName}.${el.className}`.slice(0, 80), by: Math.round(Math.max(r.right - window.innerWidth, -r.left)) });
  }
  return out.filter((o) => o.by > 1);
});

for (const width of [390, 320]) {
  for (const style of STYLES) {
    test(`${style} at ${width}px: planned sheets never scroll sideways`, async ({ page, errors, isMobile }) => {
      test.skip(!isMobile, 'phone only');
      await page.setViewportSize({ width, height: 800 });
      await openApp(page, { style, mode: 'dark', route: 'planned' });
      expect(await sideways(page)).toEqual([]);

      await page.getByRole('button', { name: '+ Add planned' }).first().click();
      const sheet = page.getByRole('dialog', { name: 'Plan an expense' });
      await sheet.getByLabel('What is it?').fill('Replace the windshield and both wiper motors at the dealer');
      await sheet.getByLabel('Lowest cost').fill('500');
      await sheet.getByLabel('Highest cost').fill('1000');
      await sheet.getByLabel('When do you need it? (optional)').fill('2027-01-15');
      await sheet.getByRole('radio', { name: /Pay when I have it/ }).click();
      expect(await sideways(page)).toEqual([]);
      await sheet.getByRole('radio', { name: /Save toward it/ }).click();
      expect(await sideways(page)).toEqual([]);
      await page.keyboard.press('Escape');
      await expect(sheet).toBeHidden();

      const card = page.getByRole('article', { name: 'Windshield' });
      await card.getByRole('button', { name: 'Set aside' }).click();
      expect(await sideways(page)).toEqual([]);
      await card.getByRole('button', { name: 'Cancel' }).click();
      await card.getByRole('button', { name: 'Paid for it' }).click();
      await expect(page.getByRole('dialog', { name: 'Paid for Windshield' })).toBeVisible();
      expect(await sideways(page)).toEqual([]);
      expect(errors).toEqual([]);
    });
  }
}
