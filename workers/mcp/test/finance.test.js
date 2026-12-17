// Tool logic of the Claude connector, on plain state (no network). The OAuth flow, the
// allowlist and the real Worker are covered in oauth.integration.test.js.
import { describe, it, expect } from 'vitest';
import {
  schemas, listTransactions, summary, listDebts, categories,
  addTransaction, updateTransaction, deleteTransaction, restoreTransaction,
  addDebt, updateDebt, recordDebtPayment, NOT_FOUND,
} from '../src/finance.js';
import { hydrate } from '../src/store.js';

const parse = (tool, args) => schemas[tool].parse(args);
const base = () => hydrate({
  updatedAt: 1000,
  transactions: [
    { id: 'a1', type: 'income', name: 'Tips', amount: 120, date: '2026-12-01', category: 'Salary', notes: '', incomeSource: 'cash' },
    { id: 'a2', type: 'expense', name: 'Groceries', amount: 45.5, date: '2026-12-03', category: 'Food', notes: 'market' },
  ],
  debts: [{ id: 'd1', name: 'Visa', balance: 500, apr: 20, minPayment: 25, dueDay: 5 }],
});

describe('inputs', () => {
  it('refuses any account field, so no tool can be pointed at someone else', () => {
    for (const field of ['user_id', 'account_id', 'owner', 'session_id']) {
      expect(schemas.list_transactions.safeParse({ [field]: 'x' }).success).toBe(false);
      expect(schemas.add_transaction.safeParse({
        date: '2026-12-01', amount: 5, type: 'expense', category: 'Food', description: 'x', [field]: 'x',
      }).success).toBe(false);
    }
  });
  it('needs positive amounts with at most 2 decimals and real ISO dates', () => {
    const ok = { date: '2026-12-01', amount: 5, type: 'expense', category: 'Food', description: 'x' };
    expect(schemas.add_transaction.safeParse(ok).success).toBe(true);
    expect(schemas.add_transaction.safeParse({ ...ok, amount: -5 }).success).toBe(false);
    expect(schemas.add_transaction.safeParse({ ...ok, amount: 0 }).success).toBe(false);
    expect(schemas.add_transaction.safeParse({ ...ok, amount: 1.234 }).success).toBe(false);
    expect(schemas.add_transaction.safeParse({ ...ok, date: '2026-02-30' }).success).toBe(false);
    expect(schemas.add_transaction.safeParse({ ...ok, date: '12/01/2026' }).success).toBe(false);
    expect(schemas.add_transaction.safeParse({ ...ok, type: 'transfer' }).success).toBe(false);
    expect(parse('add_transaction', ok).payment_method).toBe('cash');
  });
});

describe('reads', () => {
  it('lists, filters and pages transactions newest first', () => {
    const s = base();
    const all = listTransactions(s, parse('list_transactions', {}));
    expect(all.total).toBe(2);
    expect(all.transactions[0].id).toBe('a2');
    expect(listTransactions(s, parse('list_transactions', { type: 'income' })).transactions.map((t) => t.id)).toEqual(['a1']);
    expect(listTransactions(s, parse('list_transactions', { query: 'MARKET' })).total).toBe(1);
    expect(listTransactions(s, parse('list_transactions', { start_date: '2026-12-02' })).total).toBe(1);
    expect(listTransactions(s, parse('list_transactions', { limit: 1, offset: 1 })).transactions.map((t) => t.id)).toEqual(['a1']);
  });
  it('sums a date range by type and category', () => {
    const out = summary(base(), parse('get_summary', { start_date: '2026-12-01', end_date: '2026-12-31' }));
    expect(out.totals).toEqual({ income: 120, expense: 45.5 });
    expect(out.net_cash_flow).toBe(74.5);
    expect(out.by_category.expense).toEqual([{ category: 'Food', total: 45.5, count: 1 }]);
    expect(summary(base(), { start_date: '2026-12-31', end_date: '2026-12-01' }).error).toBeTruthy();
  });
  it('lists the account categories', () => {
    const c = categories(base());
    expect(c.expense).toContain('Food');
    expect(c.income).toContain('Salary');
  });
});

describe('transactions', () => {
  it('adds through the app reducer, with a known category in its own spelling', () => {
    const out = addTransaction(base(), parse('add_transaction', { date: '2026-12-05', amount: 12.34, type: 'expense', category: 'food', description: 'Lunch' }));
    expect(out.result.transaction).toMatchObject({ category: 'Food', amount: 12.34, payment_method: 'cash', description: 'Lunch' });
    expect(out.state.transactions).toHaveLength(3);
    expect(out.state.updatedAt).toBeGreaterThan(1000);
    expect(out.audit[0]).toMatchObject({ before: null, record_id: out.result.transaction.id });
    expect(addTransaction(base(), parse('add_transaction', { date: '2026-12-05', amount: 1, type: 'expense', category: 'Yachts', description: 'x' })).error).toMatch(/Unknown expense category/);
  });
  it('a cash income counts as cash income in the app', () => {
    const out = addTransaction(base(), parse('add_transaction', { date: '2026-12-05', amount: 50, type: 'income', category: 'Gift', description: 'Birthday' }));
    expect(out.state.transactions.find((t) => t.id === out.result.transaction.id).incomeSource).toBe('cash');
  });
  it('an idempotency key returns the first result instead of a duplicate', () => {
    const args = parse('add_transaction', { date: '2026-12-05', amount: 9, type: 'expense', category: 'Food', description: 'Tacos', idempotency_key: 'tacos-2026-12-05' });
    const first = addTransaction(base(), args);
    const again = addTransaction(first.state, args);
    expect(again.state).toBe(first.state);
    expect(again.result).toMatchObject({ duplicate: true, transaction: { id: first.result.transaction.id } });
  });
  it('a debt payment comes off the debt, and deleting and restoring it moves the balance back and forth', () => {
    const added = addTransaction(base(), parse('add_transaction', { date: '2026-12-05', amount: 100, type: 'expense', category: 'Debt Payment', description: 'Debt Payment: Visa' }));
    expect(added.state.debts[0].balance).toBe(400);
    const id = added.result.transaction.id;
    const gone = deleteTransaction(added.state, { id });
    expect(gone.state.debts[0].balance).toBe(500);
    expect(gone.state.transactions.some((t) => t.id === id)).toBe(false);
    expect(gone.state.deletedTransactions[0]).toMatchObject({ id });
    expect(gone.result).toMatchObject({ deleted: true, recoverable: true });
    expect(listTransactions(gone.state, parse('list_transactions', { include_deleted: true })).transactions.find((t) => t.id === id).deleted_at).toBeTruthy();
    const back = restoreTransaction(gone.state, { id });
    expect(back.state.debts[0].balance).toBe(400);
    expect(back.state.deletedTransactions).toHaveLength(0);
  });
  it('updates only the given fields and checks the category against the new type', () => {
    const out = updateTransaction(base(), parse('update_transaction', { id: 'a2', amount: 50 }));
    expect(out.result.transaction).toMatchObject({ amount: 50, description: 'Groceries', category: 'Food' });
    expect(out.audit[0].before.amount).toBe(45.5);
    expect(updateTransaction(base(), parse('update_transaction', { id: 'a2', type: 'income' })).error).toMatch(/Unknown income category/);
    expect(updateTransaction(base(), parse('update_transaction', { id: 'a2' })).error).toBe('Nothing to change');
  });
  it('ids that are not in this account are "Not found", never "forbidden"', () => {
    const s = base();
    expect(updateTransaction(s, { id: 'someone-elses', amount: 1 })).toEqual(NOT_FOUND);
    expect(deleteTransaction(s, { id: 'someone-elses' })).toEqual(NOT_FOUND);
    expect(restoreTransaction(s, { id: 'a1' })).toEqual(NOT_FOUND); // not deleted
    expect(updateDebt(s, { debt_id: 'd1', note: 'x' })).toEqual(NOT_FOUND); // a card, not a friend debt
    expect(recordDebtPayment(s, { debt_id: 'nope', amount: 1, date: '2026-12-01' })).toEqual(NOT_FOUND);
  });
});

describe('debts with friends', () => {
  it('adds, pays down, marks paid and keeps the history', () => {
    const added = addDebt(base(), parse('add_debt', { person: 'Sam', direction: 'owed_to_me', amount: 60, date: '2026-12-01', note: 'concert' }));
    const id = added.result.debt.id;
    expect(added.result.debt).toMatchObject({ person: 'Sam', balance: 60, status: 'open', direction_label: 'Owed to me' });
    const paid1 = recordDebtPayment(added.state, parse('record_debt_payment', { debt_id: id, amount: 20, date: '2026-12-02' }));
    expect(paid1.result.debt).toMatchObject({ balance: 40, status: 'open' });
    expect(recordDebtPayment(paid1.state, parse('record_debt_payment', { debt_id: id, amount: 41, date: '2026-12-03' })).error).toMatch(/more than/);
    const paid2 = recordDebtPayment(paid1.state, parse('record_debt_payment', { debt_id: id, amount: 40, date: '2026-12-03', note: 'all square' }));
    expect(paid2.result.debt).toMatchObject({ balance: 0, status: 'paid' });
    expect(paid2.result.debt.history).toHaveLength(2);
    expect(listDebts(paid2.state, { status: 'open' }).debts).toHaveLength(0);
    expect(listDebts(paid2.state, { status: 'paid' }).debts).toHaveLength(1);
    // Friend debts never count as payoff-plan debts.
    expect(paid2.state.debts.map((d) => d.id)).toEqual(['d1']);
  });
  it('changing the amount keeps what was paid; totals split by direction', () => {
    const a = addDebt(base(), parse('add_debt', { person: 'Jo', direction: 'i_owe', amount: 100, date: '2026-12-01' }));
    const id = a.result.debt.id;
    const p = recordDebtPayment(a.state, parse('record_debt_payment', { debt_id: id, amount: 30, date: '2026-12-02' }));
    const u = updateDebt(p.state, parse('update_debt', { debt_id: id, amount: 80 }));
    expect(u.result.debt).toMatchObject({ amount: 80, balance: 50 });
    expect(listDebts(u.state, {}).open_totals).toEqual({ i_owe: 50, owed_to_me: 0 });
  });
  it('idempotency keys work for add_debt and record_debt_payment', () => {
    const args = parse('add_debt', { person: 'Al', direction: 'i_owe', amount: 10, date: '2026-12-01', idempotency_key: 'al-lunch-1' });
    const first = addDebt(base(), args);
    expect(addDebt(first.state, args).result.duplicate).toBe(true);
    const pay = parse('record_debt_payment', { debt_id: first.result.debt.id, amount: 5, date: '2026-12-02', idempotency_key: 'al-pay-1' });
    const p1 = recordDebtPayment(first.state, pay);
    const p2 = recordDebtPayment(p1.state, pay);
    expect(p2.result.duplicate).toBe(true);
    expect(p2.state.friendDebts[0].balance).toBe(5);
  });
});
