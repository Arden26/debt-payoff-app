/**
 * Debt payments ↔ debts. One place that decides which transaction paid which debt, and how a
 * payment changes that debt's balance, so the Debt page, Activity, Budget, the income plan and
 * Today all read the same numbers.
 *
 * A payment transaction carries:
 *   debtId      the debt it paid (absent: not linked)
 *   debtApplied how much of it was taken off that debt's balance, so editing or deleting the
 *               payment puts exactly that much back. 0 when the balance comes from somewhere else
 *               (a connected bank account, a pay-in-4 Klarna plan) or for payments linked after
 *               the fact, whose effect is already in the balance the person typed.
 */
import { normalizeMerchant, debtBudget } from './insights.js';
import { addDays, toISODate } from './formatters.js';
import { isMissed } from './payCheck.js';

export const DEBT_CATEGORY = 'Debt Payment';
const WEEKS_PER_MONTH = 52 / 12;
const toCents = (n) => Math.round((Number(n) || 0) * 100) / 100;
const num = (v) => parseFloat(v) || 0;

/** An expense that went to a debt. */
export function isDebtPayment(t) {
  return Boolean(t) && t.type === 'expense' && (t.category === DEBT_CATEGORY || Boolean(t.debtId));
}

/** True when payments logged in the app should move this debt's balance. */
export function balanceFollowsPayments(debt) {
  return Boolean(debt) && !debt.bankAccountId && debt.klarnaCadence !== 'biweekly';
}

const words = (s) => normalizeMerchant(s).split(' ').filter((w) => w.length > 1);

/**
 * The debt a transaction most likely paid, or null. Uses its debtId when it has one, otherwise
 * the debt whose name appears in the transaction's name ("Debt Payment: Chase Visa",
 * "CHASE CREDIT CRD AUTOPAY"). Only a single clear match counts.
 */
export function matchDebt(t, debts) {
  if (!t || !Array.isArray(debts) || !debts.length) return null;
  if (t.debtId) return debts.find((d) => d.id === t.debtId) ?? null;
  if (!isDebtPayment(t)) return null;
  // Klarna plans all share the name "Klarna", so they're matched by their charges instead
  // (utils/klarna.js linkKlarnaPayments), never by name.
  debts = debts.filter((d) => !d.klarnaKey);
  if (!debts.length) return null;
  const name = String(t.name || '').replace(/^debt payment:\s*/i, '');
  const exact = debts.filter((d) => d.name && d.name.trim().toLowerCase() === name.trim().toLowerCase());
  if (exact.length === 1) return exact[0];
  const have = new Set(words(name));
  if (!have.size) return null;
  const scored = debts
    .map((d) => {
      const need = words(d.name);
      const hits = need.filter((w) => have.has(w)).length;
      return { d, hits, all: need.length > 0 && hits === need.length };
    })
    .filter((s) => s.hits > 0);
  const full = scored.filter((s) => s.all);
  if (full.length === 1) return full[0].d;
  if (full.length > 1) {
    const best = Math.max(...full.map((s) => s.hits));
    const top = full.filter((s) => s.hits === best);
    return top.length === 1 ? top[0].d : null;
  }
  return null;
}

/** Takes `amount` off a debt (negative puts it back). Returns { debts, applied }. */
function moveBalance(debts, debtId, amount) {
  let applied = 0;
  const next = debts.map((d) => {
    if (d.id !== debtId) return d;
    const balance = num(d.balance);
    if (amount >= 0) {
      applied = toCents(Math.min(amount, balance));
      return { ...d, balance: toCents(balance - applied) };
    }
    applied = toCents(amount);
    return { ...d, balance: toCents(balance - amount) };
  });
  return { debts: next, applied };
}

/** Undo what a payment did to its debt's balance. */
export function reversePayment(debts, t) {
  if (!t?.debtId || !(t.debtApplied > 0)) return debts;
  return moveBalance(debts, t.debtId, -t.debtApplied).debts;
}

/**
 * Links a new or edited transaction to its debt and takes it off that debt's balance.
 * `apply: false` links without touching the balance (imports and history).
 * Returns { debts, txn }.
 */
export function applyPayment(debts, txn, { apply = true } = {}) {
  const { debtApplied, ...base } = txn; // eslint-disable-line no-unused-vars
  if (base.type !== 'expense' || base.category !== DEBT_CATEGORY) {
    const { debtId, ...rest } = base; // eslint-disable-line no-unused-vars
    return { debts, txn: rest };
  }
  // An explicit "not linked" choice from the form is kept.
  const debt = base.debtId === '' ? null : matchDebt(base, debts);
  if (!debt) {
    const { debtId, ...rest } = base; // eslint-disable-line no-unused-vars
    return { debts, txn: base.debtId === '' ? { ...rest, debtId: '' } : rest };
  }
  if (!apply || !balanceFollowsPayments(debt)) {
    return { debts, txn: { ...base, debtId: debt.id, debtApplied: 0 } };
  }
  const moved = moveBalance(debts, debt.id, num(base.amount));
  return { debts: moved.debts, txn: { ...base, debtId: debt.id, debtApplied: moved.applied } };
}

/**
 * Existing data: links past payments to their debts without changing any balance (the balances
 * already reflect them), and records each debt's starting balance so progress can be shown.
 * Safe to run on every load; returns the same state when nothing changes.
 */
export function linkExistingPayments(state) {
  const debts = Array.isArray(state.debts) ? state.debts : [];
  let changed = false;
  const transactions = (state.transactions || []).map((t) => {
    if (!isDebtPayment(t) || t.debtId !== undefined) return t;
    const debt = matchDebt(t, debts);
    if (!debt) return t;
    changed = true;
    // Payments made with the Pay button already came off the balance.
    const viaPayButton = /^debt payment:/i.test(t.name || '') && balanceFollowsPayments(debt);
    return { ...t, debtId: debt.id, debtApplied: viaPayButton ? toCents(t.amount) : 0 };
  });

  const paid = paidByDebt(transactions);
  const nextDebts = debts.map((d) => {
    if (d.originalBalance != null && d.originalBalance !== '') return d;
    changed = true;
    return { ...d, originalBalance: toCents(num(d.balance) + (paid.get(d.id) || 0)) };
  });
  return changed ? { ...state, transactions, debts: nextDebts } : state;
}

/** Drops the link from payments to a debt that no longer exists (the payments stay). */
export function unlinkDebt(transactions, debtId) {
  return transactions.map((t) => {
    if (t.debtId !== debtId) return t;
    const { debtId: _d, debtApplied: _a, ...rest } = t; // eslint-disable-line no-unused-vars
    return rest;
  });
}

/** Total paid to each debt, optionally only from `since` (ISO date) on. */
export function paidByDebt(transactions, since) {
  const out = new Map();
  for (const t of transactions || []) {
    if (!t.debtId || t.type !== 'expense' || (since && (!t.date || t.date < since))) continue;
    out.set(t.debtId, (out.get(t.debtId) || 0) + (t.amount || 0));
  }
  return out;
}

/** Paid this month and in total for one debt. */
export function debtPaidStats(debt, transactions, today = new Date()) {
  const monthStart = `${toISODate(today).slice(0, 7)}-01`;
  let month = 0;
  let total = 0;
  let last = null;
  for (const t of transactions || []) {
    if (t.debtId !== debt.id || t.type !== 'expense') continue;
    total += t.amount || 0;
    if (t.date >= monthStart && !t.pastRecord) month += t.amount || 0;
    if (!last || t.date > last) last = t.date;
  }
  // Never more than was owed this month (a pay-in-4 plan with one payment to go).
  const min = Math.min(num(debt.minPayment), num(debt.balance) + month);
  return { month: toCents(month), total: toCents(total), last, minMet: min > 0 && month + 0.005 >= min };
}

/**
 * Monthly debt payments, one set of numbers for every screen:
 *  minimums   what's due (active debts)
 *  planned    minimums + the extra payment from Debt payoff
 *  actual     monthly average of logged debt payments over the last `weeks` weeks
 *  unlogged   minimums of active debts with no payment logged in those weeks (a card whose
 *             payments the bank sync leaves out, a loan you never log): they're still paid,
 *             unless the person said they missed one (utils/payCheck.js)
 *  monthly    what to show as "you pay": actual + unlogged when payments are logged, otherwise
 *             planned. One logged payment to one debt never makes the others count as $0.
 */
export function debtPaymentSummary(state, { weeks = 13, today = new Date() } = {}) {
  const debts = state?.debts || [];
  const active = debts.filter((d) => num(d.balance) > 0);
  const minOf = (d) => Math.min(num(d.minPayment), num(d.balance));
  const minimums = active.reduce((s, d) => s + minOf(d), 0);
  const planned = debtBudget(state?.settings, debts);
  let total = 0;
  let unlinked = 0;
  let count = 0;
  const paidIds = new Set();
  if (weeks > 0) {
    const end = toISODate(today);
    const start = addDays(end, -(weeks * 7 - 1));
    for (const t of state?.transactions || []) {
      if (!isDebtPayment(t) || t.pastRecord || !t.date || t.date < start || t.date > end) continue;
      total += t.amount || 0;
      count += 1;
      if (t.debtId) paidIds.add(t.debtId);
      else unlinked += t.amount || 0;
    }
  }
  // Payments not linked to a debt probably paid one of those, so they count toward its minimum.
  const perMonth = (n) => (weeks > 0 ? (n / weeks) * WEEKS_PER_MONTH : 0);
  // A payment they said they missed isn't assumed paid.
  const unpaidMins = active.filter((d) => !paidIds.has(d.id) && !isMissed(d, state?.transactions)).reduce((s, d) => s + minOf(d), 0);
  const unlogged = Math.max(0, unpaidMins - perMonth(unlinked));
  const actual = perMonth(total);
  const logged = count > 0;
  return { minimums, planned, actual, unlogged, logged, monthly: logged ? actual + unlogged : planned };
}

/** The budget limit for each category, with Debt Payment following the debts when it isn't set. */
export function effectiveBudgetLimit(category, state) {
  const limit = num(category?.limit);
  if (limit > 0 || category?.name !== DEBT_CATEGORY) return { limit, auto: false };
  const planned = debtBudget(state?.settings, state?.debts);
  return { limit: planned, auto: planned > 0 };
}
