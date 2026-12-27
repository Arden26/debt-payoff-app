/**
 * Spending day by day against the day's limit (the Safe to spend card on Today).
 *
 * Today's limit is what Safe to spend said before today's spending: Safe to spend itself shrinks
 * as you log, so comparing against it directly would count that money twice. The app never knew
 * what the limit was on past days, so each day's is saved from now on (settings.dayLimits) and
 * earlier days are shown without a verdict rather than judged by today's number.
 */
import { safeToSpend, moneyOnHand } from './freedom.js';
import { dayToDay } from './dayToDay.js';
import { pocketPart } from './pockets.js';
import { toISODate, addDays } from './formatters.js';

export const CHART_DAYS = 14;
const KEEP_DAYS = 60;
const cents = (n) => Math.round((Number(n) || 0) * 100) / 100;

/** (transaction) => how much of it counts against the daily limit. */
export function dailyPart(state) {
  const fromPocket = pocketPart(state);
  const counts = dayToDay(state);
  return (t) => {
    // Bills, debt payments, savings and planned purchases are already kept out of the limit.
    if (!counts(t)) return 0;
    return cents(Math.max(0, (Number(t.amount) || 0) - fromPocket(t)));
  };
}

/**
 * Today against its limit, the same everywhere (Today, Plan, check-in, the assistant):
 *  - safe: Safe to spend as it stood before today's spending, so its lines add up to the limit
 *  - limit: its per-day number, null when it can't say
 *  - spent, left: today's spending and what's left of the limit (negative when over)
 * `extra` asks the same question with that much more money in hand.
 */
export function todaySpend(state, { today, extra = 0 } = {}) {
  const day = today ?? toISODate(new Date());
  const part = dailyPart(state);
  const bought = (state.transactions || []).filter((t) => t.date === day && part(t) > 0);
  const before = bought.length ? { ...state, transactions: state.transactions.filter((t) => !bought.includes(t)) } : state;
  let cash = moneyOnHand(before, { today: day });
  if (cash) {
    // A bank balance has already dropped by what the bank has seen today. Card purchases haven't touched it.
    const cards = new Set((state.bankLinks || []).flatMap((l) => l?.accounts || []).filter((a) => a?.type === 'credit').map((a) => a.id));
    const seen = cash.source === 'bank' ? bought.filter((t) => t.source === 'bank' && !cards.has(t.accountId)).reduce((s, t) => s + (Number(t.amount) || 0), 0) : 0;
    cash = { ...cash, amount: cents(cash.amount + seen + extra) };
  }
  const safe = safeToSpend(before, { today: day, onHand: cash });
  const limit = safe.status === 'none' ? null : cents(safe.perDay);
  const spent = cents(bought.reduce((s, t) => s + part(t), 0));
  return { safe, limit, spent, left: limit == null ? null : cents(limit - spent) };
}

export const todayLimit = (state, opts) => todaySpend(state, opts).limit;

/**
 * The last CHART_DAYS days, oldest first: { date, spent, limit, over }. `limit` is null (and `over`
 * too) for a day whose limit was never saved. Days before your first transaction are left out.
 */
export function dailyHistory(state, { today, limit } = {}) {
  const day = today ?? toISODate(new Date());
  const part = dailyPart(state);
  const spentOn = {};
  let first = day;
  for (const t of state.transactions || []) {
    if (!t.date || t.date > day) continue;
    if (t.date < first) first = t.date;
    spentOn[t.date] = (spentOn[t.date] || 0) + part(t);
  }
  const saved = state.settings?.dayLimits || {};
  return Array.from({ length: CHART_DAYS }, (_, i) => addDays(day, i - CHART_DAYS + 1))
    .filter((date) => date >= first || saved[date] != null)
    .map((date) => {
      const spent = cents(spentOn[date]);
      const cap = date === day ? limit ?? null : saved[date] ?? null;
      return { date, spent, limit: cap, over: cap == null ? null : spent > cap + 0.005 };
    });
}

/** settings.dayLimits with today's limit in it, or null when there's nothing new to save. */
export function withDayLimit(saved, day, limit) {
  if (limit == null || (saved?.[day] != null && Math.abs(saved[day] - limit) < 0.5)) return null;
  const from = addDays(day, -KEEP_DAYS);
  const kept = Object.entries(saved || {}).filter(([d]) => d > from);
  return { ...Object.fromEntries(kept), [day]: limit };
}
