import { inApp, appPlugin } from './iosApp.js';
import { DEFAULT_REMINDER_HOUR, remindersToPush } from '../utils/pushReminders.js';

/**
 * Reminders in the iPhone app. Web Push doesn't exist there, so the phone itself is given the next
 * few weeks of reminders each time the app opens or the data changes, and shows them on time even
 * when the app is closed. Same words, days and hour as the server's (src/utils/pushReminders.js).
 *
 * The switch is this app's own (saved on the phone): the synced one belongs to the website and
 * home-screen app, so having both apps never means turning one off to quiet the other.
 */

const ON_KEY = 'financeos_app_reminders';
const DAYS_AHEAD = 35;
const MAX = 50; // iOS keeps at most 64 waiting
const FIRST_ID = 7000;
const TEST_ID = 6999;

const plugin = () => appPlugin('LocalNotifications');

export const appRemindersOn = () => {
  try { return inApp() && localStorage.getItem(ON_KEY) === '1'; } catch { return false; }
};

/** 'granted' | 'denied' | 'prompt' */
export async function appPermission({ ask = false } = {}) {
  try {
    const p = plugin();
    const { display } = await (ask ? p.requestPermissions() : p.checkPermissions());
    return display === 'granted' || display === 'denied' ? display : 'prompt';
  } catch { return 'prompt'; }
}

/** What the phone should show and when: [{ title, body, url, at }]. Pure. */
export function planAppReminders(state, { now = new Date(), tz = Intl.DateTimeFormat().resolvedOptions().timeZone } = {}) {
  const settings = { ...state?.settings, notificationsEnabled: true };
  const hour = Number.isInteger(settings.reminderHour) ? settings.reminderHour : DEFAULT_REMINDER_HOUR;
  const sent = new Set();
  const out = [];
  // Start two weeks back (the longest "days before"), so what was already shown isn't shown again.
  for (let i = -14; i <= DAYS_AHEAD && out.length < MAX; i += 1) {
    const at = new Date(now.getFullYear(), now.getMonth(), now.getDate() + i, hour);
    const { messages, keys } = remindersToPush({ ...state, settings }, { now: at, tz, sent, force: true });
    keys.forEach((k) => sent.add(k));
    if (at.getTime() > now.getTime() + 60_000) out.push(...messages.map(({ title, body, url }) => ({ title, body, url, at })));
  }
  return out.slice(0, MAX);
}

async function clearPending(p) {
  const { notifications = [] } = await p.getPending();
  const ours = notifications.filter((n) => n.id >= FIRST_ID && n.id < FIRST_ID + MAX).map(({ id }) => ({ id }));
  if (ours.length) await p.cancel({ notifications: ours });
}

let last = ''; // what the phone already has, so nothing is redone for nothing
let queue = Promise.resolve();
const inOrder = (job) => { queue = queue.then(job).catch(() => { last = ''; }); return queue; };

let timer = 0;
/** Gives the phone the latest list, shortly after things settle. */
export function syncAppReminders(state) {
  clearTimeout(timer);
  if (!appRemindersOn() || !plugin()) return;
  timer = window.setTimeout(() => inOrder(async () => {
    const p = plugin();
    const list = planAppReminders(state);
    const key = JSON.stringify(list);
    if (key === last || !appRemindersOn() || (await appPermission()) !== 'granted') return;
    await clearPending(p);
    if (list.length) {
      await p.schedule({
        notifications: list.map(({ title, body, url, at }, i) => ({ id: FIRST_ID + i, title, body, extra: { url }, schedule: { at } })),
      });
    }
    last = key;
  }), 1500);
}

/** Asks iOS (first time only) and switches this app's reminders on. Returns the permission. */
export async function startAppReminders(state) {
  const permission = await appPermission({ ask: true });
  if (permission === 'granted') {
    try { localStorage.setItem(ON_KEY, '1'); } catch { /* fine */ }
    last = '';
    syncAppReminders(state);
  }
  return permission;
}

/** Off, or signed out: nothing about this account's bills may still pop up. */
export function stopAppReminders() {
  if (!inApp()) return Promise.resolve();
  clearTimeout(timer);
  try { localStorage.removeItem(ON_KEY); } catch { /* fine */ }
  return inOrder(async () => { last = ''; if (plugin()) await clearPending(plugin()); });
}

/** Shows one in a few seconds. Returns 'ok' or 'failed'. */
export async function testAppReminder() {
  try {
    await plugin().schedule({
      notifications: [{ id: TEST_ID, title: 'Reminders are on', body: 'Bills and paydays will show up like this.', extra: { url: '/#/settings' }, schedule: { at: new Date(Date.now() + 5000) } }],
    });
    return 'ok';
  } catch { return 'failed'; }
}

/** Tapping a reminder opens its page. Called once at startup. */
export function openTappedReminders() {
  plugin()?.addListener?.('localNotificationActionPerformed', (e) => {
    const url = e?.notification?.extra?.url;
    if (typeof url === 'string' && url.startsWith('/')) window.location.hash = url.split('#')[1] || '';
  });
}
