/**
 * Typing feels like Messages: the assistant's message box wraps and grows, then scrolls; sending
 * keeps the keyboard up; and the page behind a sheet stays exactly where it was.
 * (A real on-screen keyboard can't be shown in a test; the sheet's keyboard layout is checked by
 * setting the same variables native.js sets when one is up.)
 */
import { test, expect, openApp, STYLES } from './fixtures.js';

const fakeViewport = (page, height) => page.evaluate((h) => {
  const vv = window.visualViewport;
  Object.defineProperty(vv, 'height', { configurable: true, get: () => h });
  Object.defineProperty(vv, 'offsetTop', { configurable: true, get: () => 0 });
  vv.dispatchEvent(new Event('resize'));
}, height);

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

test('the page behind a sheet stays where it was', async ({ page, isMobile, browserName }) => {
  await openApp(page, { route: 'transactions' });
  await page.evaluate(() => window.scrollTo({ top: 400, behavior: 'instant' }));
  const y = await page.evaluate(() => window.scrollY);
  test.skip(y < 100, 'page too short to scroll');

  await page.getByRole('button', { name: 'Add transaction' }).filter({ visible: true }).first().click();
  const sheet = page.getByRole('dialog', { name: 'Add a transaction' });
  await expect(sheet).toBeVisible();
  // Pinned: the page can't be scrolled (or pushed up by the keyboard) behind the sheet.
  if (isMobile) expect(await page.evaluate(() => getComputedStyle(document.body).position)).toBe('fixed');
  // Where the page was as the sheet opened (in WebKit, Playwright's tap itself scrolls a few pt).
  const at = isMobile ? await page.evaluate(() => -parseFloat(document.body.style.top)) : y;
  expect(Math.abs(at - y)).toBeLessThan(20);
  await sheet.getByLabel('Description').click();
  // (Playwright has no mouse wheel on a WebKit phone; a script scroll tries the same.)
  if (browserName === 'webkit' && isMobile) await page.evaluate(() => window.scrollBy(0, 600));
  else await page.mouse.wheel(0, 600);
  await sheet.getByRole('button', { name: 'Close' }).click();
  await expect(sheet).toBeHidden();
  expect(await page.evaluate(() => Math.round(window.scrollY))).toBe(Math.round(at));
  expect(await page.evaluate(() => document.body.style.position)).toBe('');
});

test('with the keyboard up, the chat sheet sits right on top of it', async ({ page, isMobile }) => {
  test.skip(!isMobile, 'phone only');
  await openApp(page);
  const sheet = await openAssistant(page);
  // A 336pt keyboard comes up for the message box on this 664pt-tall screen.
  await sheet.getByLabel('Message the assistant').focus();
  await fakeViewport(page, (await page.evaluate(() => window.innerHeight)) - 336);
  await expect(page.locator('html')).toHaveClass(/kb-open/);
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

/*
 * Arden's iPhone (home-screen app, iOS 26), four times: after the keyboard had been up, a sheet
 * showed as a strip at the top of the screen with nothing under it, until switching apps and
 * back. iOS goes on reporting a page far shorter than the screen (innerHeight, the visual viewport
 * and dvh all stay small). A sheet must not take its size from any of those: it keeps the app's
 * real height, the app tries to make iOS measure again, and it reports what it saw.
 */
const asHomeScreenApp = (page) => page.addInitScript(() => {
  Object.defineProperty(Navigator.prototype, 'standalone', { configurable: true, get: () => true });
});
test('on an iPhone home screen the page asks for the whole screen', async ({ page, isMobile }) => {
  test.skip(!isMobile, 'iPhone only');
  await asHomeScreenApp(page);
  await openApp(page);
  expect(await page.evaluate(() => document.documentElement.offsetHeight)).toBe(page.viewportSize().height);
});

async function openEditRecurring(page, style = 'aura') {
  await openApp(page, { route: 'subscriptions', mode: 'dark', style });
  await page.getByRole('button', { name: /^Edit/ }).first().evaluate((b) => b.click());
  const sheet = page.getByRole('dialog', { name: 'Edit Recurring Item' });
  await expect(sheet).toBeVisible();
  await page.waitForTimeout(500); // slid up
  return sheet;
}
const box = (loc) => loc.evaluate((el) => { const r = el.getBoundingClientRect(); return { top: r.top, bottom: r.bottom, height: r.height }; });

for (const style of STYLES) {
  test(`${style}: a sheet opened from a list fills the screen, top to bottom`, async ({ page, isMobile }) => {
    test.skip(!isMobile, 'phone sheets only');
    const sheet = await openEditRecurring(page, style);
    const vh = await page.evaluate(() => window.innerHeight);
    const scrim = await box(page.locator('.sheet-scrim'));
    expect(scrim.top).toBe(0); // once sat 24px low, from the list's own spacing
    expect(scrim.bottom).toBe(vh);
    await expect.poll(async () => (await box(sheet)).bottom).toBeLessThanOrEqual(vh + 0.5); // done sliding up
  });

  test(`${style}: a page iOS left far too short after the keyboard doesn't squash the sheet`, async ({ page, isMobile }) => {
    test.skip(!isMobile, 'phone sheets only');
    await asHomeScreenApp(page);
    const sheet = await openEditRecurring(page, style);
    const size = page.viewportSize();
    const before = await box(sheet);
    // The keyboard comes up and goes away, and the page stays 80pt tall (what Arden's phone did).
    await sheet.getByLabel('Name').focus();
    await page.evaluate(() => document.activeElement.blur());
    await page.setViewportSize({ width: size.width, height: 80 });
    await expect.poll(() => page.evaluate(() => document.documentElement.style.getPropertyValue('--vvh'))).toBe(`${size.height}px`);
    // (The app's last try at making iOS measure again redraws the sheet, which slides up once more.)
    // With the page only 80pt tall the sheet is off screen, where a busy machine may not move the
    // slide-up along, so finish it first: what's checked is where the sheet ends up.
    const settled = () => sheet.evaluate((el) => {
      el.getAnimations().forEach((anim) => anim.finish());
      const r = el.getBoundingClientRect();
      return { top: r.top, bottom: r.bottom, height: r.height };
    });
    await expect.poll(async () => Math.abs((await settled()).bottom - size.height), { timeout: 5000 }).toBeLessThanOrEqual(1);
    const after = await settled();
    expect(after.height).toBeGreaterThanOrEqual(before.height - 1);
    expect(after.top).toBeGreaterThanOrEqual(0);
    expect(Math.abs(after.bottom - size.height)).toBeLessThanOrEqual(1);
    await expect(page.locator('html')).not.toHaveClass(/kb-open/);
    // Tapping a field in that state must not make it vanish either.
    await sheet.getByLabel('Name').focus();
    await page.waitForTimeout(1100);
    const typing = await box(sheet);
    expect(typing.top).toBeGreaterThanOrEqual(0);
    expect(typing.height).toBeGreaterThan(250);
    // Back to normal once iOS reports the real size again.
    await page.evaluate(() => document.activeElement.blur());
    await page.setViewportSize(size);
    await expect.poll(() => page.evaluate(() => document.documentElement.style.getPropertyValue('--vvh'))).toBe('');
  });
}

test('a page left slid up the screen after the keyboard: the sheet follows it, and the app tries to put it right and reports it', async ({ page, isMobile }) => {
  test.skip(!isMobile, 'phone sheets only');
  await asHomeScreenApp(page);
  const reports = [];
  page.on('request', (r) => { if (r.url().endsWith('/api/feedback')) reports.push(r.postDataJSON()); });
  const sheet = await openEditRecurring(page);
  await page.evaluate(() => {
    window.__nudges = 0;
    const scrollTo = window.scrollTo.bind(window);
    window.scrollTo = (...a) => { window.__nudges += 1; scrollTo(...a); };
    new MutationObserver(() => { window.__viewportReset = true; })
      .observe(document.querySelector('meta[name="viewport"]'), { attributes: true });
    const vv = window.visualViewport;
    Object.defineProperty(vv, 'offsetTop', { configurable: true, get: () => 300 });
    vv.dispatchEvent(new Event('scroll'));
  });
  await sheet.getByLabel('Name').focus();
  await page.evaluate(() => document.activeElement.blur());
  await expect.poll(() => page.evaluate(() => document.documentElement.style.getPropertyValue('--vvt'))).toBe('300px');
  await expect.poll(() => reports.length, { timeout: 5000 }).toBe(1);
  expect(reports[0].kind).toBe('bug');
  expect(reports[0].message).toMatch(/^\[auto\] Screen left out of place.*Put right by: nothing.*"vt":300/);
  expect(await page.evaluate(() => window.__nudges)).toBeGreaterThan(0);
  expect(await page.evaluate(() => window.__viewportReset)).toBe(true);
  // The viewport tag is back as it was, and the sheet is still there.
  expect(await page.evaluate(() => document.querySelector('meta[name="viewport"]').content)).toContain('viewport-fit=cover');
  await expect(sheet.getByRole('heading', { name: 'Edit Recurring Item' })).toBeVisible();
  // Once iOS has the page back in place, the sheet is back to plain CSS.
  await page.evaluate(() => {
    const vv = window.visualViewport;
    Object.defineProperty(vv, 'offsetTop', { configurable: true, get: () => 0 });
    vv.dispatchEvent(new Event('scroll'));
  });
  await expect.poll(() => page.evaluate(() => document.documentElement.style.getPropertyValue('--vvt'))).toBe('');
});

test('iOS: with the keyboard up, the last field of a sheet can scroll clear of the floating form bar', async ({ page, isMobile }) => {
  test.skip(!isMobile, 'phone keyboards only');
  const sheet = await openEditRecurring(page);
  const vh = await page.evaluate(() => window.innerHeight);
  await sheet.getByLabel('Name').focus();
  await fakeViewport(page, vh - 336);
  await expect(page.locator('html')).toHaveClass(/kb-open/);
  await page.waitForTimeout(450);
  const scroller = sheet.locator('.overflow-y-auto');
  // Polled: on a busy machine Safari's engine can still be gliding the sheet up after 450ms.
  await expect.poll(async () => {
    await scroller.evaluate((el) => { el.scrollTop = el.scrollHeight; });
    return (await box(sheet.getByRole('button', { name: /Save|Add|Update/ }).last())).bottom;
  }).toBeLessThanOrEqual(vh - 336 - 60);
  expect((await box(sheet)).top).toBeGreaterThanOrEqual(0);
});

/*
 * Arden's iPhone, Dec 27: typing to the assistant made the chat and the page behind it move up and
 * down. While the keyboard is up iOS can slide the whole app up by as much as the keyboard's height
 * (the phone's own report: page 956pt tall, slid up 459pt with a sheet open). This stands in for
 * that: slide(y) moves the visible area like iOS does, and scrolling the page home undoes it.
 */
const iPhoneKeyboard = (page, kb) => page.evaluate((height) => {
  const vv = window.visualViewport;
  const full = window.innerHeight;
  let top = 0;
  Object.defineProperty(vv, 'height', { configurable: true, get: () => full - height });
  Object.defineProperty(vv, 'offsetTop', { configurable: true, get: () => top });
  Object.defineProperty(window, 'scrollY', { configurable: true, get: () => top });
  const moved = () => setTimeout(() => vv.dispatchEvent(new Event('scroll')), 0);
  window.scrollTo = (x, y) => {
    const to = typeof x === 'object' ? x.top : y;
    if (to !== top) { top = to; moved(); }
  };
  window.__slide = (y) => { top = y; vv.dispatchEvent(new Event('scroll')); };
  vv.dispatchEvent(new Event('resize'));
}, kb);

/** Where the sheet is on the glass in every frame while iOS slides the app up again and again. */
const watchSheet = (page, slides) => page.evaluate(async (ys) => {
  const sheet = document.querySelector('.as-sheet');
  const seen = [];
  let on = true;
  const frame = () => {
    const r = sheet.getBoundingClientRect();
    seen.push({ top: Math.round(r.top - window.scrollY), bottom: Math.round(r.bottom - window.scrollY), open: document.documentElement.classList.contains('kb-open') });
    if (on) requestAnimationFrame(frame);
  };
  frame();
  for (const y of ys) {
    window.__slide(y);
    await new Promise((r) => { setTimeout(r, 160); });
  }
  await new Promise((r) => { setTimeout(r, 500); });
  on = false;
  const range = (k) => Math.max(...seen.map((s) => s[k])) - Math.min(...seen.map((s) => s[k]));
  return { frames: seen.length, topMoved: range('top'), bottomMoved: range('bottom'), alwaysOpen: seen.every((s) => s.open) };
}, slides);

for (const style of STYLES) {
  test(`${style}: the chat stays still while you type, even when iOS slides the app up`, async ({ page, isMobile }) => {
    test.skip(!isMobile, 'phone keyboards only');
    await openApp(page, { style });
    const sheet = await openAssistant(page);
    await sheet.getByLabel('Message the assistant').focus();
    await iPhoneKeyboard(page, 336);
    await expect(page.locator('html')).toHaveClass(/kb-open/);
    await page.waitForTimeout(1100); // risen, and the guess has been checked
    const seen = await watchSheet(page, [44, 336, 120, 300, 60]);
    expect(seen.alwaysOpen).toBe(true);
    expect(seen.topMoved).toBeLessThanOrEqual(1);
    expect(seen.bottomMoved).toBeLessThanOrEqual(1);
    // What was slid isn't mistaken for a different keyboard next time.
    expect(await page.evaluate(() => localStorage.getItem('fos.kbHeight'))).toBe('336');
  });
}

test('a slide iOS refuses to undo is followed, so the chat is never left off the screen', async ({ page, isMobile }) => {
  test.skip(!isMobile, 'phone keyboards only');
  await openApp(page);
  const sheet = await openAssistant(page);
  await sheet.getByLabel('Message the assistant').focus();
  await iPhoneKeyboard(page, 336);
  await expect(page.locator('html')).toHaveClass(/kb-open/);
  await page.evaluate(() => { window.scrollTo = () => {}; window.__slide(90); });
  await expect.poll(() => page.evaluate(() => document.documentElement.style.getPropertyValue('--vvt'))).toBe('90px');
  await page.evaluate(() => window.__slide(0));
  await expect.poll(() => page.evaluate(() => document.documentElement.style.getPropertyValue('--vvt'))).toBe('');
});

test('dragging the chat’s header or message box never moves the app; a long chat still scrolls', async ({ page, isMobile }) => {
  test.skip(!isMobile, 'phone only');
  await openApp(page);
  const sheet = await openAssistant(page);
  /** Does the app stop this drag from moving the page? */
  const held = (loc, dx, dy) => loc.evaluate((el, [x, y]) => {
    const fire = (type, cx, cy) => {
      const e = new Event(type, { bubbles: true, cancelable: true });
      const t = { clientX: cx, clientY: cy, target: el };
      Object.assign(e, { touches: type === 'touchend' ? [] : [t], changedTouches: [t] });
      el.dispatchEvent(e);
      return e.defaultPrevented;
    };
    fire('touchstart', 100, 300);
    const stopped = fire('touchmove', 100 + x, 300 + y);
    fire('touchend', 100 + x, 300 + y);
    return stopped;
  }, [dx, dy]);
  expect(await held(sheet.locator('.as-head'), 0, -30)).toBe(true);
  expect(await held(sheet.getByLabel('Message the assistant'), 0, -30)).toBe(true);
  expect(await held(sheet.locator('.as-chips'), -30, 2)).toBe(false); // sideways rows still slide
  await sheet.locator('.as-list').evaluate((el) => { const d = document.createElement('div'); d.style.cssText = 'height:3000px;flex:none'; el.append(d); });
  expect(await held(sheet.locator('.as-list'), 0, -30)).toBe(false);
});

test('a tap on the message box brings up the keyboard without asking iOS to move the page', async ({ page, isMobile }) => {
  test.skip(!isMobile, 'phone only');
  await openApp(page);
  const sheet = await openAssistant(page);
  const box = sheet.getByLabel('Message the assistant');
  await page.waitForTimeout(600); // slid up
  await box.evaluate((el) => {
    const focus = el.focus.bind(el);
    el.focus = (o) => { window.__focusedWith = o; focus(o); };
  });
  await box.tap();
  await expect(box).toBeFocused();
  expect(await page.evaluate(() => window.__focusedWith)).toEqual({ preventScroll: true });
  // Closing the chat puts the keyboard away first.
  await sheet.getByRole('button', { name: 'Close' }).tap();
  await expect(sheet).toBeHidden();
  await expect(page.locator('html')).not.toHaveClass(/kb-open/);
});

test('typing a long message keeps the chat on its newest message', async ({ page }) => {
  await openApp(page);
  const sheet = await openAssistant(page);
  const box = sheet.getByLabel('Message the assistant');
  for (let i = 0; i < 6; i += 1) { // enough to fill a computer's taller chat too
    await box.fill('when will I be debt-free?');
    await sheet.getByRole('button', { name: 'Send' }).click();
    await expect(sheet.locator('.as-msg.is-bot')).toHaveCount(i + 1);
  }
  await box.fill('one\ntwo\nthree\nfour\nfive');
  await page.waitForTimeout(500);
  const list = sheet.locator('.as-list');
  await list.evaluate((el) => { el.scrollTop = el.scrollHeight; });
  await page.waitForTimeout(100);
  const at = await list.evaluate((el) => el.scrollTop);
  expect(at).toBeGreaterThan(0);
  await box.press('End');
  await box.pressSequentially(' more');
  await page.waitForTimeout(100);
  expect(Math.abs((await list.evaluate((el) => el.scrollTop)) - at)).toBeLessThanOrEqual(1);
});

/*
 * On Arden's iPhone the ✕ that closes the chat slid under the clock and battery once the keyboard
 * was up, where taps do nothing. A test browser has no clock strip, so this gives it one of the
 * phone's size (--sat, native.css) and opens each kind of sheet with the keyboard up.
 */
const CLOCK = 62;
const SHEETS = {
  'the chat': async (page) => [await openAssistant(page), 'Message the assistant', 'Close'],
  'the Add sheet': async (page) => {
    await page.getByRole('button', { name: /^Add/ }).filter({ visible: true }).first().click();
    return [page.getByRole('dialog', { name: 'Add a transaction' }), 'Description', 'Close'];
  },
  'an edit sheet': async (page) => {
    await page.getByRole('button', { name: /^Edit/ }).first().evaluate((b) => b.click());
    return [page.getByRole('dialog', { name: 'Edit Recurring Item' }), 'Name', /close/i];
  },
};
for (const style of STYLES) {
  for (const [name, open] of Object.entries(SHEETS)) {
    test(`${style}: with the keyboard up, ${name} stops below the clock and its close button works`, async ({ page, isMobile }) => {
      test.skip(!isMobile, 'phone keyboards only');
      await openApp(page, { style, route: name === 'an edit sheet' ? 'subscriptions' : undefined });
      await page.evaluate((px) => document.documentElement.style.setProperty('--sat', `${px}px`), CLOCK);
      const [sheet, field, close] = await open(page);
      await expect(sheet).toBeVisible();
      await page.waitForTimeout(500); // slid up
      await sheet.getByLabel(field).first().focus();
      await iPhoneKeyboard(page, 336);
      await expect(page.locator('html')).toHaveClass(/kb-open/);
      await expect.poll(async () => Math.round((await box(sheet)).top)).toBeGreaterThanOrEqual(CLOCK);
      const button = sheet.getByRole('button', { name: close }).first();
      expect((await box(button)).top).toBeGreaterThanOrEqual(CLOCK);
      await page.waitForTimeout(450);
      await expect.poll(async () => Math.abs((await box(sheet)).bottom - (page.viewportSize().height - 336))).toBeLessThanOrEqual(1); // still on the keys
      expect((await box(sheet)).top).toBeGreaterThanOrEqual(CLOCK);
      await button.tap();
      await expect(sheet).toBeHidden();
    });
  }
}
