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
import { billDebtIds, billPays, billShares, debtLinkFields, monthlyMin } from './billDebts.js';

const PER_YEAR = { weekly: 52, biweekly: 26, monthly: 12, quarterly: 4, yearly: 1 };

const num = (v) => parseFloat(v) || 0;
const GAP_DAYS = { weekly: 7, biweekly: 14, monthly: 30, quarterly: 91, yearly: 365 };
/** How early a payment can come and still count for the next due date. */
export const earlyDays = (item) => Math.min(7, Math.floor((GAP_DAYS[item?.frequency] || 30) / 2));
/** A bank copy of a payment you already ticked: within this many days of it. */
const SAME_PAYMENT_DAYS = 5;

// "Schools" on a bank statement is the "School" bill.
const singular = (w) => (w.length > 3 && w.endsWith('s') && !w.endsWith('ss') ? w.slice(0, -1) : w);
const words = (s) => normalizeMerchant(s).split(' ').filter((w) => w.length > 1).map(singular);

/** True when transaction `t` is the same kind of money as recurring item `r` (in vs out). */
const sameDirection = (t, r) => (r.type === 'income' ? t.type === 'income' : t.type === 'expense');

/** Amount close enough to the bill: within 15% (or $2), and a debt payment at least 85%. */
function amountFits(t, r) {
  const bill = num(r.amount);
  const paid = num(t.amount);
  if (!(bill > 0) || !(paid > 0)) return false;
  // A payment to one of the bill's debts counts when it covers the whole bill.
  if (billPays(r, t.debtId)) return paid + 0.005 >= bill * 0.85;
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
    && (billPays(r, t.debtId) || sameName(t, r))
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
 * A bill set to pay its own missed payments would take this month's payment off what's behind,
 * and this month would never be counted. The link is removed (balance and history stay). Picking
 * it again yourself sets `paysOwnMissed`, which keeps it.
 */
export function unlinkOwnCatchUp(state) {
  let changed = false;
  const recurringItems = (state?.recurringItems || []).map((r) => {
    if (!r?.catchUpDebtId || r.paysOwnMissed || !billPays(r, r.catchUpDebtId)) return r;
    changed = true;
    const left = billDebtIds(r).filter((id) => id !== r.catchUpDebtId);
    const next = { ...r, ...debtLinkFields(left) };
    if (!left.length) {
      delete next.syncAmount;
      // Linking made it a "Debt Payment": back to what its payments were filed as, if any say.
      if (r.category === DEBT_CATEGORY) {
        const past = (state.transactions || []).find((t) => t.recurringId === r.id && t.category && t.category !== DEBT_CATEGORY);
        if (past) next.category = past.category;
      }
    }
    return next;
  });
  return changed ? { ...state, recurringItems } : state;
}

/**
 * Recurring bills with "Debt Payment" as their category and no debt picked yet get the debt their
 * name matches (same rule as payments, utils/debtLink.js). Otherwise Today would count the bill and
 * the debt's minimum as two payments. Returns the same state when nothing changes.
 */
export function linkRecurringToDebts(start) {
  const state = unlinkOwnCatchUp(start);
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

  // Paying back what was missed is never this month's payment, and nor is the bank's copy of it.
  const catchUp = new Set(items.filter((r) => !r.paysOwnMissed && r.catchUpDebtId).map((r) => r.catchUpDebtId));
  const paidBack = state.transactions.filter((o) => catchUp.has(o.debtId));
  const next = new Map(items.map((r) => [r.id, r.nextDate]));
  const linked = new Map(); // txn id -> fields to set
  const newAmounts = new Map(); // bill id -> { amount, from, at }: its price changed
  // A bill paying several debts (Klarna x3) is often charged in parts, one per debt: parts add up
  // toward its due date, which is paid once they cover the bill.
  const parts = new Map();
  for (const r of items) {
    if (billDebtIds(r).length < 2) continue;
    const from = addDays(r.nextDate, -earlyDays(r));
    parts.set(r.id, state.transactions.filter((o) => o.recurringId === r.id && o.recurringPart && !o.recurringDue && o.date >= from).reduce((sum, o) => sum + num(o.amount), 0));
  }
  for (const t of fresh) {
    if (t.recurringCheck) continue; // waiting on you (Recurring → Check these payments)
    if (catchUp.has(t.debtId)) continue;
    if (t.source === 'bank' && paidBack.some((o) => Math.abs(daysApart(o.date, t.date)) <= SAME_PAYMENT_DAYS && Math.abs(num(o.amount) - num(t.amount)) < 0.5
      && items.some((r) => r.catchUpDebtId === o.debtId && sameName(t, r)))) { linked.set(t.id, { recurringId: '' }); continue; }
    const r = matchRecurring(t, items);
    if (r) {
      // Ticked as paid already, and this is the bank's copy of it.
      const twin = state.transactions.some((o) => o.id !== t.id && o.recurringId === r.id && o.recurringDue
        && Math.abs(daysApart(o.date, t.date)) <= SAME_PAYMENT_DAYS && Math.abs(num(o.amount) - num(t.amount)) <= Math.max(2, num(r.amount) * 0.15));
      if (twin) { linked.set(t.id, { recurringId: r.id }); continue; }
      const due = next.get(r.id);
      if (t.date < addDays(due, -earlyDays(r))) continue;
      // From the bank and not the bill's amount: counted as paid. Past payments explain it (a bill
      // that varies, a new price), or you're asked to check it.
      const off = t.source === 'bank' && Math.abs(num(t.amount) - num(r.amount)) >= 1;
      const why = off ? explainAmount(t, r, state) : null;
      if (why?.kind === 'price') newAmounts.set(r.id, { amount: num(t.amount), from: num(r.amount), at: t.date });
      linked.set(t.id, { recurringId: r.id, recurringDue: due, ...(off && !why ? { recurringCheck: r.id } : {}) });
      next.set(r.id, nextOccurrence({ ...r, nextDate: due }));
      continue;
    }
    // Its name is a bill's, but the amount isn't.
    const named = items.filter((x) => sameDirection(t, x) && sameName(t, x));
    if (named.length !== 1) continue;
    const bill = named[0];
    const due = next.get(bill.id);
    if (t.date < addDays(due, -earlyDays(bill))) continue;
    // Past payments explain the amount: it's this bill (a bill that varies, or a new price).
    const why = t.source === 'bank' ? explainAmount(t, bill, state) : null;
    if (why && !parts.has(bill.id)) {
      if (why.kind === 'price') newAmounts.set(bill.id, { amount: num(t.amount), from: num(bill.amount), at: t.date });
      linked.set(t.id, { recurringId: bill.id, recurringDue: due });
      next.set(bill.id, nextOccurrence({ ...bill, nextDate: due }));
      continue;
    }
    if (parts.has(bill.id) && fitsShares(t, bill, state.debts)) {
      const sum = parts.get(bill.id) + num(t.amount);
      if (sum + 0.005 >= num(bill.amount) * 0.85) {
        linked.set(t.id, { recurringId: bill.id, recurringDue: due, recurringPart: true });
        next.set(bill.id, nextOccurrence({ ...bill, nextDate: due }));
        parts.set(bill.id, 0);
      } else {
        linked.set(t.id, { recurringId: bill.id, recurringPart: true });
        parts.set(bill.id, sum);
      }
      continue;
    }
    // A bank charge for the bill at a different amount: not counted until you say.
    if (t.source === 'bank') linked.set(t.id, { recurringCheck: bill.id });
  }
  if (!linked.size) return state;
  return {
    ...state,
    recurringItems: state.recurringItems.map((r) => {
      let out = r;
      if (next.has(r.id) && next.get(r.id) !== r.nextDate) out = { ...out, nextDate: next.get(r.id) };
      // A new price: the bill takes it, and remembers the old one so the row can say so.
      const p = newAmounts.get(r.id);
      if (p) out = { ...out, amount: p.amount, priceChange: { from: p.from, to: p.amount, at: p.at } };
      return out;
    }),
    transactions: state.transactions.map((t) => (linked.has(t.id) ? { ...t, ...linked.get(t.id) } : t)),
  };
}

/**
 * True when `t` is some of bill `r`'s debts' parts (one Klarna plan's charge, or two of them
 * charged together), and no more than the bill.
 */
function fitsShares(t, r, debts) {
  const paid = num(t.amount);
  const shares = billShares(r, debts).map((p) => p.amount);
  if (paid > num(r.amount) * 1.02) return false;
  const close = (sum) => Math.abs(paid - sum) <= Math.max(2, sum * 0.05);
  // Every combination of parts (a bill pays a handful of debts at most).
  const n = Math.min(shares.length, 10);
  for (let mask = 1; mask < (1 << n); mask++) {
    let sum = 0;
    for (let i = 0; i < n; i++) if (mask & (1 << i)) sum += shares[i];
    if (close(sum)) return true;
  }
  return false;
}

/**
 * Why a bank payment for bill `r` isn't the bill's amount, worked out from your past payments
 * before asking you. null when they don't say, otherwise:
 *   { kind: 'varies' }  the bill's amount moves around (utilities): this one is within what it's been
 *   { kind: 'price' }   the payment before this one was the same new amount: the price changed
 * A bill whose amount follows its debts is never re-priced from the bank.
 */
export function explainAmount(t, r, state) {
  const paid = num(t.amount);
  const past = (state?.transactions || [])
    .filter((o) => o && o.id !== t.id && o.type === t.type && o.date && o.date < t.date && !o.recurringCheck
      && o.recurringId !== '' && (o.recurringId === r.id || sameName(o, r)) && num(o.amount) > 0)
    .sort((a, b) => (a.date < b.date ? 1 : -1))
    .slice(0, 6)
    .map((o) => num(o.amount));
  if (!past.length) return null;
  const lo = Math.min(...past);
  const hi = Math.max(...past);
  // Varies: past payments differ by more than a dollar, and this one is within that range (10% give).
  if (past.length >= 2 && hi - lo >= 1 && paid >= lo * 0.9 && paid <= hi * 1.1) return { kind: 'varies' };
  // A new price: the last payment was this same amount, and it isn't a bill that follows its debts.
  if (!r.syncAmount && Math.abs(past[0] - paid) < 0.5 && Math.abs(paid - num(r.amount)) >= 0.5) return { kind: 'price' };
  return null;
}

/**
 * Bank payments to check (Recurring, and "Needs a look" on Today): a bill's payment at a different
 * amount than the bill. Each: { txn, item, linked (already counted as paid), diff (paid − bill) }.
 * Newest first.
 */
export function recurringChecks(state) {
  const items = new Map((state?.recurringItems || []).map((r) => [r.id, r]));
  return (state?.transactions || [])
    .filter((t) => t?.recurringCheck && items.has(t.recurringCheck))
    .map((t) => {
      const item = items.get(t.recurringCheck);
      return { txn: t, item, linked: t.recurringId === item.id, diff: Math.round((num(t.amount) - num(item.amount)) * 100) / 100 };
    })
    .sort((a, b) => (a.txn.date < b.txn.date ? 1 : -1));
}

/**
 * Your answer on a payment to check. `as`:
 *   'right'  it is this bill: counted as paid (if it wasn't already), the bill keeps its amount
 *   'fix'    it is this bill and the bill's amount is wrong: the bill becomes this amount too
 *   'not'    it isn't this bill: unlinked (the bill is due again if this had paid it)
 * Returns { recurringItems, transactions } or null.
 */
export function resolveRecurringCheck(state, txnId, as) {
  const t = (state?.transactions || []).find((x) => x.id === txnId);
  const item = t && (state.recurringItems || []).find((r) => r.id === t.recurringCheck);
  if (!t || !item || !['right', 'fix', 'not'].includes(as)) return null;
  const { recurringCheck, ...base } = t; // eslint-disable-line no-unused-vars
  let recurringItems = state.recurringItems;
  let txn = base;
  if (as === 'not') {
    recurringItems = undoRecurringPayment(recurringItems, base);
    const { recurringDue, recurringPart, ...rest } = base; // eslint-disable-line no-unused-vars
    txn = { ...rest, recurringId: '' };
  } else {
    if (base.recurringId !== item.id) {
      const res = linkToBill(recurringItems, base, item.id);
      recurringItems = res.recurringItems;
      txn = res.txn;
    }
    if (as === 'fix') {
      // Your amount now: it stops following the debts' payments.
      recurringItems = recurringItems.map((r) => (r.id === item.id ? { ...r, amount: num(t.amount), syncAmount: false } : r));
    }
  }
  return { recurringItems, transactions: state.transactions.map((x) => (x.id === t.id ? txn : x)) };
}

/**
 * A bill that pays debts follows their payments (`syncAmount`, set when you link them from either
 * side): its amount is what those debts' monthly payments add up to, per payment of the bill, so
 * it changes when a debt's minimum does or a debt is paid off. Returns the same state when nothing
 * changes.
 */
export function syncBillAmounts(state) {
  const debts = state?.debts || [];
  let changed = false;
  const recurringItems = (state?.recurringItems || []).map((r) => {
    if (!r?.syncAmount || r.type === 'income') return r;
    const ids = billDebtIds(r);
    if (!ids.length) return r;
    const monthly = debts.filter((d) => ids.includes(d.id)).reduce((sum, d) => sum + monthlyMin(d), 0);
    const each = Math.round(((monthly * 12) / (PER_YEAR[r.frequency] || 12)) * 100) / 100;
    if (!(each > 0) || Math.abs(each - num(r.amount)) < 0.005) return r;
    changed = true;
    return { ...r, amount: each };
  });
  return changed ? { ...state, recurringItems } : state;
}

/** What the debts a bill pays still owe in total, or null when it pays none. */
export function billDebtTotal(state, r) {
  const ids = billDebtIds(r);
  if (!ids.length) return null;
  const list = (state?.debts || []).filter((d) => ids.includes(d.id));
  return { count: list.length, owed: Math.round(list.reduce((sum, d) => sum + Math.max(0, num(d.balance)), 0) * 100) / 100 };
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
  return (state?.recurringItems || []).filter((r) => billPays(r, debtId));
}

/**
 * "Paid by" picked on a debt: debt `debtId` is added to the debts recurring item `recurringId`
 * pays (a bill can pay several), and the bill becomes a Debt Payment. With `onlyFor`, other bills
 * stop paying that debt, so one bill pays it. Returns recurringItems.
 */
export function setBillDebt(recurringItems, { recurringId, debtId, onlyFor }) {
  return recurringItems.map((r) => {
    if (r.id === recurringId && r.type !== 'income') {
      return debtId ? { ...r, ...debtLinkFields([...billDebtIds(r), debtId]), category: DEBT_CATEGORY, syncAmount: true, ...(debtId === r.catchUpDebtId ? { paysOwnMissed: true } : {}) } : { ...r, ...debtLinkFields([]) };
    }
    if (onlyFor && r.id !== recurringId && billPays(r, onlyFor)) return { ...r, ...debtLinkFields(billDebtIds(r).filter((id) => id !== onlyFor)) };
    return r;
  });
}

/**
 * A payment picked as bill `item`'s, when the bill pays several debts: split into one payment per
 * debt, each its part (scaled to what was paid), so every debt's balance and paid-this-month stay
 * right. Anything else comes back as it was. Returns an array of transactions.
 */
export function splitForBill(item, txn, debts, newId) {
  const shares = billShares(item, debts);
  if (shares.length < 2 || txn.type !== 'expense') return [txn];
  const bill = num(item.amount);
  const paid = num(txn.amount);
  const cents = (n) => Math.round(n * 100) / 100;
  let given = 0;
  return shares.map((p, i) => {
    const amount = i === shares.length - 1 ? cents(paid - given) : cents(bill > 0 ? (paid * p.amount) / bill : paid / shares.length);
    given = cents(given + amount);
    return { ...txn, id: i === 0 ? txn.id : newId(), amount, category: DEBT_CATEGORY, debtId: p.debtId, notes: txn.notes || `Part of ${item.name} (${paid})` };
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
    const paidDebts = billDebtIds(r).map((id) => (state?.debts || []).find((d) => d.id === id)).filter(Boolean);
    const debt = paidDebts[0] ?? null;
    out.push({
      key: `r:${r.id}`, kind: income ? 'income' : 'bill', score: byName || byAmount, name: r.name,
      detail: `${paidDebts.length > 1 ? `Pays ${paidDebts.length} debts` : debt ? `Pays ${debt.name}` : income ? 'Recurring pay' : 'Recurring'} · $${num(r.amount).toLocaleString('en-US')}`,
      fill: {
        name: r.name, amount: num(r.amount),
        category: debt ? DEBT_CATEGORY : r.category,
        recurringId: r.id,
        ...(paidDebts.length === 1 ? { debtId: debt.id } : {}),
      },
    });
  }
  if (!income && q.length >= 2) {
    const billed = new Set(items.flatMap(billDebtIds));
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
