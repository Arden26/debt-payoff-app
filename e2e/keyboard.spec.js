/**
 * Typing feels like Messages: the assistant's message box wraps and grows, then scrolls; sending
 * keeps the keyboard up; and the page behind a sheet stays exactly where it was.
 * (A real on-screen keyboard can't be shown in a test; the sheet's keyboard layout is checked by
 * setting the same variables native.js sets when one is up.)
 */
import { test, expect, openApp, STYLES } from './fixtures.js';

async function openAssistant(page) {
  await page.getByRole('button', { name: 'Ask the assistant' }).filter({ visible: true }).first().click();
  const sheet = page.getByRole('dialog', { name: 'Assistant' });
  await expect(sheet).toBeVisible();
  return sheet;
}

for (const style of STYLES) {
  test(`${style}: the message box wraps and grows to about six lines, then scrolls`, async ({ page, errors }) => {
    await openApp(page, { style });
    const sheet = await openAssistant(page);
    const box = sheet.getByLabel('Message the assistant');
    const send = sheet.getByRole('button', { name: 'Send' });
    await expect(box).toHaveJSProperty('tagName', 'TEXTAREA');
    const height = () => box.evaluate((el) => el.offsetHeight); // unaffected by the sheet's slide-in
    expect(await height()).toBe(38);

    await box.fill('How much could I put toward my car loan this month if I skip eating out and keep groceries the same as last month?');
    await expect.poll(height).toBeGreaterThan(55);
    // The send button stays on the bottom line, like iMessage.
    await expect.poll(async () => {
      const [b, s] = [await box.boundingBox(), await send.boundingBox()];
      return Math.abs((b.y + b.height) - (s.y + s.height)) < 8;
    }).toBe(true);

    await box.fill(Array.from({ length: 12 }, (_, i) => `line ${i + 1}`).join('\n'));
    await expect.poll(height).toBe(138);
    expect(await box.evaluate((el) => el.scrollHeight > el.clientHeight && getComputedStyle(el).overflowY === 'auto')).toBe(true);

    // Sending empties it back to one line, and line breaks show in the bubble.
    await box.fill('what’s due\nthis week?');
    await send.click();
    await expect(sheet.locator('.as-msg.is-me').last()).toHaveText('what’s due\nthis week?');
    await expect.poll(height).toBe(38);
    expect(errors).toEqual([]);
  });
}

test('sending keeps the cursor in the message box', async ({ page }) => {
  await openApp(page);
  const sheet = await openAssistant(page);
  const box = sheet.getByLabel('Message the assistant');
  await box.click();
  await box.fill('when will I be debt-free?');
  await sheet.getByRole('button', { name: 'Send' }).click();
  await expect(sheet.locator('.as-msg.is-bot').last()).toContainText(/Debt-free by/);
  await expect(box).toBeFocused();
});

test('Return makes a new line on a phone; on a computer Enter sends and Shift+Enter is a new line', async ({ page, isMobile }) => {
  await openApp(page);
  const sheet = await openAssistant(page);
  const box = sheet.getByLabel('Message the assistant');
  await box.click();
  await box.pressSequentially('when will I');
  await box.press('Shift+Enter');
  await box.pressSequentially('be debt-free?');
  await expect(box).toHaveValue('when will I\nbe debt-free?');
  await box.press('Enter');
  if (isMobile) {
    await expect(box).toHaveValue('when will I\nbe debt-free?\n');
    await expect(sheet.locator('.as-msg.is-me')).toHaveCount(0);
  } else {
    await expect(sheet.locator('.as-msg.is-me')).toHaveCount(1);
    await expect(box).toHaveValue('');
  }
});

test('the page behind a sheet stays where it was', async ({ page, isMobile }) => {
  await openApp(page, { route: 'transactions' });
  await page.evaluate(() => window.scrollTo({ top: 400, behavior: 'instant' }));
  const y = await page.evaluate(() => window.scrollY);
  test.skip(y < 100, 'page too short to scroll');

  await page.getByRole('button', { name: 'Add transaction' }).filter({ visible: true }).first().click();
  const sheet = page.getByRole('dialog', { name: 'Add a transaction' });
  await expect(sheet).toBeVisible();
  // Pinned: the page can't be scrolled (or pushed up by the keyboard) behind the sheet.
  if (isMobile) expect(await page.evaluate(() => getComputedStyle(document.body).position)).toBe('fixed');
  await sheet.getByLabel('Description').click();
  await page.mouse.wheel(0, 600);
  await sheet.getByRole('button', { name: 'Close' }).click();
  await expect(sheet).toBeHidden();
  expect(await page.evaluate(() => Math.round(window.scrollY))).toBe(Math.round(y));
  expect(await page.evaluate(() => document.body.style.position)).toBe('');
});

test('with the keyboard up, the chat sheet sits right on top of it', async ({ page, isMobile }) => {
  test.skip(!isMobile, 'phone only');
  await openApp(page);
  const sheet = await openAssistant(page);
  // What native.js sets while a 336pt keyboard is up on this 664pt-tall screen.
  await page.evaluate(() => {
    const r = document.documentElement;
    r.style.setProperty('--vvt', '0px');
    r.style.setProperty('--vvh', `${window.innerHeight - 336}px`);
    r.classList.add('kb-open');
  });
  await page.waitForTimeout(450); // the sheet glides up
  const vh = await page.evaluate(() => window.innerHeight);
  const form = await sheet.locator('.as-input').boundingBox();
  const bottom = form.y + form.height;
  expect(bottom).toBeLessThanOrEqual(vh - 336);
  expect(bottom).toBeGreaterThan(vh - 336 - 24);
  // The chat itself is still at the newest message.
  await expect(sheet.locator('.as-chips')).toBeHidden();
});

/*
 * iOS 26 home-screen apps can leave the visual viewport shrunk after the keyboard closes, and a
 * keyboard height taller than the screen once got remembered: the Edit Debt sheet became a strip
 * at the top showing only Save Changes and Cancel. Sizes no keyboard has are now ignored.
 */
const fakeViewport = (page, height) => page.evaluate((h) => {
  const vv = window.visualViewport;
  Object.defineProperty(vv, 'height', { configurable: true, get: () => h });
  Object.defineProperty(vv, 'offsetTop', { configurable: true, get: () => 0 });
  vv.dispatchEvent(new Event('resize'));
}, height);

async function openEditDebt(page) {
  await openApp(page, { route: 'debt', mode: 'dark' });
  await page.getByTitle('Edit').filter({ visible: true }).first().click();
  const sheet = page.getByRole('dialog', { name: 'Edit Debt' });
  await expect(sheet).toBeVisible();
  return sheet;
}
const sheetHeight = (sheet) => sheet.evaluate((el) => el.getBoundingClientRect().height);

test('a remembered keyboard taller than the screen never squashes a sheet', async ({ page, isMobile }) => {
  test.skip(!isMobile, 'phone keyboards only');
  await page.addInitScript(() => localStorage.setItem('fos.kbHeight', '700'));
  const sheet = await openEditDebt(page);
  await sheet.getByLabel('Balance ($)').focus();
  const vh = await page.evaluate(() => window.innerHeight);
  await expect.poll(() => sheetHeight(sheet)).toBeGreaterThan(vh * 0.38);
  await expect(sheet.getByRole('heading', { name: 'Edit Debt' })).toBeInViewport();
  await expect(sheet.getByLabel('Debt Name')).toBeInViewport();
  expect(await page.evaluate(() => localStorage.getItem('fos.kbHeight'))).toBeNull();
});

test('a viewport left shrunk after the keyboard closes gives the sheet its full height back', async ({ page, isMobile }) => {
  test.skip(!isMobile, 'phone keyboards only');
  const sheet = await openEditDebt(page);
  const vh = await page.evaluate(() => window.innerHeight);
  const before = await sheetHeight(sheet);
  await sheet.getByLabel('Balance ($)').focus();
  await fakeViewport(page, vh - 336); // the keyboard is up
  await expect(page.locator('html')).toHaveClass(/kb-open/);
  await page.evaluate(() => document.activeElement.blur());
  await fakeViewport(page, vh - 336); // keyboard gone, viewport still reports it
  await expect(page.locator('html')).not.toHaveClass(/kb-open/);
  await expect.poll(() => sheetHeight(sheet)).toBeGreaterThanOrEqual(before - 1);
  // And a "keyboard" taller than most of the screen is never believed while typing either.
  await sheet.getByLabel('Balance ($)').focus();
  await fakeViewport(page, 90);
  await page.waitForTimeout(1000);
  await expect(page.locator('html')).not.toHaveClass(/kb-open/);
  await expect(sheet.getByRole('heading', { name: 'Edit Debt' })).toBeInViewport();
});

test('a viewport still shrunk from an earlier keyboard is not taken for a keyboard', async ({ page, isMobile }) => {
  test.skip(!isMobile, 'phone keyboards only');
  // iOS 26: the keyboard closed a while ago but the viewport still reports it (Edit Recurring
  // showed only its top third, ending at Category).
  await page.addInitScript(() => localStorage.setItem('fos.kbHeight', '336'));
  const sheet = await openEditDebt(page);
  const vh = await page.evaluate(() => window.innerHeight);
  const before = await sheetHeight(sheet);
  await fakeViewport(page, vh - 336);
  // A field gets focus but no keyboard comes up (the viewport never changes after it).
  await sheet.getByLabel('Balance ($)').focus();
  await page.waitForTimeout(1100);
  await expect(page.locator('html')).not.toHaveClass(/kb-open/);
  await expect.poll(() => sheetHeight(sheet)).toBeGreaterThanOrEqual(before - 1);
  await expect(sheet.getByRole('heading', { name: 'Edit Debt' })).toBeInViewport();
});

test('the sheet comes back down when the keyboard goes but the field keeps focus', async ({ page, isMobile }) => {
  test.skip(!isMobile, 'phone keyboards only');
  const sheet = await openEditDebt(page);
  const vh = await page.evaluate(() => window.innerHeight);
  await sheet.getByLabel('Balance ($)').focus();
  await fakeViewport(page, vh - 336);
  await expect(page.locator('html')).toHaveClass(/kb-open/);
  await fakeViewport(page, vh);
  await expect(page.locator('html')).not.toHaveClass(/kb-open/);
  await expect(sheet.getByRole('heading', { name: 'Edit Debt' })).toBeInViewport();
});

// Arden's laptop showed the Add sheet as an empty strip across Today. A computer has no on-screen
// keyboard, so a viewport that changes size (a browser panel, a resized window) while a field has
// focus must not count as one, and the sheet is always as tall as its own content there.
for (const style of STYLES) {
  test(`${style}: on a computer the Add sheet is never squeezed into a strip`, async ({ page, isMobile, errors }) => {
    test.skip(isMobile, 'desktop only');
    await openApp(page, { style });
    await page.getByRole('button', { name: /^Add/ }).filter({ visible: true }).first().click();
    const sheet = page.getByRole('dialog', { name: 'Add a transaction' });
    await expect(sheet).toBeVisible();
    await sheet.getByLabel('Description').focus();
    await page.evaluate(() => {
      const vv = window.visualViewport;
      const h = Math.round(window.innerHeight * 0.6); // looks just like a keyboard
      Object.defineProperty(vv, 'height', { get: () => h, configurable: true });
      vv.dispatchEvent(new Event('resize'));
    });
    await page.waitForTimeout(400);
    await expect(page.locator('html')).not.toHaveClass(/kb-open/);
    const { height, content } = await sheet.evaluate((el) => ({ height: el.offsetHeight, content: el.scrollHeight }));
    expect(height).toBeGreaterThan(400);
    expect(height).toBeGreaterThanOrEqual(content);
    await expect(sheet.getByRole('tab', { name: 'Money out' })).toBeInViewport();
    await expect(sheet.locator('.ad-save')).toBeInViewport();
    expect(errors).toEqual([]);
  });
}
