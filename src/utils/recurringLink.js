/**
 * Recurring items ↔ debts ↔ transactions. One place that decides which recurring bill a payment
 * was, and which debt a recurring bill pays, so Recurring, Debt, Activity and Today agree.
 *
 * A recurring item carries:
 *   debtId        the debt it pays (absent: not decided yet, '' = you said it pays no debt).
 *                 Its payments then come off that debt, and Today shows the bill once, not the
 *                 bill plus the debt's minimum (utils/debtSchedule.js).
 * A transaction carries:
 *   recurringId   the recurring item it paid (absent: not checked yet, '' = you said it isn't one)
 *   recurringDue  the due date it covered, so deleting it puts that date back
 *
 * A payment that shows up for a bill (typed, from the bank, or the Pay button on a debt the bill
 * pays) marks that due date paid, exactly like ticking it on Recurring. Ticking it and then
 * seeing the same payment from the bank counts once.
 */
import { normalizeMerchant } from './insights.js';
import { addDays, nextOccurrence } from './formatters.js';
import { matchDebt, DEBT_CATEGORY } from './debtLink.js';

const num = (v) => parseFloat(v) || 0;
const GAP_DAYS = { weekly: 7, biweekly: 14, monthly: 30, quarterly: 91, yearly: 365 };
/** How early a payment can come and still count for the next due date. */
export const earlyDays = (item) => Math.min(7, Math.floor((GAP_DAYS[item?.frequency] || 30) / 2));
/** A bank copy of a payment you already ticked: within this many days of it. */
const SAME_PAYMENT_DAYS = 5;

const words = (s) => normalizeMerchant(s).split(' ').filter((w) => w.length > 1);

/** True when transaction `t` is the same kind of money as recurring item `r` (in vs out). */
const sameDirection = (t, r) => (r.type === 'income' ? t.type === 'income' : t.type === 'expense');

/** Amount close enough to the bill: within 15% (or $2), and a debt payment at least 85%. */
function amountFits(t, r) {
  const bill = num(r.amount);
  const paid = num(t.amount);
  if (!(bill > 0) || !(paid > 0)) return false;
  if (r.debtId && t.debtId === r.debtId) return paid + 0.005 >= bill * 0.85;
  return Math.abs(paid - bill) <= Math.max(2, bill * 0.15);
}

/** True when the transaction's name is the recurring item's name (Netflix ↔ "NETFLIX.COM 8443"). */
export function sameName(t, r) {
  const a = normalizeMerchant(t?.name);
  const b = normalizeMerchant(r?.name);
  if (!a || !b) return false;
  if (a === b) return true;
  const need = words(r.name);
  if (!need.length) return false;
  const have = new Set(words(t.name));
  return need.every((w) => have.has(w));
}

/**
 * The recurring item transaction `t` most likely paid, or null. Uses its recurringId when set;
 * otherwise an active item going the same way whose name matches (or, for a bill that pays a
 * debt, a payment to that debt), with an amount close to the bill. Only one clear match counts.
 */
export function matchRecurring(t, items) {
  if (!t || !Array.isArray(items) || !items.length) return null;
  if (t.recurringId) return items.find((r) => r.id === t.recurringId) ?? null;
  if (t.recurringId === '') return null;
  const hits = items.filter((r) => r && r.isActive !== false && sameDirection(t, r)
    && ((r.debtId && t.debtId === r.debtId) || sameName(t, r))
    && amountFits(t, r));
  if (hits.length === 1) return hits[0];
  // Two bills with the same name (rent split in two): the one whose amount is closest.
  if (hits.length > 1) {
    const by = hits.map((r) => ({ r, off: Math.abs(num(r.amount) - num(t.amount)) })).sort((a, b) => a.off - b.off);
    return by[0].off + 0.005 < by[1].off ? by[0].r : null;
  }
  return null;
}

/**
 * Recurring bills with "Debt Payment" as their category and no debt picked yet get the debt their
 * name matches (same rule as payments, utils/debtLink.js). Otherwise Today would count the bill and
 * the debt's minimum as two payments. Returns the same state when nothing changes.
 */
export function linkRecurringToDebts(state) {
  const items = state?.recurringItems || [];
  const debts = state?.debts || [];
  if (!items.length || !debts.length) return state;
  let changed = false;
  const recurringItems = items.map((r) => {
    if (!r || r.type === 'income' || r.debtId !== undefined || r.category !== DEBT_CATEGORY) return r;
    const debt = matchDebt({ type: 'expense', category: DEBT_CATEGORY, name: r.name }, debts);
    if (!debt) return r;
    changed = true;
    return { ...r, debtId: debt.id };
  });
  return changed ? { ...state, recurringItems } : state;
}

/**
 * Payments for recurring bills (and pay for recurring income) that arrived without the tick: each
 * one is linked to its item and marks its next due date paid. Oldest first, one due date per
 * payment, only payments from a little before the item's next date on (older history is left
 * alone). A bank copy of a payment you already ticked is linked but doesn't move the date again.
 * Returns the same state when nothing changes.
 */
export function linkRecurringPayments(state) {
  const items = (state?.recurringItems || []).filter((r) => r && r.isActive !== false && r.nextDate);
  if (!items.length || !(state?.transactions || []).length) return state;
  // From a little before each item's next date, and around the last payment you ticked (its bank copy).
  let oldest = items.reduce((m, r) => (addDays(r.nextDate, -earlyDays(r)) < m ? addDays(r.nextDate, -earlyDays(r)) : m), '9999-12-31');
  const ids = new Set(items.map((r) => r.id));
  const lastTicked = new Map();
  for (const t of state.transactions) {
    if (t?.recurringDue && ids.has(t.recurringId) && t.date && !(lastTicked.get(t.recurringId) >= t.date)) lastTicked.set(t.recurringId, t.date);
  }
  for (const d of lastTicked.values()) if (addDays(d, -SAME_PAYMENT_DAYS) < oldest) oldest = addDays(d, -SAME_PAYMENT_DAYS);
  const fresh = state.transactions
    .filter((t) => t && t.recurringId === undefined && t.date && t.date >= oldest && t.amount > 0)
    .sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
  if (!fresh.length) return state;

  const next = new Map(items.map((r) => [r.id, r.nextDate]));
  const linked = new Map(); // txn id -> { recurringId, recurringDue? }
  for (const t of fresh) {
    const r = matchRecurring(t, items);
    if (!r) continue;
    // Ticked as paid already, and this is the bank's copy of it.
    const twin = state.transactions.some((o) => o.id !== t.id && o.recurringId === r.id && o.recurringDue
      && Math.abs(daysApart(o.date, t.date)) <= SAME_PAYMENT_DAYS && Math.abs(num(o.amount) - num(t.amount)) <= Math.max(2, num(r.amount) * 0.15));
    if (twin) { linked.set(t.id, { recurringId: r.id }); continue; }
    const due = next.get(r.id);
    if (t.date < addDays(due, -earlyDays(r))) continue;
    linked.set(t.id, { recurringId: r.id, recurringDue: due });
    next.set(r.id, nextOccurrence({ ...r, nextDate: due }));
  }
  if (!linked.size) return state;
  return {
    ...state,
    recurringItems: state.recurringItems.map((r) => (next.has(r.id) && next.get(r.id) !== r.nextDate ? { ...r, nextDate: next.get(r.id) } : r)),
    transactions: state.transactions.map((t) => (linked.has(t.id) ? { ...t, ...linked.get(t.id) } : t)),
  };
}

function daysApart(a, b) {
  return Math.round((new Date(`${a}T00:00:00Z`) - new Date(`${b}T00:00:00Z`)) / 86400000);
}

/**
 * A payment that marked a due date paid is gone (deleted, or unlinked from the bill): if the bill
 * hasn't moved on since, its date goes back to that due date. Returns recurringItems.
 */
export function undoRecurringPayment(recurringItems, t) {
  if (!t?.recurringId || !t.recurringDue) return recurringItems;
  return recurringItems.map((r) => {
    if (r.id !== t.recurringId) return r;
    return nextOccurrence({ ...r, nextDate: t.recurringDue }) === r.nextDate ? { ...r, nextDate: t.recurringDue } : r;
  });
}

/** The recurring items that pay `debtId`. */
export function billsPaying(state, debtId) {
  if (!debtId) return [];
  return (state?.recurringItems || []).filter((r) => r.type !== 'income' && r.debtId === debtId);
}

/**
 * Point recurring item `recurringId` at debt `debtId` ('' or null: it pays no debt). Picking a
 * debt makes the bill a Debt Payment. When `onlyOne`, other bills that paid this debt stop
 * (picking "paid by" on a debt). Returns recurringItems.
 */
export function setBillDebt(recurringItems, { recurringId, debtId, onlyFor }) {
  return recurringItems.map((r) => {
    if (r.id === recurringId && r.type !== 'income') {
      return debtId ? { ...r, debtId, category: DEBT_CATEGORY } : { ...r, debtId: '' };
    }
    if (onlyFor && r.debtId === onlyFor && r.id !== recurringId) return { ...r, debtId: '' };
    return r;
  });
}

/**
 * You picked the recurring item a payment was ('' = none). Linked to an item, it marks that item's
 * next due date paid when the payment is from then (or a little before); older payments are just
 * linked. Returns { recurringItems, txn }.
 */
export function linkToBill(recurringItems, txn, recurringId) {
  const { recurringDue, ...base } = txn; // eslint-disable-line no-unused-vars
  const item = recurringId ? recurringItems.find((r) => r.id === recurringId) : null;
  if (!item) return { recurringItems, txn: { ...base, recurringId: '' } };
  if (!item.nextDate || !base.date || base.date < addDays(item.nextDate, -earlyDays(item))) {
    return { recurringItems, txn: { ...base, recurringId: item.id } };
  }
  return {
    recurringItems: recurringItems.map((r) => (r.id === item.id ? { ...r, nextDate: nextOccurrence(r) } : r)),
    txn: { ...base, recurringId: item.id, recurringDue: item.nextDate },
  };
}

/**
 * Autofill while adding a transaction: the recurring bills (or recurring pay) and debts that the
 * name being typed points to, or, with no name yet, the bills whose amount it is. Up to `limit`,
 * best first. Each: { key, kind: 'bill'|'income'|'debt', name, detail, fill } where `fill` is what
 * to put in the form: { name, amount, category, recurringId?, debtId? }. A debt paid by a bill
 * is offered as that bill, so there's one link.
 */
export function autofillMatches(state, { type = 'expense', name = '', amount = 0 } = {}, { limit = 3 } = {}) {
  const q = String(name || '').trim().toLowerCase();
  const value = num(amount);
  if (q.length < 2 && !(value > 0)) return [];
  const income = type === 'income';
  const score = (label) => {
    const n = String(label || '').trim().toLowerCase();
    if (!n || !q) return 0;
    if (n === q) return 4;
    if (n.startsWith(q)) return 3;
    if (n.split(/\s+/).some((w) => w.startsWith(q))) return 2;
    if (q.length >= 4 && sameName({ name: q }, { name: n })) return 1;
    return 0;
  };
  const out = [];
  const items = (state?.recurringItems || []).filter((r) => r && r.isActive !== false && (income ? r.type === 'income' : r.type !== 'income'));
  for (const r of items) {
    const byName = q.length >= 2 ? score(r.name) : 0;
    const byAmount = q.length < 2 && value > 0 && Math.abs(num(r.amount) - value) < 0.005 ? 1 : 0;
    if (!byName && !byAmount) continue;
    const debt = r.debtId ? (state?.debts || []).find((d) => d.id === r.debtId) : null;
    out.push({
      key: `r:${r.id}`, kind: income ? 'income' : 'bill', score: byName || byAmount, name: r.name,
      detail: `${debt ? `Pays ${debt.name}` : income ? 'Recurring pay' : 'Recurring'} · $${num(r.amount).toLocaleString('en-US')}`,
      fill: {
        name: r.name, amount: num(r.amount),
        category: debt ? DEBT_CATEGORY : r.category,
        recurringId: r.id,
        ...(debt ? { debtId: debt.id } : {}),
      },
    });
  }
  if (!income && q.length >= 2) {
    const billed = new Set(items.map((r) => r.debtId).filter(Boolean));
    for (const d of state?.debts || []) {
      if (!(num(d.balance) > 0) || billed.has(d.id)) continue;
      const s = score(d.name);
      if (!s) continue;
      const each = num(d.payFrequency && d.payFrequency !== 'monthly' ? d.payAmount : d.minPayment);
      const pay = Math.round(Math.min(each, num(d.balance)) * 100) / 100;
      out.push({
        key: `d:${d.id}`, kind: 'debt', score: s, name: d.name,
        detail: `Debt payment${pay > 0 ? ` · $${pay.toLocaleString('en-US')}` : ''}`,
        fill: { name: `Debt Payment: ${d.name}`, amount: pay > 0 ? pay : 0, category: DEBT_CATEGORY, debtId: d.id },
      });
    }
  }
  return out
    .sort((a, b) => b.score - a.score)
    .slice(0, limit)
    .map((m) => ({ key: m.key, kind: m.kind, name: m.name, detail: m.detail, fill: m.fill }));
}
