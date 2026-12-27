import { test, expect, openApp, STYLES } from './fixtures.js';

const XMAS = new Date('2026-12-24T12:00:00-08:00');
const QUIET = new Date('2026-12-15T12:00:00-08:00'); // between Hanukkah and Christmas

for (const style of STYLES) {
  test(`${style}: Christmas shows snow, a top-bar icon and a hello once`, async ({ page, errors }) => {
    await openApp(page, { style, now: XMAS });
    await expect(page.locator('.hol-layer[data-effect="snow"]')).toBeAttached();
    await expect(page.locator('html')).toHaveAttribute('data-holiday', 'christmas');
    await expect(page.getByRole('button', { name: 'Merry Christmas' }).first()).toBeVisible();
    await page.clock.fastForward(3000);
    await expect(page.getByText('Merry Christmas!')).toBeVisible();
    // the layer never takes a tap
    await expect(page.locator('.hol-layer')).toHaveCSS('pointer-events', 'none');
    // Safari reports a request cut off by the reload as a page error: let the save and version check land.
    await page.waitForTimeout(1000);
    await page.reload();
    await page.clock.fastForward(4000);
    await expect(page.getByText('Merry Christmas!')).toHaveCount(0);
    expect(errors).toEqual([]);
  });
}

test('Settings: holiday looks can be turned off, one at a time, and previewed', async ({ page, errors }) => {
  const { saves } = await openApp(page, { now: XMAS, route: 'settings' });
  const layer = page.locator('.hol-layer');
  await expect(layer).toBeAttached();

  // the list starts closed, with a count on the row
  const fold = page.getByRole('button', { name: /Choose holidays/ });
  await expect(fold).toContainText(/\d+ of \d+ on/);
  await expect(page.getByRole('list', { name: 'Holidays' })).toHaveCount(0);
  await fold.click();

  await page.getByRole('switch', { name: 'Christmas' }).click();
  await expect(layer).toHaveCount(0);
  await page.getByRole('switch', { name: 'Christmas' }).click();
  await expect(layer).toBeAttached();

  await page.getByRole('switch', { name: 'Holiday looks' }).click();
  await expect(layer).toHaveCount(0);
  await expect(page.getByRole('list', { name: 'Holidays' })).toHaveCount(0);
  await expect.poll(() => saves.at(-1)?.settings?.holidayLooks).toBe(false);
  expect(errors).toEqual([]);
});

test('Settings: preview a holiday on a quiet day, and pick the country for Mother’s Day', async ({ page, errors }) => {
  await openApp(page, { now: QUIET, route: 'settings' });
  await expect(page.locator('.hol-layer')).toHaveCount(0);
  await page.getByRole('button', { name: /Choose holidays/ }).click();
  await page.getByRole('button', { name: 'Preview Diwali' }).click();
  await expect(page.locator('.hol-layer[data-effect="lights"]')).toBeAttached();
  await page.clock.fastForward(10000);
  await expect(page.locator('.hol-layer')).toHaveCount(0);

  const mum = page.getByRole('listitem').filter({ hasText: 'Mother’s Day' });
  await page.getByRole('combobox').selectOption('US');
  await expect(mum).toContainText('May 8 – 9');
  await page.getByRole('combobox').selectOption('GB');
  await expect(mum).toContainText('Mar 6 – 7');
  expect(errors).toEqual([]);
});
