/**
 * The tester: walks every page the way a person on a tall iPhone would, with made-up data, and
 * notes what the app's screen checks find (lib/screenCheck.js): at the top, part-way down, and
 * on each of a page's tabs. Runs on the Mac mini (scripts/mini/tester.mjs) or with
 * `npx playwright test -c playwright.tester.config.js`. It never fails on a finding.
 */
import { writeFileSync, mkdirSync } from 'node:fs';
import { test, openApp, ROUTES, STYLES } from '../e2e/fixtures.js';
import { APP_VERSION } from '../src/lib/version.js';

const OUT = process.env.TESTER_OUT || 'test-results/findings';

for (const style of STYLES) {
  test(`walk ${style}`, async ({ page }) => {
    const size = page.viewportSize();
    // The strip for the clock and the home bar, as on an iPhone home-screen app.
    const cdp = await page.context().newCDPSession(page);
    await cdp.send('Emulation.setSafeAreaInsetsOverride', { insets: { top: 59, bottom: 34 } });
    await openApp(page, { style, mode: 'dark' });
    const reports = [];
    const settle = async () => { await page.clock.runFor(800); await page.waitForTimeout(250); };
    for (const route of ROUTES) {
      await page.evaluate((r) => { window.location.hash = r ? `/${r}` : ''; window.scrollTo(0, 0); }, route);
      await settle();
      const found = new Map();
      const note = (list) => list.forEach((f) => found.set(`${f.check}|${f.target}`, f));
      const look = async () => note(await page.evaluate(() => window.__fosScan()));
      const scrollThrough = async () => {
        const height = await page.evaluate(() => document.documentElement.scrollHeight);
        for (let y = 0; y < Math.min(height, 12000); y += 500) {
          await page.evaluate((to) => window.scrollTo(0, to), y);
          await settle();
          await look();
        }
      };
      await scrollThrough();
      // Each of the page's own tabs.
      const tabs = page.locator('.ux-tabs [role="tab"]');
      for (let i = 0; i < await tabs.count(); i++) {
        await page.evaluate(() => window.scrollTo(0, 0));
        await tabs.nth(i).click();
        await settle();
        note(await tabs.nth(i).evaluate((b) => (window.__fosChipStuck(b)
          ? [{ check: 'stuck-highlight', target: 'div.ux-tabs>button', w: b.offsetWidth, h: b.offsetHeight, over: 0 }] : [])));
        await scrollThrough();
      }
      if (found.size) {
        const id = (route || 'dashboard').replace(/[^a-z]/g, '');
        reports.push({ page: id, version: APP_VERSION, auto: { style, mode: 'dark', screen: `${size.width}x${size.height}`, findings: [...found.values()] } });
      }
    }
    mkdirSync(OUT, { recursive: true });
    writeFileSync(`${OUT}/${style}.json`, JSON.stringify(reports, null, 2));
  });
}
