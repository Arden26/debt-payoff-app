import { billPays, billShareFor, billDebtIds } from './billDebts.js';
import { addDays, addMonths, toISODate, nextOccurrence } from './formatters.js';
import { parseKlarnaKey, klarnaChargesFor } from './klarna.js';
import { debtPaidStats } from './debtLink.js';
import { isMissed } from './payCheck.js';

/**
 * When each debt is paid and how much each time. One place for it, read by billsBetween
 * (Safe to spend, the forecast, the payment plan on Today) and by reminders.
 *
 * Where the schedule comes from, first match wins:
 *  - recurring  a recurring payment linked to the debt (its own frequency, date and amount);
 *  - klarna     a tracked pay-in-4 plan: every two weeks from the first charge, one per charge left;
 *  - set        a frequency you picked on the debt (weekly, every 2 weeks, every 3 months, yearly)
 *               with its next payment date and amount each time;
 *  - dueDay     the classic monthly due day (bank-scanned debts get it from the bank).
 *
 * `minPayment` stays the monthly amount everywhere (the payoff math reads it); a debt paid
 * weekly or yearly also stores `payAmount` (each time) and `nextDue`.
 */

export const PAY_FREQUENCIES = ['weekly', 'biweekly', 'monthly', 'quarterly', 'yearly'];
const PER_YEAR = { weekly: 52, biweekly: 26, monthly: 12, quarterly: 4, yearly: 1 };
export const FREQ_TEXT = { weekly: 'weekly', biweekly: 'every 2 weeks', monthly: 'monthly', quarterly: 'every 3 months', yearly: 'yearly' };

const num = (v) => parseFloat(v) || 0;
const round2 = (n) => Math.round(n * 100) / 100;
const isoOk = (d) => /^\d{4}-\d{2}-\d{2}$/.test(String(d || ''));
const iso = (d) => (typeof d === 'string' ? d : toISODate(d));
const freqOf = (f) => (PER_YEAR[f] ? f : 'monthly');

/** The monthly amount of a payment made `freq` (weekly $50 → about $217 a month). */
export const perMonthFrom = (amount, freq) => round2((num(amount) * PER_YEAR[freqOf(freq)]) / 12);
/** One payment's amount from a monthly amount. */
export const perPaymentFrom = (monthly, freq) => round2((num(monthly) * 12) / PER_YEAR[freqOf(freq)]);
/** The next date after `date` for a payment made `freq`. */
export const stepDate = (date, freq) => nextOccurrence({ nextDate: date, frequency: freqOf(freq) });

/** The monthly due date in the month `m` months from `from`, clamped to the month's last day. */
function dueDayIn(day, from, m) {
  const f = new Date(`${from}T00:00:00`);
  const y = f.getFullYear();
  const mi = f.getMonth() + m;
  const last = new Date(y, mi + 1, 0).getDate();
  return toISODate(new Date(y, mi, Math.min(day, last)));
}

/** Linked payments to a debt from `since` on. */
function paidSince(debt, transactions, since) {
  let total = 0;
  for (const t of transactions || []) {
    if (t.debtId === debt.id && t.type === 'expense' && t.date && t.date >= since) total += t.amount || 0;
  }
  return total;
}

/**
 * How a debt is paid: { frequency, amount (each time), next (ISO), source, recurringId?, left? }.
 * `next` is the next unpaid payment on or after today (or the overdue one, with `late`).
 * null for a paid-off debt or one with no date to go on.
 */
export function debtSchedule(debt, state, today = new Date()) {
  const todayIso = iso(today);
  const balance = num(debt?.balance);
  if (!debt || balance <= 0) return null;

  const rec = (state?.recurringItems || []).find((r) => r.isActive && billPays(r, debt.id) && isoOk(r.nextDate));
  if (rec) {
    let next = rec.nextDate;
    const late = next < todayIso;
    if (late) next = todayIso;
    // A bill that pays several debts (one Klarna payment for three plans): this debt's part of it.
    return { frequency: freqOf(rec.frequency), amount: billShareFor(rec, state?.debts, debt.id), next, late, dueDate: rec.nextDate, source: 'recurring', recurringId: rec.id };
  }

  // A schedule you set on the debt yourself wins over the one worked out from Klarna charges.
  if (debt.klarnaKey && debt.klarnaCadence === 'biweekly' && !debt.scheduleSet) {
    const k = parseKlarnaKey(debt.klarnaKey);
    if (k) {
      const paid = klarnaChargesFor(debt, state?.transactions).length;
      const left = Math.max(0, 4 - paid);
      if (left === 0) return null;
      let next = addDays(k.start, 14 * paid);
      // Charges can show up a few days late from the bank; only past that is it really late.
      const late = next < addDays(todayIso, -3);
      const dueDate = next;
      if (next < todayIso) next = todayIso;
      return { frequency: 'biweekly', amount: round2(Math.min(k.amount, balance)), next, late, dueDate, source: 'klarna', left };
    }
  }

  const freq = debt.payFrequency;
  if (freq && freq !== 'monthly' && PER_YEAR[freq] && isoOk(debt.nextDue)) {
    const each = num(debt.payAmount) > 0 ? num(debt.payAmount) : perPaymentFrom(debt.minPayment, freq);
    const amount = round2(Math.min(each, balance));
    let next = debt.nextDue;
    // Roll past dates on: a payment is "made" when linked payments since the one before cover it.
    for (let i = 0; i < 600 && next < todayIso; i++) {
      const after = stepDate(next, freq);
      if (after > todayIso) break;
      next = after;
    }
    let late = false;
    if (next < todayIso) {
      const prev = addDays(next, -Math.round(365 / PER_YEAR[freq]) + 1);
      if (paidSince(debt, state?.transactions, prev) + 0.005 >= amount) next = stepDate(next, freq);
      else late = true;
    } else {
      // Paid early for this one already?
      const prev = addDays(next, -Math.round(365 / PER_YEAR[freq]) + 1);
      if (prev <= todayIso && paidSince(debt, state?.transactions, prev) + 0.005 >= amount) next = stepDate(next, freq);
    }
    const dueDate = next;
    if (late) next = todayIso;
    return { frequency: freq, amount, next, late, dueDate, source: 'set' };
  }

  const day = parseInt(debt.dueDay, 10);
  if (!day) return null;
  const amount = round2(Math.min(num(debt.minPayment), balance));
  if (amount <= 0) return null;
  // A payment they said they missed comes first, until it's made up.
  if (isMissed(debt, state?.transactions)) {
    return { frequency: 'monthly', amount, next: todayIso, late: true, dueDate: debt.missedDue, source: 'dueDay' };
  }
  let next = dueDayIn(day, todayIso, 0);
  if (next < todayIso) next = dueDayIn(day, todayIso, 1);
  else if (debtPaidStats(debt, state?.transactions, new Date(`${todayIso}T00:00:00`)).minMet) next = dueDayIn(day, todayIso, 1);
  return { frequency: 'monthly', amount, next, late: false, dueDate: next, source: 'dueDay' };
}

/**
 * Each payment due on a debt from `from` to `to` (inclusive): [{ date, amount, frequency, late? }].
 * Debts paid by a recurring payment return [] here: that recurring item is the bill.
 */
export function debtDueDates(debt, state, from, to) {
  const s = debtSchedule(debt, state, from);
  if (!s || s.source === 'recurring' || s.amount <= 0) return [];
  const out = [];
  if (s.source === 'dueDay') {
    // The same three months billsBetween always looked at, skipping this month once it's paid.
    const day = parseInt(debt.dueDay, 10);
    if (s.late && s.next <= to) out.push({ date: s.next, amount: s.amount, frequency: 'monthly', late: true, dueDate: s.dueDate });
    for (let m = 0; m < 3; m++) {
      const d = dueDayIn(day, from, m);
      if (d < from || d > to || d < s.next) continue;
      out.push({ date: d, amount: s.amount, frequency: 'monthly' });
    }
    return out;
  }
  let d = s.next;
  let left = s.left ?? Infinity;
  let owed = num(debt.balance);
  for (let i = 0; i < 120 && d <= to && left > 0 && owed > 0.005; i++) {
    const amount = round2(Math.min(s.amount, owed));
    out.push({ date: d, amount, frequency: s.frequency, ...(i === 0 && s.late ? { late: true, dueDate: s.dueDate } : {}) });
    owed -= amount;
    left -= 1;
    d = i === 0 && s.late ? stepDate(s.dueDate, s.frequency) : stepDate(d, s.frequency);
    // A late payment's next one may also be past; it's still counted once, on its own date or today.
    while (d < from) d = stepDate(d, s.frequency);
  }
  return out;
}

/** Monthly amount of everything that goes out on a schedule: recurring bills plus debt payments. */
export function usualMonthlyOut(state, today = new Date()) {
  let total = 0;
  for (const r of state?.recurringItems || []) {
    if (!r.isActive || r.type === 'income') continue;
    total += perMonthFrom(r.amount, r.frequency);
  }
  const billed = new Set((state?.recurringItems || []).filter((r) => r.isActive).flatMap(billDebtIds));
  for (const d of state?.debts || []) {
    if (num(d.balance) <= 0 || billed.has(d.id)) continue;
    const s = debtSchedule(d, state, today);
    total += s && s.source !== 'dueDay' ? perMonthFrom(s.amount, s.frequency) : Math.min(num(d.minPayment), num(d.balance));
  }
  return round2(total);
}

export { addMonths };
