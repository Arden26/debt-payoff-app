import { expect } from '@playwright/test';
import { test, openApp, unfold } from './fixtures.js';

/**
 * Reminders that arrive when the app is closed (docs/REMINDERS.md). Real push needs a push
 * service, so the browser's push sign-up is faked here; the server side is unit tested
 * (src/utils/__tests__/pushReminders.test.js, webpush.test.js).
 */

const ENDPOINT = 'https://web.push.apple.com/e2e-device';

/** A browser that can sign up for push (service workers are off in these tests). */
async function fakePush(page) {
  await page.addInitScript((endpoint) => {
    let sub = null;
    const pushManager = {
      getSubscription: async () => sub,
      subscribe: async () => {
        sub = {
          endpoint,
          options: {},
          toJSON: () => ({ endpoint, keys: { p256dh: 'p', auth: 'a' } }),
          unsubscribe: async () => { sub = null; return true; },
        };
        return sub;
      },
    };
    const reg = { pushManager, showNotification: async () => {} };
    window.PushManager = window.PushManager || function PushManager() {};
    // iOS only has notifications in the home-screen app (Arden's setup), so Safari's engine
    // in a plain tab has none: give it the home-screen app's.
    if (!('Notification' in window)) {
      window.Notification = Object.assign(function Notification() {}, { permission: 'granted', requestPermission: async () => 'granted' });
    }
    Object.defineProperty(navigator.serviceWorker, 'getRegistration', { value: async () => reg });
  }, ENDPOINT);
}

/** Collects /api/push calls; GET answers like a server with keys set up. */
async function pushApi(page) {
  const calls = [];
  await page.route('**/api/push**', (route) => {
    const req = route.request();
    if (req.method() === 'GET') return route.fulfill({ json: { configured: true, publicKey: 'BAAA', subscribed: false } });
    const body = req.postDataJSON();
    calls.push(body);
    return route.fulfill({ json: body.action === 'test' ? { ok: true, delivered: 1 } : { ok: true } });
  });
  return calls;
}

const sideways = (page) => page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);

test('turning reminders on signs this phone up for reminders with the app closed', async ({ page, context, errors }) => {
  await context.grantPermissions(['notifications']);
  await fakePush(page);
  await openApp(page, { route: 'settings' });
  const calls = await pushApi(page); // after openApp: its catch-all route is registered first

  await unfold(page, 'Payment reminders');
  const toggle = page.getByRole('switch', { name: 'Payment reminders' });
  await toggle.scrollIntoViewIfNeeded();
  await expect(toggle).toHaveAttribute('aria-checked', 'false');
  await toggle.click();
  await expect(toggle).toHaveAttribute('aria-checked', 'true');
  await expect(page.getByText(/reach this phone even when FinanceOS is closed/)).toBeVisible();
  const subscribe = calls.find((c) => c.action === 'subscribe');
  expect(subscribe.subscription.endpoint).toBe(ENDPOINT);
  expect(subscribe.tz).toBe('America/Los_Angeles');

  // Pick the hour: it's a synced setting.
  const hour = page.getByLabel('Send them at');
  await expect(hour).toHaveValue('9');
  await hour.selectOption('7');
  await expect(hour).toHaveValue('7');

  await page.getByRole('button', { name: 'Send a test' }).click();
  await expect(page.getByText('Test reminder sent')).toBeVisible();
  expect(calls.some((c) => c.action === 'test' && c.endpoint === ENDPOINT)).toBe(true);
  expect(await sideways(page)).toBeLessThanOrEqual(1);

  // Off again: the server forgets this device.
  await toggle.click();
  await expect(toggle).toHaveAttribute('aria-checked', 'false');
  await expect.poll(() => calls.some((c) => c.action === 'unsubscribe' && c.endpoint === ENDPOINT)).toBe(true);
  expect(errors).toEqual([]);
});

test('when the server has no reminder keys yet, reminders still work while the app is open', async ({ page, context, errors }) => {
  await context.grantPermissions(['notifications']);
  await fakePush(page);
  await openApp(page, { route: 'settings' });
  await page.route('**/api/push**', (route) => route.fulfill({ json: { configured: false, publicKey: null, subscribed: false } }));

  await unfold(page, 'Payment reminders');
  const toggle = page.getByRole('switch', { name: 'Payment reminders' });
  await toggle.scrollIntoViewIfNeeded();
  await toggle.click();
  await expect(toggle).toHaveAttribute('aria-checked', 'true');
  await expect(page.getByText(/aren’t set up on the server yet/)).toBeVisible();
  await expect(page.getByLabel('Send them at')).toHaveCount(0);
  expect(errors).toEqual([]);
});
