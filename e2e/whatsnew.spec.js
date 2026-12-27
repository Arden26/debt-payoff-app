/**
 * What's new and the one notice system (lib/notify.js, components/ux/Notices.jsx).
 * - After an update, "New in X · <title>" rises above the tab bar once; See opens the full sheet
 *   with every release since the one last seen, plus Earlier updates.
 * - Notices dock at the bottom, swipe down to dismiss, and never more than two show.
 * - Open apps reload into a new build when they go to the background, without looping.
 */
import { test, expect, openApp, SCENARIOS, STYLES } from './fixtures.js';
import { CHANGELOG } from '../src/data/changelog.js';

const LATEST = CHANGELOG[0];
const notice = (page) => page.locator('.nt[data-notice="whats-new"]');
const seenVersion = (page) => page.evaluate(() => localStorage.getItem('financeos-seen-version'));

/** The notice sits above the bottom tab bar (phones) and inside the screen. */
async function expectDocked(page, loc, isMobile) {
  // It slides in: measure until it has settled.
  await expect(async () => {
    await page.waitForTimeout(600); // let it finish rising in
    const box = await loc.boundingBox();
    const vh = page.viewportSize().height;
    expect(box.y + box.height).toBeLessThanOrEqual(vh);
    expect(box.y).toBeGreaterThan(vh / 2); // bottom half: never under the clock or notch
    if (isMobile) {
      const bar = await page.locator('nav[aria-label="Pages"]:visible').first().boundingBox();
      if (bar && bar.y > vh / 2) expect(box.y + box.height).toBeLessThanOrEqual(bar.y + 1);
    }
  }).toPass({ timeout: 5_000 });
}

for (const style of STYLES) {
  test(`${style}: an update shows "New in" once, and See opens every newer release`, async ({ page, errors, isMobile }) => {
    await openApp(page, { style, seen: '1.9.0' });
    await expect(notice(page)).toBeVisible();
    await expect(notice(page)).toContainText(`New in ${LATEST.version}`);
    await expect(notice(page)).toContainText(LATEST.title);
    await expectDocked(page, notice(page), isMobile);
    expect(await seenVersion(page)).toBe(LATEST.version); // marked as soon as it shows

    await notice(page).getByRole('button', { name: 'See' }).click();
    const sheet = page.getByRole('dialog', { name: 'What’s New in FinanceOS' });
    await expect(sheet).toBeVisible();
    await expect(sheet).toContainText(`Version ${LATEST.version}`);
    await expect(sheet).toContainText(LATEST.items[0].title);
    await expect(sheet).toContainText(CHANGELOG[1].items[0].title); // 1.11.1, also newer than 1.9.0
    await expect(sheet.locator('.wn-item')).toHaveCount(Math.min(6, CHANGELOG.filter((r) => r.version !== '1.9.0' && CHANGELOG.indexOf(r) < CHANGELOG.findIndex((x) => x.version === '1.9.0')).flatMap((r) => r.items).length));

    await sheet.getByRole('button', { name: 'Earlier updates' }).click();
    await expect(sheet).toContainText(`${CHANGELOG.at(-1).title} · ${CHANGELOG.at(-1).version}`);
    await sheet.getByRole('button', { name: 'Continue' }).click();
    await expect(sheet).toBeHidden();
    await expect(notice(page)).toHaveCount(0);

    await page.reload();
    await page.locator('[aria-label="Add transaction"]').first().waitFor({ state: 'attached' });
    await page.clock.runFor(2_000);
    await expect(notice(page)).toHaveCount(0); // once, not on every launch
    expect(errors).toEqual([]);
  });
}

test('a brand-new account gets no release notes, and starts up to date', async ({ page, errors }) => {
  await openApp(page, { scenario: 'empty', seen: null });
  await page.clock.runFor(3_000);
  await expect(notice(page)).toHaveCount(0);
  await expect.poll(() => seenVersion(page)).toBe(LATEST.version);
  expect(errors).toEqual([]);
});

test('someone from before release notes (old synced id) sees what came after it', async ({ page, errors }) => {
  const data = SCENARIOS.full();
  data.settings.lastSeenRelease = '2026-12-19-sheets-stay-put'; // = 1.11.1
  await openApp(page, { data, seen: null });
  await expect(notice(page)).toBeVisible();
  await notice(page).click(); // tapping the notice opens it too
  const sheet = page.getByRole('dialog', { name: 'What’s New in FinanceOS' });
  const since = CHANGELOG.slice(0, CHANGELOG.findIndex((r) => r.version === '1.11.1')).flatMap((r) => r.items);
  await expect(sheet.locator('.wn-item')).toHaveCount(Math.min(6, since.length));
  await page.keyboard.press('Escape');
  await expect(sheet).toBeHidden();
  expect(errors).toEqual([]);
});

test('Settings → What’s new opens the latest release with the history', async ({ page, errors }) => {
  await openApp(page, { route: 'settings' });
  await page.getByRole('button', { name: /What’s new/ }).first().click();
  const sheet = page.getByRole('dialog', { name: 'What’s New in FinanceOS' });
  await expect(sheet).toBeVisible();
  await expect(sheet.locator('.wn-item')).toHaveCount(LATEST.items.length);
  await expect(sheet.getByRole('button', { name: 'Earlier updates' })).toBeVisible();
  await sheet.locator('.wn-backdrop').or(page.locator('.wn-backdrop')).first().click({ position: { x: 5, y: 5 }, force: true });
  await expect(sheet).toBeHidden();
  expect(errors).toEqual([]);
});

test('notices: same id replaces in place, docked above the tab bar, swipe down to dismiss', async ({ page, errors, isMobile }) => {
  await openApp(page);
  const offer = (amount) => page.evaluate((a) => window.dispatchEvent(new CustomEvent('financeos:paycheck', { detail: { amount: a } })), amount);
  const cards = page.locator('.nt:not(.is-leaving)');
  await offer(820);
  await expect(cards).toHaveCount(1);
  await expect(cards.first()).toContainText('Split it');
  await expectDocked(page, cards.first(), isMobile);
  await offer(900);
  await expect(cards).toHaveCount(1); // same id: replaced, not stacked
  await expect(cards.first()).toContainText('$900');

  // Swipe it down: it follows the finger and goes.
  const card = page.locator('.nt[data-notice="paycheck"]');
  const box = await card.boundingBox();
  const x = box.x + box.width / 4;
  const at = (y) => ({ pointerType: 'touch', pointerId: 7, isPrimary: true, button: 0, clientX: x, clientY: y, bubbles: true });
  const y0 = box.y + 10;
  await card.dispatchEvent('pointerdown', at(y0));
  for (let d = 10; d <= 80; d += 10) await card.dispatchEvent('pointermove', at(y0 + d));
  await card.dispatchEvent('pointerup', at(y0 + 80));
  await expect(page.locator('.nt[data-notice="paycheck"]')).toHaveCount(0);
  expect(errors).toEqual([]);
});

test('notices: never more than two; a third pushes the oldest out', async ({ page, errors }) => {
  await openApp(page, { seen: '1.9.0' });
  await expect(notice(page)).toBeVisible(); // 1: What's new
  await page.evaluate(() => window.dispatchEvent(new CustomEvent('financeos:paycheck', { detail: { amount: 820 } }))); // 2
  await expect(page.locator('.nt:not(.is-leaving)')).toHaveCount(2);
  await page.route('**/version.json*', (route) => route.fulfill({ contentType: 'application/json', body: '{"version":"9.9.9","build":"9.9.9-next"}' }));
  await page.clock.runFor(4_000); // 3: Update ready, from the check ~4 s after start
  await expect(page.locator('.nt[data-notice="update"]')).toBeVisible();
  await expect(page.locator('.nt:not(.is-leaving)')).toHaveCount(2);
  await expect(notice(page)).toHaveCount(0);
  await expect(page.locator('.nt[data-notice="paycheck"]')).toBeVisible();
  expect(errors).toEqual([]);
});

test('a new build: switching away reloads into it once, back where you were, no loop', async ({ page, errors }) => {
  await openApp(page, { route: 'budget' });
  // The server now says a different build is live.
  await page.route('**/version.json*', (route) => route.fulfill({ contentType: 'application/json', body: '{"version":"9.9.9","build":"9.9.9-next"}' }));
  await page.clock.runFor(5_000); // the first check, ~4 s after start
  await expect(page.locator('.nt[data-notice="update"]')).toContainText('Update ready');

  const reloaded = page.waitForEvent('load');
  const away = () => page.evaluate(() => {
    Object.defineProperty(document, 'visibilityState', { value: 'hidden', configurable: true });
    document.dispatchEvent(new Event('visibilitychange'));
  });
  await away();
  await page.clock.runFor(500);
  await reloaded;
  await page.locator('[aria-label="Add transaction"]').first().waitFor({ state: 'attached' });
  expect(new URL(page.url()).hash).toBe('#/budget');

  // Still the "old" build (the mock keeps saying 9.9.9-next): the loop guard stops a second reload.
  let loads = 0;
  page.on('load', () => { loads += 1; });
  await page.clock.runFor(5_000);
  await away();
  await page.clock.runFor(1_000);
  await page.waitForTimeout(500);
  expect(loads).toBe(0);
  await expect(page.locator('.nt[data-notice="update"]')).toHaveCount(0);
  expect(errors).toEqual([]);
});
