import { afterEach, describe, expect, it, vi } from 'vitest';
import { planAppReminders } from '../appReminders.js';
import { appHaptic, inApp } from '../iosApp.js';

const state = (over = {}) => ({
  transactions: [], savingsGoals: [], debts: [],
  recurringItems: [{ id: 'phone', name: 'Phone', amount: 55, frequency: 'monthly', nextDate: '2026-12-20', category: 'Utilities', type: 'bill', isActive: true }],
  settings: { notificationsEnabled: false, reminderDaysBefore: 3, reminderHour: 9, ...over },
});
const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
const plan = (now, over) => planAppReminders(state(over), { now, tz }).filter((n) => /Phone/.test(n.title));

describe('planAppReminders', () => {
  it('plans one when it is coming up and one on the day, at the chosen hour, even with the synced switch off', () => {
    const list = plan(new Date(2026, 11, 10, 12));
    expect(list.slice(0, 2).map((n) => [n.at.getDate(), n.at.getHours(), n.title, n.url])).toEqual([
      [17, 9, expect.stringContaining('due soon: Phone'), '/#/subscriptions'],
      [20, 9, expect.stringContaining('due today: Phone'), '/#/subscriptions'],
    ]);
  });
  it('never repeats one already shown, and never plans the past', () => {
    expect(plan(new Date(2026, 11, 18, 8)).filter((n) => n.at.getMonth() === 11).map((n) => n.at.getDate())).toEqual([20]);
    const now = new Date(2026, 11, 20, 9, 30);
    expect(planAppReminders(state(), { now, tz }).every((n) => n.at > now)).toBe(true);
  });
});

describe('the native check', () => {
  afterEach(() => vi.unstubAllGlobals());
  it('is off in a browser and on with the app’s bridge', () => {
    expect(inApp()).toBe(false);
    const selectionChanged = vi.fn(async () => {});
    vi.stubGlobal('window', { Capacitor: { isNativePlatform: () => true, Plugins: { Haptics: { selectionChanged } } } });
    expect(inApp()).toBe(true);
    appHaptic('select');
    expect(selectionChanged).toHaveBeenCalledOnce();
  });
});
