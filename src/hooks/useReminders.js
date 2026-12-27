import { useEffect } from 'react';
import { getUpcomingReminders, REMINDER_KIND_LABEL } from '../utils/reminders.js';
import { formatCurrency } from '../utils/debtCalc.js';
import { checkInStatus } from '../utils/freedom.js';
import { todayISO } from '../utils/formatters.js';
import { pushActiveHere, syncPush } from '../lib/push.js';
import { inApp } from '../lib/iosApp.js';
import { syncAppReminders } from '../lib/appReminders.js';

const NOTIFIED_KEY = 'financeos_notified_reminders';
const PRUNE_AFTER_MS = 60 * 24 * 60 * 60 * 1000; // 60 days

/**
 * Fires local/OS notifications for reminders due within the user's
 * configured window (only on devices without server reminders: see src/lib/push.js, which
 * this also keeps in step). Runs once data has loaded and again whenever the
 * tab/app regains focus — covers "left it open overnight" and "reopened
 * the installed PWA" without needing a backend push service. Dedupes via
 * localStorage so the same due-date instance never notifies twice.
 */
export function useReminders(state, ready) {
  useEffect(() => {
    if (!ready) return;
    if (inApp()) { // the iPhone app hands the phone its reminders ahead of time instead
      syncAppReminders(state);
      const again = () => { if (document.visibilityState === 'visible') syncAppReminders(state); };
      document.addEventListener('visibilitychange', again);
      return () => document.removeEventListener('visibilitychange', again);
    }
    if (!state.settings.notificationsEnabled) return;
    if (!('Notification' in window) || Notification.permission !== 'granted') return;

    checkAndNotify(state);
    // Reminders from the server reach this device even when the app is closed (src/lib/push.js).
    syncPush().catch(() => {});

    const onVisible = () => {
      if (document.visibilityState === 'visible') checkAndNotify(state);
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => document.removeEventListener('visibilitychange', onVisible);
    // Re-run whenever the underlying data changes (new debt due day set,
    // reminder window changed, etc.) as well as on focus.
  }, [ready, state]);
}

function readNotified() {
  try {
    return JSON.parse(localStorage.getItem(NOTIFIED_KEY) || '{}');
  } catch {
    return {};
  }
}

function writeNotified(map) {
  const cutoff = Date.now() - PRUNE_AFTER_MS;
  Object.keys(map).forEach((k) => { if (map[k] < cutoff) delete map[k]; });
  try { localStorage.setItem(NOTIFIED_KEY, JSON.stringify(map)); } catch {}
}

function checkAndNotify(state) {
  const windowDays = Number(state.settings.reminderDaysBefore) || 3;
  const reminders = getUpcomingReminders(state, { withinDays: windowDays });
  const due = reminders.filter((r) => r.days <= windowDays && r.days >= 0);

  const notified = readNotified();
  let changed = false;

  // This device gets bill reminders from the server (Web Push), so it doesn't show its own too.
  if (!pushActiveHere()) due.forEach((r) => {
    const key = `${r.id}-${r.dueDate}`;
    if (notified[key]) return;
    fireNotification(r);
    notified[key] = Date.now();
    changed = true;
  });

  // The weekly check-in: a gentle nudge once it's been a week, then at most every three days.
  if ((state.transactions?.length || state.debts?.length) && checkInStatus(state).due) {
    const key = `checkin-${todayISO()}`;
    if (!notified[key] && !Object.keys(notified).some((k) => k.startsWith('checkin-') && Date.now() - notified[k] < 3 * 86400000)) {
      fireNotification({ id: 'checkin', kind: 'checkin', name: 'Weekly check-in', dueDate: todayISO(), days: 0 });
      notified[key] = Date.now();
      changed = true;
    }
  }

  if (changed) writeNotified(notified);
}

async function fireNotification(reminder) {
  if (reminder.kind === 'checkin') {
    return showNotification('Your weekly check-in', {
      body: 'Five minutes: check categories, confirm payments, see your progress.',
      icon: '/icon-192.png', badge: '/icon-192.png', tag: `checkin-${reminder.dueDate}`,
    });
  }
  const promo = reminder.kind === 'promo';
  const title = reminder.kind === 'savings'
    ? `Savings goal deadline: ${reminder.name}`
    : promo
      ? reminder.name
      : `${REMINDER_KIND_LABEL[reminder.kind] || 'Payment'} due soon: ${reminder.name}`;

  const verb = promo ? 'Ends' : 'Due';
  const whenText = reminder.days === 0 ? `${verb} today` : reminder.days === 1 ? `${verb} tomorrow` : `${verb} in ${reminder.days} days`;
  const amountText = reminder.amount ? (promo ? `${formatCurrency(reminder.amount)} left on it` : formatCurrency(reminder.amount)) : '';
  const body = amountText ? `${whenText} · ${amountText}` : whenText;

  const options = {
    body,
    icon: '/icon-192.png',
    badge: '/icon-192.png',
    tag: `${reminder.id}-${reminder.dueDate}`, // dedupes at the OS level too
  };
  return showNotification(title, options);
}

async function showNotification(title, options) {

  // Prefer the service worker (works for the installed PWA, backgrounded
  // tab support, consistent icon handling). `ready` never resolves when no
  // worker is registered, so race it against a timeout and fall back.
  if ('serviceWorker' in navigator) {
    try {
      const reg = await Promise.race([
        navigator.serviceWorker.ready,
        new Promise((resolve) => setTimeout(() => resolve(null), 1500)),
      ]);
      if (reg) {
        await reg.showNotification(title, options);
        return;
      }
    } catch {
      // fall through to plain Notification
    }
  }

  if (!('Notification' in window)) return;
  try { new Notification(title, options); } catch {}
}
