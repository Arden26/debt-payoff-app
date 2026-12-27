/**
 * The website inside our own iPhone app (ios/, docs/IOS_APP.md). The app's native bridge is faked
 * here; the real thing is checked on a phone. Browsers never see any of this.
 */
import { test, expect, openApp, unfold } from './fixtures.js';

const asIPhoneApp = (page, { permission = 'granted' } = {}) => page.addInitScript((answer) => {
  const calls = [];
  let asked = false;
  let pending = [];
  const log = (name, result) => async (arg) => { calls.push([name, arg]); return typeof result === 'function' ? result(arg) : result; };
  window.appCalls = calls;
  window.Capacitor = {
    isNativePlatform: () => true,
    Plugins: {
      Haptics: { impact: log('impact'), selectionChanged: log('select') },
      SystemBars: { setStyle: log('bar') },
      LocalNotifications: {
        checkPermissions: async () => ({ display: asked ? answer : 'prompt' }),
        requestPermissions: async () => { asked = true; return { display: answer }; },
        getPending: async () => ({ notifications: pending }),
        schedule: log('schedule', (a) => { pending = [...pending, ...a.notifications]; }),
        cancel: log('cancel', (a) => { pending = pending.filter((n) => !a.notifications.some((c) => c.id === n.id)); }),
        addListener: (_name, fn) => { window.tapReminder = (url) => fn({ notification: { extra: { url } } }); },
      },
    },
  };
}, permission);
const calls = (page, name) => page.evaluate((n) => window.appCalls.filter(([k]) => k === n).map(([, a]) => a), name);

test('reminders are handed to the phone, and turning them off takes them back', async ({ page, errors }) => {
  await asIPhoneApp(page);
  const { saves } = await openApp(page, { route: 'settings' });
  await unfold(page, 'Payment reminders');
  const toggle = page.getByRole('switch', { name: 'Payment reminders' });
  await toggle.scrollIntoViewIfNeeded();
  await expect(toggle).toHaveAttribute('aria-checked', 'false');
  await toggle.click();
  await expect(toggle).toHaveAttribute('aria-checked', 'true');
  await expect.poll(async () => (await calls(page, 'schedule')).length).toBeGreaterThan(0);
  const [{ notifications }] = await calls(page, 'schedule');
  expect(notifications.some((n) => /Phone/.test(n.title + n.body))).toBe(true);
  expect(notifications.length).toBeLessThanOrEqual(50);
  // This phone's switch only: the website's own reminders are left as they were.
  expect(saves.some((s) => s.settings?.notificationsEnabled)).toBe(false);

  await toggle.click();
  await expect(toggle).toHaveAttribute('aria-checked', 'false');
  await expect.poll(async () => (await calls(page, 'cancel')).at(-1)?.notifications.length).toBe(notifications.length);
  expect(errors).toEqual([]);
});

test('reminders refused in iPhone Settings say where to turn them on', async ({ page }) => {
  await asIPhoneApp(page, { permission: 'denied' });
  await openApp(page, { route: 'settings' });
  await unfold(page, 'Payment reminders');
  await page.getByRole('switch', { name: 'Payment reminders' }).click();
  await expect(page.getByText(/iPhone Settings → Apps → FinanceOS → Notifications/)).toBeVisible();
});

test('taps use the real haptics, the clock matches the page, and a tapped reminder opens its page', async ({ page, errors }) => {
  await asIPhoneApp(page);
  await openApp(page, { mode: 'light' });
  await expect(page.locator('html')).toHaveClass(/in-app/);
  await expect(page.locator('html')).toHaveClass(/standalone/);
  expect((await calls(page, 'bar')).at(-1)).toEqual({ style: 'LIGHT' });
  await page.locator('nav button, nav a').filter({ visible: true }).nth(1).click();
  await expect.poll(async () => (await calls(page, 'select')).length).toBeGreaterThan(0);
  await page.evaluate(() => window.tapReminder('/#/debt'));
  await expect(page).toHaveURL(/#\/debt$/);
  await page.evaluate(() => { window.location.hash = '/settings'; });
  await expect(page.getByText('Add FinanceOS to your home screen')).toHaveCount(0);
  expect(errors).toEqual([]);
});

test('signed out, the app opens on the sign-in page without the keyboard', async ({ page }) => {
  await asIPhoneApp(page);
  await page.route('**/api/**', (route) => route.fulfill({ status: 401, json: { error: 'signed_out' } }));
  await page.goto('/');
  const login = page.getByLabel('Email or username');
  await expect(login).toBeVisible();
  await expect(login).not.toBeFocused();
  await expect(page.getByText('Add FinanceOS to your home screen')).toHaveCount(0);
});
