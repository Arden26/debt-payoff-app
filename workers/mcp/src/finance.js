/**
 * The Claude connector's tools: their inputs (zod, strict) and what each one does to the data.
 *
 * Every function works on ONE account's state, which store.js loaded for the verified token. An
 * id that isn't in that state (another account's, a guess, a typo) is simply "Not found". No
 * input names an account: the schemas are strict, so an extra field like user_id is refused.
 *
 * Changes go through the app's reducer (src/context/financeState.js), so a debt payment comes off
 * its debt, a deleted payment goes back on, and so on, exactly as in the app.
 */
import { isSpending } from '../../../src/utils/spending.js';
import { isDebtPayment } from '../../../src/utils/debtLink.js';
import { z } from 'zod';
import { EXPENSE_CATEGORIES, INCOME_CATEGORIES } from '../../../src/utils/categoryConfig.js';
import { DIRECTIONS } from '../../../src/utils/friendDebts.js';
import { addDays, generateId, nextOccurrence, todayISO } from '../../../src/utils/formatters.js';
import { billDebtIds } from '../../../src/utils/billDebts.js';
import { debtSchedule } from '../../../src/utils/debtSchedule.js';
import { unpaidMissed, paidMonths } from '../../../src/utils/missedBills.js';
import { sameName } from '../../../src/utils/recurringLink.js';
import { moneyTotal } from '../../../src/utils/freedom.js';
import { payLinkFor } from '../../../src/utils/payLink.js';
import { apply } from './store.js';

// ── Inputs ────────────────────────────────────────────────────────────────────

const MAX_AMOUNT = 10_000_000;

const isoDate = z.string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'Use an ISO date, YYYY-MM-DD')
  .refine((s) => {
    const d = new Date(`${s}T00:00:00Z`);
    return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s && s >= '1990-01-01' && s <= '2100-12-31';
  }, 'Not a real date');

const amount = z.number()
  .positive('Amount must be more than 0')
  .max(MAX_AMOUNT, 'Amount is too large')
  .refine((n) => Math.abs(Math.round(n * 100) - n * 100) < 1e-6, 'Use at most 2 decimal places');

const text = (max) => z.string().trim().max(max);
const id = z.string().trim().min(1).max(100);
const idempotencyKey = z.string().trim().min(8).max(100).regex(/^[A-Za-z0-9._:-]+$/, 'Letters, numbers and . _ : - only')
  .describe('Optional. Send the same key again to get the first result back instead of adding a duplicate.');

export const PAYMENT_METHODS = ['cash', 'card', 'bank_transfer', 'other'];
const txType = z.enum(['income', 'expense']);

export const schemas = {
  list_transactions: z.object({
    start_date: isoDate.optional().describe('First day to include (YYYY-MM-DD).'),
    end_date: isoDate.optional().describe('Last day to include (YYYY-MM-DD).'),
    type: txType.optional(),
    category: text(60).optional(),
    query: text(100).optional().describe('Words to find in the description or notes.'),
    limit: z.number().int().min(1).max(200).default(50),
    offset: z.number().int().min(0).max(100000).default(0),
    include_deleted: z.boolean().default(false).describe('Also list deleted transactions (they can be restored).'),
  }).strict(),
  get_summary: z.object({
    start_date: isoDate,
    end_date: isoDate,
  }).strict(),
  list_categories: z.object({}).strict(),
  add_transaction: z.object({
    date: isoDate,
    amount,
    type: txType,
    category: text(60).min(1),
    description: text(200).min(1),
    notes: text(500).optional(),
    payment_method: z.enum(PAYMENT_METHODS).default('cash'),
    idempotency_key: idempotencyKey.optional(),
  }).strict(),
  update_transaction: z.object({
    id,
    date: isoDate.optional(),
    amount: amount.optional(),
    type: txType.optional(),
    category: text(60).min(1).optional(),
    description: text(200).min(1).optional(),
    notes: text(500).optional(),
    payment_method: z.enum(PAYMENT_METHODS).optional(),
  }).strict(),
  delete_transaction: z.object({ id }).strict(),
  restore_transaction: z.object({ id }).strict(),
  list_bills: z.object({
    days: z.number().int().min(1).max(366).default(31).describe('How many days ahead to look. Overdue bills are always included.'),
    query: text(100).optional().describe('Words in the bill’s name, e.g. "electric". Finds it however far ahead it is due.'),
    today: isoDate.optional().describe('Today’s date where the user is.'),
  }).strict(),
  mark_bill_paid: z.object({
    bill_id: id.describe('From list_bills.'),
    due_date: isoDate.describe('The due_date list_bills gave for this bill, or one of its missed.months due dates to pay that missed month (the upcoming payment stays due). Refused if that date is already paid.'),
    older_month: z.boolean().optional().describe('True when due_date is a past month list_bills does not show as due or missed: the payment is logged for that month and the upcoming bill stays due.'),
    amount: amount.describe('What was actually paid.'),
    paid_on: isoDate.describe('The day it was paid, where the user is.'),
    confirmation: text(200).optional().describe('The confirmation number the payment page showed.'),
  }).strict(),
  list_debts: z.object({
    status: z.enum(['open', 'paid']).optional(),
  }).strict(),
  add_debt: z.object({
    person: text(80).min(1),
    direction: z.enum(DIRECTIONS).describe("'i_owe': you owe them. 'owed_to_me': they owe you."),
    amount,
    date: isoDate,
    note: text(500).optional(),
    idempotency_key: idempotencyKey.optional(),
  }).strict(),
  update_debt: z.object({
    debt_id: id,
    person: text(80).min(1).optional(),
    direction: z.enum(DIRECTIONS).optional(),
    amount: amount.optional().describe('The original amount. What was already paid still counts.'),
    date: isoDate.optional(),
    note: text(500).optional(),
    status: z.enum(['open', 'paid']).optional(),
  }).strict(),
  record_debt_payment: z.object({
    debt_id: id,
    amount,
    date: isoDate,
    note: text(500).optional(),
    idempotency_key: idempotencyKey.optional(),
  }).strict(),
};

// ── Results ───────────────────────────────────────────────────────────────────

export const NOT_FOUND = { error: 'Not found' };
const fail = (message) => ({ error: message });
const cents = (n) => Math.round((Number(n) || 0) * 100) / 100;

const paymentMethodOf = (t) => t.paymentMethod || (t.source === 'bank' ? 'bank' : t.incomeSource === 'cash' ? 'cash' : null);

/** A transaction as the tools show it. */
export function txView(t) {
  return {
    id: t.id,
    date: t.date,
    amount: cents(t.amount),
    type: t.type,
    category: t.category,
    description: t.name ?? '',
    notes: t.notes || '',
    payment_method: paymentMethodOf(t),
    ...(t.debtId ? { debt_id: t.debtId } : {}),
    ...(t.deletedAt ? { deleted_at: new Date(t.deletedAt).toISOString() } : {}),
  };
}

export function debtView(d) {
  return {
    id: d.id,
    person: d.person,
    direction: d.direction,
    direction_label: d.direction === 'i_owe' ? 'I owe' : 'Owed to me',
    amount: cents(d.amount),
    balance: cents(d.balance),
    date: d.date,
    note: d.note || '',
    status: d.status,
    history: (d.payments || []).map((p) => ({ id: p.id, amount: cents(p.amount), date: p.date, note: p.note || '' })),
  };
}

// ── Categories ────────────────────────────────────────────────────────────────

export function categories(state) {
  const expense = [...new Set([
    ...(state.budgetCategories || []).map((c) => c?.name).filter((n) => typeof n === 'string' && n),
    ...EXPENSE_CATEGORIES.map((c) => c.name),
  ])];
  return { expense, income: INCOME_CATEGORIES.map((c) => c.name) };
}

/** The category's own spelling, or null when it isn't one of this account's categories. */
export function knownCategory(state, type, name) {
  const want = String(name || '').trim().toLowerCase();
  return categories(state)[type].find((c) => c.toLowerCase() === want) ?? null;
}

const badCategory = (state, type) => fail(`Unknown ${type} category. Use one of: ${categories(state)[type].join(', ')}`);

// ── Reads ─────────────────────────────────────────────────────────────────────

const byNewest = (a, b) => String(b.date).localeCompare(String(a.date));

export function listTransactions(state, args) {
  const want = args.query?.toLowerCase();
  const cat = args.category?.toLowerCase();
  const rows = [
    ...(state.transactions || []),
    ...(args.include_deleted ? state.deletedTransactions || [] : []),
  ].filter((t) => (t.type === 'income' || t.type === 'expense')
    && (!args.start_date || t.date >= args.start_date)
    && (!args.end_date || t.date <= args.end_date)
    && (!args.type || t.type === args.type)
    && (!cat || String(t.category).toLowerCase() === cat)
    && (!want || `${t.name ?? ''} ${t.notes ?? ''}`.toLowerCase().includes(want)));
  rows.sort(byNewest);
  return {
    total: rows.length,
    offset: args.offset,
    limit: args.limit,
    transactions: rows.slice(args.offset, args.offset + args.limit).map(txView),
  };
}

/** What the user has today, each dollar once: the same total the Savings page shows. */
function moneyNow(state) {
  const m = moneyTotal(state, { today: todayISO() });
  if (!m.ready) return null;
  return {
    total: m.total,
    bank_and_cash: cents(m.total - m.pocketsApart - m.savings.amount),
    savings: m.savings.amount,
    pockets: m.pockets.map((p) => ({ name: p.name, amount: p.balance, for_bill: p.bill?.name ?? null, kept_in: p.inBank ? 'bank' : 'cash' })),
  };
}

export function summary(state, { start_date, end_date }) {
  if (start_date > end_date) return fail('start_date must be on or before end_date');
  const totals = { income: 0, expense: 0 };
  const groups = { income: new Map(), expense: new Map() };
  let count = 0;
  let saved = 0;
  let toDebt = 0;
  for (const t of state.transactions || []) {
    if ((t.type !== 'income' && t.type !== 'expense') || t.date < start_date || t.date > end_date) continue;
    const amt = Number(t.amount) || 0;
    // Money moved to savings, or paid at an earlier time, isn't spending: same rule as the app.
    if (t.type === 'expense' && !isSpending(t)) {
      if (!t.pastRecord) saved += amt;
      count += 1;
      continue;
    }
    if (isDebtPayment(t)) toDebt += amt;
    totals[t.type] += amt;
    const g = groups[t.type].get(t.category) || { category: t.category, total: 0, count: 0 };
    g.total += amt;
    g.count += 1;
    groups[t.type].set(t.category, g);
    count += 1;
  }
  const list = (m) => [...m.values()].map((g) => ({ ...g, total: cents(g.total) })).sort((a, b) => b.total - a.total);
  return {
    start_date,
    end_date,
    transaction_count: count,
    totals: { income: cents(totals.income), expense: cents(totals.expense) },
    // Part of expense.
    paid_to_debts: cents(toDebt),
    // Not part of expense: still the user's money.
    moved_to_savings: cents(saved),
    net_cash_flow: cents(totals.income - totals.expense - saved),
    by_category: { income: list(groups.income), expense: list(groups.expense) },
    money_now: moneyNow(state),
  };
}

export function listDebts(state, { status }) {
  const debts = (state.friendDebts || []).filter((d) => !status || d.status === status);
  const open = (state.friendDebts || []).filter((d) => d.status === 'open');
  const sum = (dir) => cents(open.filter((d) => d.direction === dir).reduce((s, d) => s + (Number(d.balance) || 0), 0));
  return {
    debts: debts.map(debtView),
    open_totals: { i_owe: sum('i_owe'), owed_to_me: sum('owed_to_me') },
  };
}

// ── Bills to pay ──────────────────────────────────────────────────────────────
// A bill is a recurring bill or subscription (`bill:<id>`), or a debt's next payment when no
// recurring bill pays it (`debt:<id>`): the same split Today uses, so nothing shows twice.

function billView(state, bill, today) {
  const { item, debt, due, amount: owed, frequency } = bill;
  const link = payLinkFor(state, item ? { recurringId: item.id } : { debtId: debt.id });
  const debts = item ? billDebtIds(item).map((x) => (state.debts || []).find((d) => d.id === x)?.name).filter(Boolean) : [debt.name];
  return {
    bill_id: item ? `bill:${item.id}` : `debt:${debt.id}`,
    name: item ? item.name : debt.name,
    amount: cents(owed),
    due_date: due,
    status: due < today ? 'overdue' : due === today ? 'due_today' : 'upcoming',
    frequency,
    ...(debts.length ? { pays_debts: debts } : {}),
    ...missedView(state, item),
    ...paidView(state, item),
    pay_link: link || null,
  };
}

/** Missed payments still owed on a bill: the months and total the app shows on Recurring. */
function missedView(state, item) {
  const m = item && unpaidMissed(state, item);
  if (!m) return {};
  return { missed: { count: m.count, total: cents(m.owed), each: cents(m.each), months: m.dates.map((d) => ({ month: d.slice(0, 7), due_date: d })) } };
}

/** The latest months this bill is known to be paid for. */
function paidView(state, item) {
  const months = item ? paidMonths(state, item).slice(-24) : [];
  return months.length ? { paid_months: months } : {};
}

/** The bank's copy of this payment, already brought in but not counted for the bill yet. */
function bankCopy(state, item, args) {
  return (state.transactions || []).find((t) => t.source === 'bank' && t.type === 'expense' && t.recurringId === undefined
    && Math.abs(Number(t.amount) - args.amount) < 0.5 && Math.abs(Date.parse(t.date) - Date.parse(args.paid_on)) <= 5 * 86400000
    && sameName(t, item));
}

/** A payment for a month before the upcoming one: it settles that month, never the next bill. */
function payPastMonth(state, args, item, mcpKey, now) {
  const month = args.due_date.slice(0, 7);
  const missed = unpaidMissed(state, item);
  const due = missed?.dates.find((d) => d.slice(0, 7) === month);
  if (!due && !args.older_month) return null;
  if (!due && paidMonths(state, item).includes(month)) {
    return fail(`Nothing logged: ${month} is already paid.`);
  }
  const before = new Set((state.transactions || []).map((t) => t.id));
  const next = apply(state, {
    type: 'ADD_TRANSACTION',
    payload: {
      type: 'expense',
      name: due ? `Debt Payment: ${missed.debt.name}` : item.name,
      amount: cents(args.amount),
      date: args.paid_on,
      category: due ? 'Debt Payment' : item.category,
      notes: args.confirmation ? `Confirmation ${args.confirmation}` : '',
      // recurringId '' = not the upcoming bill's payment.
      ...(due ? { debtId: missed.debt.id, missedDue: due, recurringId: '' } : { missedBill: item.id, missedDue: args.due_date, recurringId: '' }),
      addedBy: 'claude',
      addedAt: now,
      mcpKey,
    },
  });
  const added = next.transactions.filter((t) => !before.has(t.id));
  return {
    state: next,
    result: { paid: true, month, transactions: added.map(txView), next_due_date: item.nextDate, ...missedView(next, item) },
    audit: added.map((t) => ({ record_id: t.id, before: null, after: t })),
  };
}

const paidKey = (billId, due) => `mark_bill_paid:${billId}:${due}`;

function currentBills(state, today) {
  const paidKeys = new Set((state.transactions || []).map((t) => t.mcpKey).filter(Boolean));
  const out = [];
  for (const item of state.recurringItems || []) {
    if (!item?.isActive || item.type === 'income' || !item.nextDate) continue;
    out.push({ item, due: item.nextDate, amount: item.amount, frequency: item.frequency });
  }
  for (const debt of state.debts || []) {
    const s = debtSchedule(debt, state, today);
    if (!s || s.source === 'recurring' || !(s.amount > 0)) continue;
    // Paid early, in the month before: the debt's own date only moves on once that month starts.
    if (paidKeys.has(paidKey(`debt:${debt.id}`, s.dueDate))) continue;
    out.push({ debt, due: s.dueDate, amount: s.amount, frequency: s.frequency });
  }
  return out.sort((a, b) => a.due.localeCompare(b.due));
}

export function listBills(state, { days, query, today = todayISO() }) {
  const want = query?.toLowerCase().split(/\s+/).filter(Boolean);
  const until = addDays(today, days);
  const bills = currentBills(state, today)
    .map((b) => billView(state, b, today))
    .filter((b) => (want?.length ? want.every((w) => b.name.toLowerCase().includes(w)) : b.due_date <= until));
  return {
    today,
    bills,
    ...(bills.length ? { after_paying: 'As soon as the payment page confirms a payment, call mark_bill_paid with that bill_id and due_date. Do not wait to be asked.' } : {}),
  };
}

/**
 * Log a bill as paid, after the payment went through. Works only for the due date the bill is
 * on now, so a retry (or a payment the bank already brought in) is never logged twice.
 */
export function markBillPaid(state, args, now = Date.now()) {
  const [kind, ...rest] = args.bill_id.split(':');
  const recordId = rest.join(':');
  const mcpKey = paidKey(args.bill_id, args.due_date);
  const seen = (state.transactions || []).find((t) => t.mcpKey === mcpKey);
  if (seen) return { state, result: { already_paid: true, transaction: txView(seen) } };
  const bill = currentBills(state, args.paid_on).find((b) => (kind === 'bill' ? b.item?.id === recordId : kind === 'debt' && b.debt?.id === recordId));
  if (!bill) return NOT_FOUND;
  if (bill.item && args.due_date < bill.due) {
    const past = payPastMonth(state, args, bill.item, mcpKey, now);
    if (past) return past;
  }
  if (bill.due !== args.due_date) return fail(`Nothing logged: this bill's current due date is ${bill.due}, not ${args.due_date}. It may already be marked paid. Check with list_bills.`);

  const { item, debt } = bill;
  const paysDebt = debt?.id ?? billDebtIds(item)[0];
  const before = new Set((state.transactions || []).map((t) => t.id));
  // Already in from the bank (too early to have counted by itself): that one is the payment.
  const bank = item ? bankCopy(state, item, args) : null;
  const fields = {
    category: paysDebt ? 'Debt Payment' : item?.category,
    ...(item ? { recurringId: item.id } : {}),
    ...(paysDebt ? { debtId: paysDebt } : {}),
    mcpKey,
  };
  let next = apply(state, bank ? { type: 'UPDATE_TRANSACTION', payload: { ...bank, ...fields } } : {
    type: 'ADD_TRANSACTION',
    payload: {
      type: 'expense',
      name: item ? item.name : `Debt Payment: ${debt.name}`,
      amount: cents(args.amount),
      date: args.paid_on,
      notes: args.confirmation ? `Confirmation ${args.confirmation}` : '',
      ...fields,
      addedBy: 'claude',
      addedAt: now,
    },
  });
  const isThis = (t) => (bank ? t.id === bank.id : !before.has(t.id));
  // Paid well ahead of the due date: the app only counts a payment for a bill when it's close to
  // its date, but here it's known which due date this one covers.
  if (item && next.recurringItems.find((r) => r.id === item.id)?.nextDate === args.due_date) {
    next = apply({
      ...next,
      recurringItems: next.recurringItems.map((r) => (r.id === item.id ? { ...r, nextDate: nextOccurrence(r) } : r)),
      transactions: next.transactions.map((t) => (isThis(t) ? { ...t, recurringDue: args.due_date } : t)),
    }, { type: 'REFRESH' });
  }
  const added = next.transactions.filter(isThis);
  const nextBill = currentBills(next, args.paid_on).find((b) => (item ? b.item?.id === item.id : b.debt?.id === debt.id));
  return {
    state: next,
    result: { paid: true, transactions: added.map(txView), next_due_date: nextBill?.due ?? null },
    audit: added.map((t) => ({ record_id: t.id, before: bank ?? null, after: t })),
  };
}

// ── Writes ────────────────────────────────────────────────────────────────────
// Each returns { state, result, audit } or { error }.

const keyed = (tool, key) => (key ? `${tool}:${key}` : undefined);

export function addTransaction(state, args, now = Date.now()) {
  const category = knownCategory(state, args.type, args.category);
  if (!category) return badCategory(state, args.type);
  const mcpKey = keyed('add_transaction', args.idempotency_key);
  if (mcpKey) {
    const seen = [...(state.transactions || []), ...(state.deletedTransactions || [])].find((t) => t.mcpKey === mcpKey);
    if (seen) return { state, result: { duplicate: true, transaction: txView(seen) } };
  }
  const before = new Set((state.transactions || []).map((t) => t.id));
  const next = apply(state, {
    type: 'ADD_TRANSACTION',
    payload: {
      type: args.type,
      name: args.description,
      amount: cents(args.amount),
      date: args.date,
      category,
      notes: args.notes || '',
      paymentMethod: args.payment_method,
      ...(args.type === 'income' ? { incomeSource: args.payment_method === 'cash' ? 'cash' : 'bank' } : {}),
      addedBy: 'claude',
      addedAt: now,
      ...(mcpKey ? { mcpKey } : {}),
    },
  });
  const added = next.transactions.find((t) => !before.has(t.id));
  return { state: next, result: { transaction: txView(added) }, audit: [{ record_id: added.id, before: null, after: added }] };
}

export function updateTransaction(state, args) {
  const old = (state.transactions || []).find((t) => t.id === args.id);
  if (!old) return NOT_FOUND;
  const { id: _id, ...changes } = args; // eslint-disable-line no-unused-vars
  if (!Object.values(changes).some((v) => v !== undefined)) return fail('Nothing to change');
  const type = changes.type ?? old.type;
  if (type !== 'income' && type !== 'expense') return fail('Only income and expense transactions can be changed here');
  let category = old.category;
  if (changes.category !== undefined || changes.type !== undefined) {
    category = knownCategory(state, type, changes.category ?? old.category);
    if (!category) return badCategory(state, type);
  }
  const method = changes.payment_method ?? old.paymentMethod;
  const payload = {
    ...old,
    type,
    category,
    ...(changes.date !== undefined ? { date: changes.date } : {}),
    ...(changes.amount !== undefined ? { amount: cents(changes.amount) } : {}),
    ...(changes.description !== undefined ? { name: changes.description } : {}),
    ...(changes.notes !== undefined ? { notes: changes.notes } : {}),
    ...(method ? { paymentMethod: method } : {}),
  };
  if (type === 'income' && changes.payment_method) payload.incomeSource = changes.payment_method === 'cash' ? 'cash' : 'bank';
  if (type !== 'income') delete payload.incomeSource;
  const next = apply(state, { type: 'UPDATE_TRANSACTION', payload });
  const after = next.transactions.find((t) => t.id === old.id);
  return { state: next, result: { transaction: txView(after) }, audit: [{ record_id: old.id, before: old, after }] };
}

export function deleteTransaction(state, { id: txId }, now = Date.now()) {
  const old = (state.transactions || []).find((t) => t.id === txId);
  if (!old) return NOT_FOUND;
  const next = apply(state, { type: 'SOFT_DELETE_TRANSACTION', id: txId, at: now });
  const after = next.deletedTransactions.find((t) => t.id === txId);
  return {
    state: next,
    result: { deleted: true, recoverable: true, transaction: txView(after) },
    audit: [{ record_id: txId, before: old, after }],
  };
}

export function restoreTransaction(state, { id: txId }) {
  const old = (state.deletedTransactions || []).find((t) => t.id === txId);
  if (!old) return NOT_FOUND;
  const next = apply(state, { type: 'RESTORE_TRANSACTION', id: txId });
  const after = next.transactions.find((t) => t.id === txId);
  return { state: next, result: { restored: true, transaction: txView(after) }, audit: [{ record_id: txId, before: old, after }] };
}

export function addDebt(state, args, now = Date.now()) {
  const mcpKey = keyed('add_debt', args.idempotency_key);
  if (mcpKey) {
    const seen = (state.friendDebts || []).find((d) => d.mcpKey === mcpKey);
    if (seen) return { state, result: { duplicate: true, debt: debtView(seen) } };
  }
  const debtId = generateId();
  const next = apply(state, {
    type: 'ADD_FRIEND_DEBT',
    id: debtId,
    at: now,
    payload: { person: args.person, direction: args.direction, amount: args.amount, date: args.date, note: args.note, mcpKey },
  });
  const added = next.friendDebts.find((d) => d.id === debtId);
  return { state: next, result: { debt: debtView(added) }, audit: [{ record_id: debtId, before: null, after: added }] };
}

export function updateDebt(state, args, now = Date.now()) {
  const old = (state.friendDebts || []).find((d) => d.id === args.debt_id);
  if (!old) return NOT_FOUND;
  const { debt_id: _id, ...changes } = args; // eslint-disable-line no-unused-vars
  if (!Object.values(changes).some((v) => v !== undefined)) return fail('Nothing to change');
  const next = apply(state, { type: 'UPDATE_FRIEND_DEBT', id: old.id, changes, at: now });
  const after = next.friendDebts.find((d) => d.id === old.id);
  return { state: next, result: { debt: debtView(after) }, audit: [{ record_id: old.id, before: old, after }] };
}

export function recordDebtPayment(state, args, now = Date.now()) {
  const old = (state.friendDebts || []).find((d) => d.id === args.debt_id);
  if (!old) return NOT_FOUND;
  const paymentKey = keyed('record_debt_payment', args.idempotency_key);
  if (paymentKey) {
    const seen = (state.friendDebts || []).flatMap((d) => d.payments || []).find((p) => p.mcpKey === paymentKey);
    if (seen) return { state, result: { duplicate: true, debt: debtView(old) } };
  }
  if (old.status === 'paid') return fail('This debt is already paid off');
  if (cents(args.amount) > cents(old.balance) + 0.005) return fail(`That's more than the ${cents(old.balance).toFixed(2)} still owed`);
  const paymentId = generateId();
  const next = apply(state, {
    type: 'FRIEND_DEBT_PAYMENT',
    id: old.id,
    paymentId,
    at: now,
    payment: { amount: args.amount, date: args.date, note: args.note, mcpKey: paymentKey },
  });
  const after = next.friendDebts.find((d) => d.id === old.id);
  return { state: next, result: { payment_id: paymentId, debt: debtView(after) }, audit: [{ record_id: old.id, before: old, after }] };
}
