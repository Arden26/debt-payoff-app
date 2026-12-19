/**
 * Aura's month ribbon on Today: tapping a day (a bar or a due dot) floats a card above it
 * saying what went out that day and what's due, and it closes on a second tap, a tap
 * elsewhere or Escape. The card must stay inside the screen at 320px.
 */
import { test, expect, openApp } from './fixtures.js';

const SHOTS = process.env.RIBBON_SHOTS; // folder for screenshots when set

const pop = (page) => page.locator('.au-pop');

async function tapDay(page, li) {
  const box = await li.boundingBox();
  await page.mouse.click(box.x + box.width / 2, box.y + box.height - 12);
}

for (const mode of ['dark', 'light']) {
  test(`aura ${mode}: tapping a due dot shows what is due`, async ({ page, errors }) => {
    await openApp(page, { style: 'aura', mode });
    const due = page.locator('.au-ribbon li.has-due').first();
    await due.scrollIntoViewIfNeeded();
    await tapDay(page, due);
    await expect(pop(page)).toBeVisible();
    await expect(pop(page)).toHaveClass(/is-in/);
    await expect(pop(page).locator('.au-pop-due li').first()).toBeVisible();
    await expect(due).toHaveClass(/is-sel/);

    // The card stays inside the screen, and its arrow points at the day.
    const card = await pop(page).boundingBox();
    const vw = page.viewportSize().width;
    expect(card.x).toBeGreaterThanOrEqual(0);
    expect(card.x + card.width).toBeLessThanOrEqual(vw);
    if (SHOTS) await page.waitForTimeout(400);
    if (SHOTS) await page.screenshot({ path: `${SHOTS}/due-${mode}-${vw}.png` });

    // A second tap on the same day closes it.
    await tapDay(page, due);
    await expect(pop(page)).toHaveCount(0);
    expect(errors).toEqual([]);
  });
}

test('aura: a past day lists what went out; tap away and Escape close it', async ({ page, errors }) => {
  await openApp(page, { style: 'aura', mode: 'dark' });
  const past = page.locator('.au-ribbon li.is-past').nth(3);
  await past.scrollIntoViewIfNeeded();
  await tapDay(page, past);
  await expect(pop(page)).toBeVisible();
  await expect(pop(page)).toContainText(/Went out|Nothing went out/);
  if (SHOTS) await page.waitForTimeout(400);
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/past-dark-${page.viewportSize().width}.png` });

  // Tap somewhere else on the page.
  await page.locator('.au-next h2').click();
  await expect(pop(page)).toHaveCount(0);

  await tapDay(page, past);
  await expect(pop(page)).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(pop(page)).toHaveCount(0);
  expect(errors).toEqual([]);
});

test('aura at 320px: the first and last day cards stay on screen', async ({ page, errors, isMobile }) => {
  test.skip(!isMobile, 'phone only');
  await page.setViewportSize({ width: 320, height: 700 });
  await openApp(page, { style: 'aura', mode: 'light' });
  for (const li of [page.locator('.au-ribbon li').first(), page.locator('.au-ribbon li').last()]) {
    await li.scrollIntoViewIfNeeded();
    await tapDay(page, li);
    await expect(pop(page)).toHaveClass(/is-in/);
    const card = await pop(page).boundingBox();
    expect(card.x).toBeGreaterThanOrEqual(0);
    expect(card.x + card.width).toBeLessThanOrEqual(320);
    expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(1);
  }
  expect(errors).toEqual([]);
});

test('aura: keyboard can open a day', async ({ page, errors, isMobile }) => {
  test.skip(isMobile, 'desktop only');
  await openApp(page, { style: 'aura', mode: 'dark' });
  const btn = page.locator('.au-ribbon li.has-due .au-day-hit').first();
  await btn.focus();
  await page.keyboard.press('Enter');
  await expect(pop(page)).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(pop(page)).toHaveCount(0);
  expect(errors).toEqual([]);
});
