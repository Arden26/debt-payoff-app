/**
 * "What's new" arrives as a notification banner at the top, never a sheet over the page, and
 * only after the app has been used for a bit: tap to open the details, Got it or a swipe up to
 * put it away, and it is marked read.
 */
import { test, expect, openApp, SCENARIOS, STYLES } from './fixtures.js';
import { CHANGELOG } from '../src/data/changelog.js';

const withUnseen = (count) => {
  const data = SCENARIOS.full();
  data.settings.lastSeenRelease = CHANGELOG[count].id;
  return data;
};
/**
 * Let time pass in small steps until the banner arrives (20s on screen brings it in). Steps,
 * not one jump, because the wait only starts once the data has loaded.
 */
const useForAWhile = (page) => expect.poll(async () => {
  await page.clock.runFor(2_000);
  return page.locator('.wn-card').isVisible();
}, { timeout: 20_000, intervals: [100] }).toBe(true);
const markedRead = (saves) => saves.some((s) => s.settings?.lastSeenRelease === CHANGELOG[0].id);

for (const style of STYLES) {
  test(`${style}: new updates show as a banner, open in place, and Got it marks them read`, async ({ page, errors }) => {
    const { saves } = await openApp(page, { data: withUnseen(2), style });
    await useForAWhile(page);
    const banner = page.getByRole('region', { name: 'What’s new' });
    await expect(banner).toBeVisible();
    await expect(banner).toContainText(CHANGELOG[0].title);
    await expect(banner).toContainText('2 updates');
    await expect(page.getByRole('dialog')).toHaveCount(0); // nothing covers the page

    await banner.getByRole('button', { name: new RegExp(CHANGELOG[0].title) }).click();
    await expect(banner.getByText(CHANGELOG[0].items[0])).toBeVisible();
    await expect(banner.getByText(CHANGELOG[1].title)).toBeVisible();

    await banner.getByRole('button', { name: 'Got it' }).click();
    await expect(banner).toBeHidden();
    await expect.poll(() => markedRead(saves), { timeout: 10_000 }).toBe(true);
    expect(errors).toEqual([]);
  });
}

test('swipe the banner up to put it away', async ({ page, errors }) => {
  const { saves } = await openApp(page, { data: withUnseen(1) });
  await useForAWhile(page);
  const card = page.locator('.wn-card');
  await expect(card).toBeVisible();
  const box = await card.boundingBox();
  const x = box.x + box.width / 2;
  const at = (y) => ({ pointerType: 'touch', pointerId: 3, isPrimary: true, button: 0, clientX: x, clientY: y, bubbles: true });
  const y0 = box.y + box.height - 12;
  await card.dispatchEvent('pointerdown', at(y0));
  for (let d = 10; d <= 80; d += 10) await card.dispatchEvent('pointermove', at(y0 - d));
  await card.dispatchEvent('pointerup', at(y0 - 80));
  await expect(card).toBeHidden();
  await expect.poll(() => markedRead(saves), { timeout: 10_000 }).toBe(true);
  expect(errors).toEqual([]);
});

test('the banner goes away by itself after a while, and Settings still has the history', async ({ page, errors }) => {
  await openApp(page, { data: withUnseen(1) });
  await useForAWhile(page);
  const banner = page.getByRole('region', { name: 'What’s new' });
  await expect(banner).toBeVisible();
  await page.clock.runFor(11_000);
  await expect(banner).toBeHidden();

  await page.goto('/#/settings');
  await page.getByRole('button', { name: /What’s new/ }).first().click();
  await expect(page.getByRole('dialog', { name: 'What’s new' })).toBeVisible();
  expect(errors).toEqual([]);
});

test('waits until the app has been used: not on open, but after a few taps and a pause', async ({ page, errors }) => {
  await openApp(page, { data: withUnseen(1) });
  const banner = page.getByRole('region', { name: 'What’s new' });
  await page.clock.runFor(5_000);
  await page.waitForTimeout(500); // data loaded, so the taps count
  await expect(banner).toHaveCount(0);

  for (const tab of ['Activity', 'Budget', 'Today']) {
    await page.getByRole('navigation').getByRole('button', { name: tab }).or(page.getByRole('navigation').getByRole('link', { name: tab })).first().click();
  }
  await expect(banner).toHaveCount(0); // not mid-tap
  await page.clock.runFor(2_500);
  await expect(banner).toBeVisible();
  expect(errors).toEqual([]);
});

test('never arrives while a sheet is open', async ({ page }) => {
  await openApp(page, { data: withUnseen(1) });
  await page.getByRole('button', { name: 'Add transaction' }).first().click();
  const sheet = page.getByRole('dialog', { name: 'Add a transaction' });
  await expect(sheet).toBeVisible();
  await page.clock.runFor(25_000);
  await expect(page.getByRole('region', { name: 'What’s new' })).toHaveCount(0);
  await page.keyboard.press('Escape');
  await expect(sheet).toBeHidden();
  await useForAWhile(page);
});
