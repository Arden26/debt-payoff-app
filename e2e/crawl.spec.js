/**
 * Every page, in every style, with every data set: no crash, no console error, no error card,
 * nothing wider than the screen. This is the check that would have caught PR #51's blank screen
 * (it only happened when "what you have now" was set).
 */
import { test, expect, openApp, SCENARIOS, STYLES, ROUTES } from './fixtures.js';

async function visitAll(page, errors, { width } = {}) {
  const problems = [];
  for (const route of ROUTES) {
    await page.evaluate((r) => { window.location.hash = r ? `/${r}` : ''; }, route);
    await page.waitForTimeout(350);
    const name = route || 'today';
    if (await page.getByRole('button', { name: 'Try again' }).count()) problems.push(`${name}: error card shown`);
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    if (overflow > 1) problems.push(`${name}: ${overflow}px wider than the screen${width ? ` at ${width}px` : ''}`);
    const main = await page.evaluate(() => document.body.innerText.trim().length);
    if (main < 40) problems.push(`${name}: page is blank`);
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
