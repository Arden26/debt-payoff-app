/**
 * The app's own screen checks (lib/screenCheck.js): a made-up fault on a test copy is found,
 * reported once to the bug log, and holds no words from the screen.
 */
import { test, expect, openApp } from './fixtures.js';

/** Break the page on purpose: a button half off the right edge and a label cut off without "…". */
const breakScreen = (page) => page.evaluate(() => {
  const box = document.createElement('div');
  box.innerHTML = `
    <button class="made-up-menu" style="position:fixed;top:120px;right:-60px;width:120px;height:44px">Secret $900</button>
    <div class="made-up-label" style="position:fixed;top:200px;left:20px;width:60px;height:20px;overflow:hidden;white-space:nowrap">A very long label for Sam</div>`;
  document.body.append(box);
});

test('a made-up fault is found and reported once, without its words', async ({ page }) => {
  const reports = [];
  await openApp(page, { route: 'budget' });
  await page.route('**/api/feedback', async (route) => {
    reports.push(route.request().postDataJSON());
    await route.fulfill({ status: 200, contentType: 'application/json', body: '{"ok":true}' });
  });
  expect(await page.evaluate(() => window.__fosScan())).toEqual([]);
  await breakScreen(page);
  // The test clock is frozen: step it past the settle wait and the second look.
  const look = async () => {
    await page.evaluate(() => window.dispatchEvent(new Event('resize')));
    for (let i = 0; i < 6; i++) { await page.clock.runFor(1000); await page.waitForTimeout(150); }
  };
  await look();
  await expect.poll(() => reports.length).toBe(1);
  await look();
  expect(reports).toHaveLength(1);
  const [r] = reports;
  expect(r.auto.findings.map((f) => f.check).sort()).toEqual(['clipped-text', 'off-screen']);
  expect(r.page).toBe('budget');
  expect(JSON.stringify(r)).not.toMatch(/Secret|\$900|\bSam\b/);
});
