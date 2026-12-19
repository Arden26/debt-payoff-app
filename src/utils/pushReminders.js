/**
 * Which reminders the server pushes to someone's phone right now (Web Push, when the app is
 * closed). Pure: the server (server/push.js) reads the synced data, asks this, sends what it
 * returns and remembers the keys so nothing is sent twice.
 *
 * - Same list as the app's own reminders (getUpcomingReminders): bills, subscriptions, debt
 *   payments, promo rates ending, savings deadlines. Plus paydays (Remind me / Just show it).
 * - Sent once when something enters the "Remind me N days before" window, and once more on the
 *   day it's due.
 * - Only from the chosen hour of the person's own day (default 9 AM) until 9 PM, so nothing
 *   buzzes at night. A run that was missed catches up at the next one.
 * - Three or more at once become one notification, so a busy morning is one buzz.
 */
import { getUpcomingReminders, REMINDER_KIND_LABEL } from './reminders.js';
import { upcomingPaydays } from './comingIn.js';
import { formatCurrency } from './debtCalc.js';

export const DEFAULT_REMINDER_HOUR = 9;
export const LAST_HOUR = 21; // nothing new is sent from 10 PM
export const HOUR_CHOICES = [7, 8, 9, 10, 12, 17, 19];

/** "9 AM", "12 PM", "5 PM". */
export const hourLabel = (h) => `${((h + 11) % 12) + 1} ${h < 12 ? 'AM' : 'PM'}`;

/** The person's date and hour at `now` in time zone `tz` (falls back to UTC on a bad zone). */
export function localNow(now, tz) {
  let parts;
  try {
    parts = new Intl.DateTimeFormat('en-CA', {
      timeZone: tz || 'UTC', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', hourCycle: 'h23',
    }).formatToParts(now);
  } catch {
    return localNow(now, 'UTC');
  }
  const get = (t) => parts.find((p) => p.type === t)?.value;
  const date = `${get('year')}-${get('month')}-${get('day')}`;
  // `today` is noon on that date in this runtime's own clock, which is what the date helpers
  // (toISODate, debtSchedule) read.
  return { date, hour: Number(get('hour')) % 24, today: new Date(`${date}T12:00:00`) };
}

const ROUTE = { bill: '/#/subscriptions', subscription: '/#/subscriptions', debt: '/#/debt', promo: '/#/debt', savings: '/#/savings' };
const money = (n) => (Number(n) > 0 ? formatCurrency(Number(n)) : '');
const when = (days, verb = 'Due') => (days === 0 ? `${verb} today` : days === 1 ? `${verb} tomorrow` : `${verb} in ${days} days`);
const shortWhen = (days) => (days === 0 ? 'today' : days === 1 ? 'tomorrow' : `in ${days} days`);

function reminderMessage(r) {
  const promo = r.kind === 'promo';
  const title = r.kind === 'savings'
    ? `Savings goal deadline: ${r.name}`
    : promo ? r.name : `${REMINDER_KIND_LABEL[r.kind] || 'Payment'} ${r.days === 0 ? 'due today' : 'due soon'}: ${r.name}`;
  const amount = promo ? (money(r.amount) && `${money(r.amount)} left on it`) : money(r.amount);
  const whenText = when(r.days, promo ? 'Ends' : r.kind === 'savings' ? 'Deadline' : 'Due');
  return {
    title,
    body: amount ? `${whenText} · ${amount}` : whenText,
    tag: `${r.id}-${r.dueDate}`, // the app's own reminders use the same tag, so the phone shows one
    url: ROUTE[r.kind] || '/',
    line: `${r.name.split(':')[0]}${money(r.amount) && !promo ? ` ${money(r.amount)}` : ''} ${shortWhen(r.days)}`,
  };
}

function paydayMessage(p) {
  const about = p.amount > 0 ? `${p.varies ? 'about ' : ''}${formatCurrency(p.amount)}` : '';
  return p.mode === 'ask'
    ? { title: `Payday: ${p.name}`, body: `${about ? `${about} is due today. ` : ''}Tap to log what you got.`, tag: `payday-${p.id}`, url: '/#/income', line: `${p.name} payday today` }
    : { title: `Payday today: ${p.name}`, body: about ? `${about[0].toUpperCase()}${about.slice(1)} on the way.` : 'Your pay is due today.', tag: `payday-${p.id}`, url: '/#/income', line: `${p.name} payday today` };
}

/**
 * What to send now: { messages: [{ title, body, tag, url }], keys: [] }.
 * `sent` is a Set of keys already sent for this account. Every returned key should be stored.
 */
export function remindersToPush(state, { now = new Date(), tz = 'UTC', sent = new Set(), force = false } = {}) {
  const settings = state?.settings || {};
  const empty = { messages: [], keys: [] };
  if (!settings.notificationsEnabled) return empty;
  const { date, hour, today } = localNow(now, tz);
  const startHour = Number.isInteger(settings.reminderHour) ? settings.reminderHour : DEFAULT_REMINDER_HOUR;
  if (!force && (hour < startHour || hour > LAST_HOUR)) return empty;

  const windowDays = Math.min(14, Math.max(1, Number(settings.reminderDaysBefore) || 3));
  const found = [];
  const keys = [];
  for (const r of getUpcomingReminders(state, { withinDays: windowDays, today })) {
    if (r.days < 0 || r.days > windowDays) continue;
    const early = `${r.id}@${r.dueDate}`;
    const dayOf = `${early}@today`;
    if (r.days === 0) {
      if (sent.has(dayOf)) continue;
      keys.push(early, dayOf);
    } else {
      if (sent.has(early)) continue;
      keys.push(early);
    }
    found.push(reminderMessage(r));
  }
  for (const p of upcomingPaydays(state, { today, within: 0 })) {
    if (p.date !== date || (p.mode !== 'ask' && p.mode !== 'info')) continue;
    const key = `payday-${p.id}`;
    if (sent.has(key)) continue;
    keys.push(key);
    found.push(paydayMessage(p));
  }

  if (found.length <= 2) return { messages: found.map(({ line: _line, ...m }) => m), keys };
  const shown = found.slice(0, 4).map((m) => m.line);
  const more = found.length - shown.length;
  return {
    messages: [{
      title: `${found.length} things coming up`,
      body: `${shown.join(' · ')}${more > 0 ? ` · and ${more} more` : ''}`,
      tag: `reminders-${date}`,
      url: '/',
    }],
    keys,
  };
}
