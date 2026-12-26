/**
 * Security headers and account security.
 * - Every page in every style runs under the real Content-Security-Policy from public/_headers
 *   (vite preview doesn't serve that file, so it's added here) with no violations.
 * - Settings → Account: change password, sign out other devices, delete account.
 * - Signing out leaves no money data on the device.
 */
import { readFileSync } from 'node:fs';
import { test, expect, openApp, STYLES, ROUTES, unfold } from './fixtures.js';

function headersFile() {
  const text = readFileSync(new URL('../public/_headers', import.meta.url), 'utf8');
  const out = {};
  for (const line of text.split('\n')) {
    const m = line.match(/^\s+([A-Za-z-]+):\s*(.+)$/);
    if (m) out[m[1]] = m[2].trim();
  }
  return out;
}
const HEADERS = headersFile();

async function withHeaders(page) {
  await page.route('**/*', async (route) => {
    if (route.request().resourceType() !== 'document') return route.fallback();
    const res = await route.fetch();
    await route.fulfill({ response: res, headers: { ...res.headers(), ...HEADERS } });
  });
  await page.addInitScript(() => {
    window.__csp = [];
    document.addEventListener('securitypolicyviolation', (e) => window.__csp.push(`${e.violatedDirective} ${e.blockedURI}`));
  });
}

test('the headers file sets a CSP that blocks framing', () => {
  expect(HEADERS['Content-Security-Policy']).toContain("frame-ancestors 'none'");
  expect(HEADERS['Content-Security-Policy']).toContain("object-src 'none'");
  expect(HEADERS['X-Frame-Options']).toBe('DENY');
});

for (const style of STYLES) {
  test(`${style}: every page runs under the CSP with no violations`, async ({ page, errors }) => {
    await withHeaders(page);
    await openApp(page, { scenario: 'full', style });
    for (const route of ROUTES) {
      await page.evaluate((r) => { window.location.hash = r ? `/${r}` : ''; }, route);
      await page.waitForTimeout(300);
    }
    expect(await page.evaluate(() => window.__csp)).toEqual([]);
    expect(errors, errors.join('\n')).toEqual([]);
  });
}

test('change password, sign out other devices, and delete account in Settings', async ({ page, errors }) => {
  await openApp(page, { scenario: 'full', route: 'settings' });
  const calls = [];
  await page.route('**/api/auth/*', async (route) => {
    const action = new URL(route.request().url()).pathname.split('/').pop();
    if (action === 'me') return route.fallback();
    calls.push([action, route.request().postDataJSON()]);
    const json = (body, status = 200) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
    if (action === 'password') {
      return route.request().postDataJSON().current === 'old-password-1'
        ? json({ ok: true, ended: 2 }) : json({ error: 'wrong_password' }, 403);
    }
    if (action === 'signout_others') return json({ ok: true, ended: 0 });
    if (action === 'delete') return json({ error: 'wrong_password' }, 403);
    return json({ ok: true });
  });

  await unfold(page, 'Password & security');
  await page.getByRole('button', { name: /Change password/ }).first().click();
  await page.getByLabel('Current password').fill('not-it-at-all');
  await page.getByLabel('New password').fill('a-brand-new-one');
  await page.getByRole('button', { name: 'Change password', exact: true }).click();
  await expect(page.getByRole('alert')).toHaveText('That isn’t your current password.');
  await page.getByLabel('Current password').fill('old-password-1');
  await page.getByRole('button', { name: 'Change password', exact: true }).click();
  await expect(page.getByRole('status')).toHaveText('Password changed. 2 other devices were signed out.');

  await page.getByRole('button', { name: /Sign out other devices/ }).first().click();
  await page.getByRole('button', { name: 'Sign out other devices', exact: true }).click();
  await expect(page.getByRole('status')).toHaveText('You weren’t signed in anywhere else.');

  await page.getByRole('button', { name: /Delete account/ }).click();
  await page.getByLabel('Enter your password to confirm').fill('wrong-one-here');
  await page.getByRole('button', { name: 'Delete my account' }).click();
  await expect(page.getByRole('alert')).toHaveText('That isn’t your current password.');

  expect(calls.map(([a]) => a)).toEqual(['password', 'password', 'signout_others', 'delete']);
  expect(calls[1][1]).toEqual({ current: 'old-password-1', password: 'a-brand-new-one' });
  expect(errors.filter((e) => !/403/.test(e)), errors.join('\n')).toEqual([]);
});

test('signing out leaves no money data on this device', async ({ page }) => {
  await openApp(page, { scenario: 'full', route: 'settings' });
  await page.waitForTimeout(1500); // let the cloud copy and base settle into storage
  const before = await page.evaluate(() => Object.keys(localStorage));
  expect(before).toContain('financeos_v1');
  await page.getByRole('button', { name: 'Sign out' }).first().click();
  // Only device preferences stay: style, light/dark, the Activity view, and which release notes
  // this device has shown (a version number, no money data), and which holiday hello it has shown.
  await expect.poll(() => page.evaluate(() => Object.keys(localStorage).filter((k) => !['financeos_style', 'financeos_theme', 'financeos_activity_view', 'financeos-seen-version', 'financeos-holiday-greeted'].includes(k)))).toEqual([]);
});
