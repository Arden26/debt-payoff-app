/**
 * Every page, in every style, with every data set: no crash, no console error, no error card,
 * nothing wider than the screen, cut off or overlapping. This is the check that would have caught PR #51's blank screen
 * (it only happened when "what you have now" was set).
 */
import { test, expect, openApp, SCENARIOS, STYLES, ROUTES } from './fixtures.js';

async function visitAll(page, errors, { width } = {}) {
  test.setTimeout(120_000); // every page and every tab inside it: ~30 s alone, longer on a busy computer
  const problems = [];
  for (const route of ROUTES) {
    await page.evaluate((r) => { window.location.hash = r ? `/${r}` : ''; }, route);
    // The page asked for is really on screen (on a busy computer the old one can linger).
    await page.locator(`[class~="au-view-${route || 'dashboard'}"], [class~="ps-view-${route || 'dashboard'}"]`).waitFor();
    await page.waitForTimeout(350);
    const name = route || 'today';
    await check(name);
    // Pages with tabs inside: every one of them, not just the first.
    const tabs = page.locator('.ux-tabs [role="tab"]');
    for (let i = 1; i < await tabs.count(); i++) {
      await tabs.nth(i).click();
      await page.waitForTimeout(350);
      await check(`${name} ${await tabs.nth(i).innerText()}`);
    }
  }
  async function check(name) {
    if (await page.getByRole('button', { name: 'Try again' }).count()) problems.push(`${name}: error card shown`);
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    if (overflow > 1) problems.push(`${name}: ${overflow}px wider than the screen${width ? ` at ${width}px` : ''}`);
    const main = await page.evaluate(() => document.body.innerText.trim().length);
    if (main < 40) problems.push(`${name}: page is blank`);
    // The app's own screen checks (lib/screenCheck.js): the same ones that run for real people.
    // (Not yet the four newest: the pages they flag are being redesigned. The Mac tester reports them.)
    const later = ['touching', 'empty-space', 'under-clock', 'stuck-highlight'];
    const faults = (await page.evaluate(() => window.__fosScan())).filter((f) => !later.includes(f.check));
    problems.push(...faults.map((f) => `${name}: ${f.check} by ${f.over}px on ${f.target}`));
  }
  expect(problems, problems.join('\n')).toEqual([]);
  expect(errors, errors.join('\n')).toEqual([]);
}

for (const scenario of Object.keys(SCENARIOS)) {
  for (const [i, style] of STYLES.entries()) {
    const mode = (i + scenario.length) % 2 ? 'dark' : 'light';
    test(`${scenario} data · ${style} ${mode}: every page opens cleanly`, async ({ page, errors }) => {
      await openApp(page, { scenario, style, mode });
      await visitAll(page, errors);
    });
  }
}

test.describe('small phone (320px)', () => {
  test.use({ viewport: { width: 320, height: 640 } });
  for (const style of STYLES) {
    test(`${style}: nothing spills off a 320px screen`, async ({ page, errors }) => {
      await openApp(page, { scenario: 'full', style });
      await visitAll(page, errors, { width: 320 });
    });
  }
});
