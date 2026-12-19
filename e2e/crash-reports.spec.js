/**
 * Crashes report themselves to the owner's feedback inbox (lib/crashReport.js): an error nobody
 * caught posts one `[auto]` bug report with the page and app version, and the same crash again
 * does not post twice.
 */
import { test, expect, openApp } from './fixtures.js';
import { APP_VERSION } from '../src/lib/version.js';

test('an uncaught error sends one [auto] crash report', async ({ page }) => {
  await openApp(page, { route: 'plan' });
  const reports = [];
  await page.route('**/api/feedback', async (route) => {
    reports.push(route.request().postDataJSON());
    await route.fulfill({ status: 200, contentType: 'application/json', body: '{"ok":true}' });
  });
  page.on('pageerror', () => {}); // the thrown error is the point of this test
  // A tap whose handler throws: a real uncaught error (timers are faked by the test clock).
  await page.evaluate(() => {
    const b = document.createElement('button');
    b.id = 'boom';
    b.addEventListener('click', () => { throw new Error('Test crash 42'); });
    document.body.append(b);
  });
  const boom = () => page.evaluate(() => document.getElementById('boom').click());
  await boom();
  await expect.poll(() => reports.length).toBe(1);
  await boom();
  await page.waitForTimeout(400);
  expect(reports).toHaveLength(1);
  const [r] = reports;
  expect(r.kind).toBe('bug');
  expect(r.page).toBe('plan');
  expect(r.version).toBe(APP_VERSION);
  expect(r.message).toMatch(/^\[auto\] Screen crashed \(uncaught\) on plan: Error: Test crash 42\./);
});
