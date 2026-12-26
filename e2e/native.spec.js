/** The things that make the home-screen app behave like an iPhone app (not a website). */
import { readFileSync, existsSync } from 'node:fs';
import { test, expect, openApp, STYLES, unfold } from './fixtures.js';

const asHomeScreenApp = (page) => page.addInitScript(() => {
  Object.defineProperty(Navigator.prototype, 'standalone', { configurable: true, get: () => true });
});
const backup = { name: 'b.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify({ transactions: [], debts: [] })) };

test('every launch screen in index.html exists at the size it says', () => {
  const tags = [...readFileSync('index.html', 'utf8').matchAll(/apple-touch-startup-image" href="\/(splash\/(\d+)x(\d+)\.png)" media="\(device-width: (\d+)px\) and \(device-height: (\d+)px\) and \(-webkit-device-pixel-ratio: (\d)\)/g)];
  expect(tags.length).toBeGreaterThan(8);
  for (const [, file, pw, ph, w, h, r] of tags) {
    expect(existsSync(`public/${file}`)).toBe(true);
    const png = readFileSync(`public/${file}`);
    expect([png.readUInt32BE(16), png.readUInt32BE(20)]).toEqual([Number(pw), Number(ph)]);
    expect([w * r, h * r]).toEqual([Number(pw), Number(ph)]);
  }
});

test('importing a backup asks with an action sheet: Cancel keeps your data, Replace swaps it', async ({ page, errors }) => {
  const { saves } = await openApp(page, { route: 'settings' });
  await unfold(page, 'Backup & sync');
  page.on('dialog', () => { throw new Error('a browser pop-up opened'); });
  const sheet = page.getByRole('alertdialog');
  const pick = async () => {
    const chooser = page.waitForEvent('filechooser');
    await page.getByRole('button', { name: 'Import backup (.json)' }).click();
    await (await chooser).setFiles(backup);
    await expect(sheet).toContainText('Replace all your data');
  };
  await pick();
  await sheet.getByRole('button', { name: 'Cancel' }).click();
  await expect(sheet).toBeHidden();
  expect(saves.some((s) => s.transactions?.length === 0)).toBe(false);
  await pick();
  await sheet.getByRole('button', { name: 'Replace my data' }).click();
  await expect(sheet).toBeHidden();
  await expect.poll(() => saves.at(-1)?.transactions?.length).toBe(0);
  expect(errors).toEqual([]);
});

test('on an iPhone an export opens the share sheet, not a download', async ({ page, isMobile }) => {
  test.skip(!isMobile, 'iPhone only');
  await page.addInitScript(() => {
    window.shared = [];
    navigator.canShare = () => true;
    navigator.share = async ({ files }) => { window.shared.push(files[0].name); };
  });
  await openApp(page, { route: 'settings' });
  await unfold(page, 'Backup & sync');
  let downloads = 0;
  page.on('download', () => { downloads += 1; });
  await page.getByRole('button', { name: 'Export backup (.json)' }).click();
  await expect.poll(() => page.evaluate(() => window.shared)).toEqual(['financeos-backup-2026-12-07.json']);
  expect(downloads).toBe(0);
});

for (const style of STYLES) {
  test(`${style}: each tab keeps your place, and tabs add no history in the home-screen app`, async ({ page, isMobile, errors }) => {
    test.skip(!isMobile, 'phones only');
    await asHomeScreenApp(page);
    await openApp(page, { style, route: 'transactions' });
    const tab = (name) => page.getByRole('navigation', { name: 'Pages' }).getByRole('button', { name, exact: true }).filter({ visible: true }).click();
    const y = () => page.evaluate(() => Math.round(window.scrollY));
    await page.waitForTimeout(1000); // let the first page finish rising into place
    await page.evaluate(() => window.scrollTo({ top: 400, behavior: 'instant' }));
    await expect.poll(y).toBe(400);
    const before = await page.evaluate(() => window.history.length);
    await tab('Budget');
    await expect(page).toHaveURL(/#\/budget/);
    await expect.poll(y).toBe(0);
    await tab('Activity');
    await expect(page).toHaveURL(/#\/transactions/);
    await expect.poll(y).toBe(400);
    expect(await page.evaluate(() => window.history.length)).toBe(before);
    await tab('Activity'); // tapping the tab you're on goes to the top
    await expect.poll(y).toBe(0);
    expect(errors).toEqual([]);
  });
}
