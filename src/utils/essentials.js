/** Essentials: the floor Safe to spend never goes under, and the Flexible plan's day-to-day money. */
import { addDays, toISODate } from './formatters.js';
import { isDebtPayment } from './debtLink.js';
import { sameName } from './recurringLink.js';

const DAY = 86400000;
const num = (v) => parseFloat(v) || 0;
const iso = (d) => (typeof d === 'string' ? d : toISODate(d));
const daysBetween = (a, b) => Math.round((new Date(`${b}T00:00:00`) - new Date(`${a}T00:00:00`)) / DAY);
export const usdText = (n) => `$${(Math.round(n * 100) / 100).toLocaleString('en-US', { minimumFractionDigits: 0, maximumFractionDigits: n < 100 && n % 1 ? 2 : 0 })}`;

/** Spending you can't skip for a week: food, getting around, health. */
export const ESSENTIAL_CATEGORIES = ['Food', 'Transport', 'Healthcare'];
export const ESSENTIALS_DEFAULT = 15;
export const ESSENTIALS_MIN = 10;
const ESSENTIALS_DAYS = 56;
// A lean week: most of what you usually spend on essentials, not all of it.
const LEAN = 0.8;

/**
 * How much a day to keep for groceries, gas and the pharmacy, whatever the bills say.
 *  - typed: settings.essentialsPerDay (Safe to spend → How this is worked out).
 *  - history: 80% of what you've spent a day on Food, Transport and Healthcare over the last
 *    8 weeks (bills paid by a recurring item and debt payments left out), at least $10.
 *  - default: $15 a day until there are two weeks of spending to go on.
 */
export function essentialsFloor(state, { today = new Date() } = {}) {
  const todayIso = iso(today);
  const typed = num(state?.settings?.essentialsPerDay);
  const from = addDays(todayIso, -(ESSENTIALS_DAYS - 1));
  let first = null;
  let total = 0;
  const byCat = {};
  // A bill logged by hand has no recurringId, but it's still that bill and not everyday spending.
  const bills = [...(state?.recurringItems || []).filter((r) => r?.isActive && r.type !== 'income'), ...(state?.debts || [])];
  for (const t of state?.transactions || []) {
    if (t.type !== 'expense' || !t.date || t.date > todayIso) continue;
    if (!first || t.date < first) first = t.date;
    if (t.date < from || t.recurringId || isDebtPayment(t) || !ESSENTIAL_CATEGORIES.includes(t.category)) continue;
    if (bills.some((r) => sameName(t, r))) continue;
    total += t.amount || 0;
    byCat[t.category] = (byCat[t.category] || 0) + (t.amount || 0);
  }
  const days = first ? Math.min(ESSENTIALS_DAYS, daysBetween(first, todayIso) + 1) : 0;
  const usual = days >= 14 ? total / days : 0;
  if (typed > 0) {
    return { perDay: typed, source: 'typed', usual, days, why: `The ${usdText(typed)} a day you set for essentials.` };
  }
  if (usual > 0) {
    const perDay = Math.max(ESSENTIALS_MIN, Math.round(usual * LEAN));
    return {
      perDay, source: 'history', usual, days, byCat,
      why: `A lean version (about 80%) of the ${usdText(usual)} a day you’ve spent on food, gas and health over the last ${Math.round(days / 7)} weeks.`,
    };
  }
  return { perDay: ESSENTIALS_DEFAULT, source: 'default', usual: 0, days, why: `A starting amount until there are a couple of weeks of food, gas and health spending to size it from.` };
}
