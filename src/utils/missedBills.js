/**
 * Missed recurring payments → a debt to pay back.
 *
 * A recurring bill whose due date passed without being marked paid is behind by every period
 * since then: a monthly $100 bill last paid 190 days ago is about six payments, $600, behind.
 * Nothing changes on its own. The Recurring page (and "Needs a look" on Today) shows each one
 * and the person picks: add what's owed as a debt to pay back, say they did pay them (logged
 * for each due date), or say they weren't owed (cancelled, waived).
 *
 * Added as a debt, the bill's next date moves on to its next real due date, so it isn't
 * overdue any more, and what's behind lives in one place: the catch-up debt's balance. Paying
 * it back from the Debt page or from the bill's row on Recurring records the same debt payment,
 * so Safe to spend, the plan and both pages read one number and nothing is counted twice.
 *
 *   recurring item: catchUpDebtId   the debt that holds what this bill is behind
 *   debt:           fromRecurringId the bill it came from; missedDates the due dates it covers
 */
import { addDays, nextOccurrence, toISODate, monthlyEquivalent } from './formatters.js';
import { billDebtIds, billShares } from './billDebts.js';
import { sameName } from './recurringLink.js';

/** Days after a due date before a bill counts as missed (it may be paid and not ticked yet). */
export const MISSED_GRACE_DAYS = 3;

const num = (v) => parseFloat(v) || 0;
const toCents = (n) => Math.round((Number(n) || 0) * 100) / 100;
const iso = (d) => (typeof d === 'string' ? d.slice(0, 10) : toISODate(d));

/**
 * Due dates of `item` from its nextDate up to (not including) `today`, oldest first, and the
 * first due date from today on. At most 400 periods (eight years of weekly).
 */
export function missedDates(item, today = new Date()) {
  const todayIso = iso(today);
  const dates = [];
  let d = item?.nextDate;
  if (!d) return { dates, next: null };
  for (let i = 0; i < 400 && d < todayIso; i++) {
    dates.push(d);
    d = nextOccurrence({ ...item, nextDate: d });
  }
  return { dates, next: d };
}

/** The catch-up debt holding what this bill is behind, or null. */
export function catchUpDebt(state, item) {
  if (!item?.catchUpDebtId) return null;
  return (state?.debts || []).find((d) => d.id === item.catchUpDebtId) ?? null;
}

/**
 * Bills behind on payments: active bills and subscriptions (not income) with a due date more
 * than `grace` days past. Each: { id, item, name, amount, frequency, dates, count, owed, since,
 * next, debt (catch-up debt it would add to), paysDebt (the bill is itself a debt payment) }.
 * A bill that pays a debt is listed too, but what's behind is already in that debt's balance,
 * so it is never added as a new debt.
 */
export function findMissedBills(state, { today = new Date(), grace = MISSED_GRACE_DAYS } = {}) {
  const todayIso = iso(today);
  const cutoff = addDays(todayIso, -grace);
  const out = [];
  for (const item of state?.recurringItems || []) {
    if (!item || !item.isActive || item.type === 'income' || !item.nextDate) continue;
    if (item.nextDate > cutoff) continue;
    const { dates, next } = missedDates(item, todayIso);
    if (!dates.length) continue;
    const amount = num(item.amount);
    const paysDebt = billDebtIds(item).some((id) => (state?.debts || []).some((d) => d.id === id));
    out.push({
      id: item.id,
      item,
      name: item.name,
      amount,
      frequency: item.frequency,
      dates,
      count: dates.length,
      owed: toCents(amount * dates.length),
      since: dates[0],
      next,
      debt: catchUpDebt(state, item),
      paysDebt,
    });
  }
  return out.sort((a, b) => b.owed - a.owed);
}

/** The transaction for paying a recurring item on `date` (Mark paid, or "I paid these"). */
export function recurringPaymentTxn(item, date, id, debtId = billDebtIds(item)[0]) {
  return {
    id,
    type: item.type === 'income' ? 'income' : 'expense',
    name: item.name,
    amount: item.amount,
    date,
    // A bill that pays a debt is a debt payment, so it comes off that debt (utils/debtLink.js).
    category: debtId && item.type !== 'income' ? 'Debt Payment' : item.category,
    notes: '',
    recurringId: item.id, // so totals can tell it's this bill and not count it twice
    recurringDue: date, // the due date it paid: deleting it makes that date due again
    ...(item.type === 'income' && item.incomeSource ? { incomeSource: item.incomeSource } : {}),
    ...(item.type !== 'income' && item.payWith === 'cash' ? { paymentMethod: 'cash' } : {}),
    ...(debtId ? { debtId } : {}),
  };
}

/**
 * The transactions for paying a recurring item on `date`: one, or for a bill that pays several
 * debts (one Klarna payment for three plans) one per debt, each its part of the bill, so each
 * debt's payment and balance stay right. `newId` makes each id.
 */
export function recurringPaymentTxns(item, date, newId, debts) {
  const shares = billShares(item, debts);
  if (shares.length < 2) return [recurringPaymentTxn(item, date, newId(), shares[0]?.debtId)];
  return shares.map((p) => ({
    ...recurringPaymentTxn(item, date, newId(), p.debtId),
    amount: p.amount,
    notes: `Part of ${item.name} (${toCents(num(item.amount))})`,
  }));
}

/**
 * The catch-up debt for a missed bill: a new one, or the bill's existing one with what's owed
 * added. Interest-free; the monthly payment is one more bill a month (the bill's monthly
 * amount), never more than what's owed, and it's due on the bill's own day. Returns
 * { debt, isNew }.
 */
export function catchUpDebtFor(missed, existing, newId) {
  if (existing) {
    const balance = toCents(num(existing.balance) + missed.owed);
    const paidOff = num(existing.balance) <= 0;
    return {
      isNew: false,
      debt: {
        ...existing,
        balance,
        // Progress counts from what was owed; a paid-off one starts again.
        originalBalance: paidOff ? missed.owed : toCents(num(existing.originalBalance ?? existing.balance) + missed.owed),
        minPayment: num(existing.minPayment) > 0 ? existing.minPayment : toCents(Math.min(balance, monthlyEquivalent(missed.amount, missed.frequency))),
        // Paid off before: those months are settled, so only the new ones count.
        missedDates: paidOff ? [...missed.dates] : [...(existing.missedDates || []), ...missed.dates],
      },
    };
  }
  const day = parseInt(missed.since.slice(8, 10), 10);
  return {
    isNew: true,
    debt: {
      id: newId,
      name: `${missed.name} (missed payments)`,
      balance: missed.owed,
      originalBalance: missed.owed,
      apr: 0,
      minPayment: toCents(Math.min(missed.owed, monthlyEquivalent(missed.amount, missed.frequency))),
      dueDay: day,
      kind: 'loan',
      fromRecurringId: missed.id,
      missedDates: [...missed.dates],
    },
  };
}

/**
 * Settles a bill's missed payments. `as`:
 *   'debt'  what's owed goes on its catch-up debt (new or existing); not for bills that pay a debt
 *   'paid'  you did pay them: each due date is logged, the same as tapping Mark paid for each
 *   'skip'  not owed (cancelled, waived): nothing is logged
 * Every way the bill moves on to its next due date from today. Returns the new state pieces
 * { recurringItems, debts, transactions, debtChanged } or null when there's nothing to settle.
 * `applyPayment` links a logged payment to its debt (utils/debtLink.js).
 */
export function settleMissedBill(state, id, as, { today = new Date(), newId, applyPayment } = {}) {
  const item = (state?.recurringItems || []).find((r) => r.id === id);
  if (!item || item.type === 'income') return null;
  const { dates, next } = missedDates(item, today);
  if (!dates.length) return null;
  const paysDebt = billDebtIds(item).some((id) => (state.debts || []).some((d) => d.id === id));
  let debts = state.debts || [];
  let transactions = state.transactions || [];
  let nextItem = { ...item, nextDate: next };
  let debtChanged = false;

  if (as === 'debt') {
    if (paysDebt) return null;
    const amount = num(item.amount);
    const missed = { id: item.id, name: item.name, amount, frequency: item.frequency, dates, since: dates[0], owed: toCents(amount * dates.length) };
    if (missed.owed <= 0) return null;
    const existing = catchUpDebt(state, item);
    const { debt, isNew } = catchUpDebtFor(missed, existing, newId());
    debts = isNew ? [...debts, debt] : debts.map((d) => (d.id === debt.id ? debt : d));
    nextItem = { ...nextItem, catchUpDebtId: debt.id };
    debtChanged = true;
  } else if (as === 'paid') {
    const logged = [];
    for (const date of dates) {
      for (const t of recurringPaymentTxns(item, date, newId, debts)) {
        const res = applyPayment(debts, t);
        debts = res.debts;
        logged.unshift(res.txn);
      }
    }
    transactions = [...logged, ...transactions];
  } else if (as !== 'skip') {
    return null;
  }
  const recurringItems = state.recurringItems.map((r) => (r.id === id ? nextItem : r));
  return { recurringItems, debts, transactions, debtChanged };
}

/** What a bill is behind on its catch-up debt: { debt, owed } when there's anything left. */
export function behindOn(state, item) {
  const debt = catchUpDebt(state, item);
  if (!debt || num(debt.balance) <= 0) return null;
  return { debt, owed: toCents(num(debt.balance)) };
}

/**
 * The missed payments still owed on a bill's catch-up debt, so Recurring, the assistant and
 * connected apps name the same months. Read from the debt's balance (the one number for what's
 * behind): a payment naming a month (`missedDue`) settles that month, any other payment settles
 * the oldest first. { debt, owed, each, count, dates, partial } or null when nothing is owed.
 */
export function unpaidMissed(state, item) {
  const behind = behindOn(state, item);
  if (!behind) return null;
  const { debt, owed } = behind;
  const all = [...new Set(debt.missedDates || [])].sort();
  const each = toCents(all.length && num(debt.originalBalance) > 0 ? num(debt.originalBalance) / all.length : num(item.amount));
  const named = new Set((state.transactions || []).filter((t) => t.debtId === debt.id && t.missedDue).map((t) => t.missedDue));
  const open = all.filter((d) => !named.has(d));
  const count = each > 0 ? Math.min(open.length, Math.ceil(owed / each - 0.001)) : open.length;
  const dates = open.slice(open.length - count);
  return { debt, owed, each, count, dates, partial: count > 0 && owed < toCents(each * count) - 0.005 };
}

const monthName = (ym, withYear) => new Date(`${ym}-15T12:00:00Z`).toLocaleDateString('en-US', { month: 'short', timeZone: 'UTC', ...(withYear ? { year: 'numeric' } : {}) });
const monthAfter = (ym) => {
  const [y, mo] = ym.split('-').map(Number);
  return mo === 12 ? `${y + 1}-01` : `${y}-${String(mo + 1).padStart(2, '0')}`;
};

/** "Mar – Apr, Jun – Dec" for a list of due dates; years are shown when they differ. */
export function monthsLabel(dates) {
  const months = [...new Set((dates || []).map((d) => d.slice(0, 7)))].sort();
  if (!months.length) return '';
  const withYear = months[0].slice(0, 4) !== months[months.length - 1].slice(0, 4);
  const runs = [];
  for (const ym of months) {
    const run = runs[runs.length - 1];
    if (run && monthAfter(run[1]) === ym) run[1] = ym;
    else runs.push([ym, ym]);
  }
  return runs.map(([a, b]) => (a === b ? monthName(a, withYear) : `${monthName(a, withYear)} – ${monthName(b, withYear)}`)).join(', ');
}

/**
 * Months in the past year that could have been missed before the app was counting: not already
 * owed, and with no payment logged for them. Monthly bills with a catch-up debt only.
 * [{ date (the due date), label }], oldest first.
 */
export function earlierMissedChoices(state, item, { today = new Date() } = {}) {
  const debt = catchUpDebt(state, item);
  if (!debt || item.frequency !== 'monthly' || !item.nextDate) return [];
  const todayIso = iso(today);
  const taken = new Set((debt.missedDates || []).map((d) => d.slice(0, 7)));
  for (const t of state.transactions || []) {
    if (t.missedBill === item.id) taken.add(String(t.missedDue).slice(0, 7));
    else if (t.recurringId === item.id || (t.recurringId !== '' && sameName(t, item))) taken.add(String(t.recurringDue || t.date || '').slice(0, 7));
  }
  const day = parseInt(item.nextDate.slice(8, 10), 10);
  const out = [];
  let [y, mo] = todayIso.split('-').map(Number);
  for (let i = 0; i < 12; i++) {
    mo -= 1;
    if (mo === 0) { mo = 12; y -= 1; }
    const ym = `${y}-${String(mo).padStart(2, '0')}`;
    const last = new Date(Date.UTC(y, mo, 0)).getUTCDate();
    const date = `${ym}-${String(Math.min(day, last)).padStart(2, '0')}`;
    if (!taken.has(ym)) out.unshift({ date, label: monthName(ym, true) });
  }
  return out;
}

/** You missed an earlier month too: one more payment on the catch-up debt. { debts } or null. */
export function addMissedMonth(state, id, date, { today = new Date() } = {}) {
  const item = (state?.recurringItems || []).find((r) => r.id === id);
  if (!item || !earlierMissedChoices(state, item, { today }).some((c) => c.date === date)) return null;
  const debt = catchUpDebt(state, item);
  const n = new Set(debt.missedDates || []).size;
  const each = toCents(n && num(debt.originalBalance) > 0 ? num(debt.originalBalance) / n : num(item.amount));
  if (!(each > 0)) return null;
  const { debt: next } = catchUpDebtFor({ dates: [date], owed: each, amount: num(item.amount), frequency: item.frequency }, debt);
  next.missedDates = [...next.missedDates].sort();
  return { debts: state.debts.map((d) => (d.id === debt.id ? next : d)) };
}

/**
 * The months ('YYYY-MM') a bill is known to be paid for, oldest first: logged for that month, or
 * a missed one since paid back. A month in neither this nor `unpaidMissed` is unknown.
 */
export function paidMonths(state, item) {
  const debt = catchUpDebt(state, item);
  const open = new Set((unpaidMissed(state, item)?.dates || []).map((d) => d.slice(0, 7)));
  const months = new Set();
  for (const t of state.transactions || []) {
    if (t.recurringId === item.id && t.recurringDue) months.add(t.recurringDue.slice(0, 7));
    if (t.missedDue && (t.missedBill === item.id || (debt && t.debtId === debt.id))) months.add(t.missedDue.slice(0, 7));
  }
  for (const d of debt?.missedDates || []) months.add(d.slice(0, 7));
  return [...months].filter((m) => !open.has(m)).sort();
}
