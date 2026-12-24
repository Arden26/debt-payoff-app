/**
 * "Did you pay this?" A debt's monthly due date passed and nothing is logged for it. The app
 * used to assume the minimum was paid; now it asks, once per due date.
 *
 *   debt.payConfirmed  the latest due date the person said was paid (no payment logged for it)
 *   debt.missedDue     a due date they said they didn't pay; it shows as late until a payment
 *                      logged on or after it covers the minimum (utils/debtSchedule.js)
 *
 * Only debts paid on a monthly due day are asked about: a recurring bill that pays a debt has
 * its own missed-bill flow, Klarna plans follow their charges, and other schedules already show
 * as late.
 */
import { addDays, toISODate } from './formatters.js';
import { billDebtIds } from './billDebts.js';
import { balanceFollowsPayments, isDebtPayment } from './debtLink.js';

/** Days after the due date before asking: the payment may just not be logged or synced yet. */
export const ASK_AFTER_DAYS = 3;
const ASK_WITHIN_DAYS = 31;
/** A payment this many days before the due date is for that due date. */
const EARLY_DAYS = 24;

const num = (v) => parseFloat(v) || 0;
const minOf = (d) => Math.round(Math.min(num(d.minPayment), num(d.balance)) * 100) / 100;

function dueOnOrBefore(day, limit) {
  const [y, m] = limit.split('-').map(Number);
  for (const back of [0, 1]) {
    const last = new Date(y, m - back, 0).getDate();
    const due = toISODate(new Date(y, m - 1 - back, Math.min(day, last)));
    if (due <= limit) return due;
  }
  return null;
}

/** True while a payment the person said they missed hasn't been made up. */
export function isMissed(debt, transactions) {
  if (!debt?.missedDue || num(debt.balance) <= 0) return false;
  let paid = 0;
  for (const t of transactions || []) {
    if (t.debtId === debt.id && t.type === 'expense' && t.date >= debt.missedDue) paid += num(t.amount);
  }
  return paid + 0.005 < minOf(debt);
}

/**
 * Payments to ask about, oldest due date first: [{ debtId, name, amount, due, canLog }].
 * `canLog`: logging the payment should also take it off the balance.
 */
export function paymentsToConfirm(state, today = new Date()) {
  const todayIso = toISODate(today);
  const billed = new Set((state?.recurringItems || []).filter((r) => r.isActive).flatMap(billDebtIds));
  const out = [];
  for (const d of state?.debts || []) {
    const day = parseInt(d.dueDay, 10);
    const amount = minOf(d);
    if (!day || amount <= 0 || billed.has(d.id) || d.klarnaKey || d.fromRecurringId) continue;
    if (d.payFrequency && d.payFrequency !== 'monthly') continue;
    const due = dueOnOrBefore(day, addDays(todayIso, -ASK_AFTER_DAYS));
    if (!due || due < addDays(todayIso, -ASK_WITHIN_DAYS)) continue;
    if (d.createdAt && due < d.createdAt) continue;
    if ((d.payConfirmed || '') >= due || (d.missedDue || '') >= due) continue;
    const from = addDays(due, -EARLY_DAYS);
    let paid = 0;
    let unlinked = false;
    for (const t of state?.transactions || []) {
      if (!t.date || t.date < from || !isDebtPayment(t)) continue;
      if (t.debtId === d.id) paid += num(t.amount);
      // A payment not tied to any debt, for about this much, was probably this one.
      else if (!t.debtId && Math.abs(num(t.amount) - amount) < 0.01) unlinked = true;
    }
    if (unlinked || paid + 0.005 >= amount) continue;
    out.push({ debtId: d.id, name: d.name, amount: Math.round((amount - paid) * 100) / 100, due, canLog: balanceFollowsPayments(d) });
  }
  return out.sort((a, b) => a.due.localeCompare(b.due));
}
