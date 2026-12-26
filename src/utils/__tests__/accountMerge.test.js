import { describe, it, expect } from 'vitest';
import { mergeAccounts } from '../accountMerge.js';
import { sanitize, stampedReducer } from '../../context/financeState.js';

const txn = (id, over = {}) => ({ id, type: 'expense', name: 'Coffee', amount: 5, date: '2026-12-01', category: 'Food', ...over });
const debt = (id, over = {}) => ({ id, name: 'Chase card', balance: 500, apr: 20, minPayment: 25, ...over });
const names = (xs) => xs.map((x) => x.id).sort();

describe('mergeAccounts', () => {
  it('keeps everything that is different', () => {
    const { data, matches, joined } = mergeAccounts(
      { transactions: [txn('a')], debts: [debt('d1')], settings: { currency: 'USD' } },
      { transactions: [txn('b', { name: 'Rent', amount: 900 })], debts: [debt('d2', { name: 'Car loan' })], settings: { currency: 'EUR', extraDebtPayment: 9 } },
    );
    expect(names(data.transactions)).toEqual(['a', 'b']);
    expect(names(data.debts)).toEqual(['d1', 'd2']);
    expect(data.settings).toEqual({ currency: 'USD' });
    expect([matches, joined]).toEqual([[], 0]);
  });

  it('never joins two equal payments inside one account', () => {
    const { data } = mergeAccounts({ transactions: [txn('a1'), txn('a2')] }, { transactions: [txn('b1')] });
    expect(names(data.transactions)).toEqual(['a1', 'a2']);
    const more = mergeAccounts({ transactions: [txn('a1')] }, { transactions: [txn('b1'), txn('b2'), txn('b3')] });
    expect(more.data.transactions).toHaveLength(3);
  });

  it('lists a likely duplicate, and keeps both when asked', () => {
    const keep = { transactions: [txn('a')] };
    const other = { transactions: [txn('b', { name: 'COFFEE ' })] };
    const first = mergeAccounts(keep, other);
    expect(first.matches).toMatchObject([{ key: 'transactions:b', strength: 'likely', combine: true }]);
    expect(mergeAccounts(keep, other, { 'transactions:b': false }).data.transactions).toHaveLength(2);
  });

  it('knows a bank payment by its id, and two on one bank account as two', () => {
    const keep = { transactions: [txn('a', { bankTxnId: 'x', accountId: 'acc' })] };
    const same = mergeAccounts(keep, { transactions: [txn('b', { bankTxnId: 'x', accountId: 'acc', name: 'Renamed' })] });
    expect(same).toMatchObject({ joined: 1, matches: [] });
    const two = mergeAccounts(keep, { transactions: [txn('b', { bankTxnId: 'y', accountId: 'acc' })] });
    expect(two.data.transactions).toHaveLength(2);
    expect(two.matches).toEqual([]);
  });

  it('only asks about a hand-typed payment that a bank one may be', () => {
    const r = mergeAccounts({ transactions: [txn('a', { name: 'Groceries' })] }, { transactions: [txn('b', { name: 'TRADER JOES', bankTxnId: 'x' })] });
    expect(r.matches).toMatchObject([{ strength: 'maybe', combine: false }]);
    expect(r.data.transactions).toHaveLength(2);
  });

  it('points payments and bills at the debt that stays, without changing its balance', () => {
    const keep = { debts: [debt('d1')], transactions: [], recurringItems: [] };
    const other = {
      debts: [debt('d2')],
      transactions: [txn('b', { name: 'Chase payment', amount: 40, debtId: 'd2', debtApplied: 40 })],
      recurringItems: [{ id: 'r2', name: 'Chase', amount: 40, frequency: 'monthly', type: 'expense', debtId: 'd2', debtIds: ['d2'] }],
      billAsides: [{ id: 's', billId: 'r2', amount: 5, due: '2026-12-20', date: '2026-12-01' }],
      debtHistory: [{ month: '2026-11', at: '2026-11-30', total: 540, byDebt: { d2: 540 } }],
    };
    const { data } = mergeAccounts(keep, other);
    expect(data.debts).toEqual([debt('d1')]);
    expect(data.transactions[0]).toMatchObject({ debtId: 'd1' });
    expect(data.transactions[0].debtApplied).toBeUndefined();
    expect(data.recurringItems[0]).toMatchObject({ debtId: 'd1', debtIds: ['d1'] });
    expect(data.billAsides[0].billId).toBe('r2');
    expect(data.debtHistory[0].byDebt).toEqual({ d1: 540 });
  });

  it('keeps what a payment took off a debt that came along', () => {
    const { data } = mergeAccounts({}, { debts: [debt('d2')], transactions: [txn('b', { debtId: 'd2', debtApplied: 5 })] });
    expect(data.transactions[0]).toMatchObject({ debtId: 'd2', debtApplied: 5 });
  });

  it('asks before joining a debt with a different balance', () => {
    const keep = { debts: [debt('d1')] };
    const other = { debts: [debt('d2', { balance: 480 })] };
    expect(mergeAccounts(keep, other).data.debts).toHaveLength(2);
    expect(mergeAccounts(keep, other, { 'debts:d2': true }).data.debts).toEqual([debt('d1')]);
  });

  it('gives a new id to a different thing that happens to share one', () => {
    const { data } = mergeAccounts(
      { debts: [debt('1')], transactions: [txn('t', { debtId: '1' })] },
      { debts: [debt('1', { name: 'Car loan' })], transactions: [txn('u', { name: 'Car', debtId: '1' })] },
    );
    expect(names(data.debts)).toEqual(['1', '1-2']);
    expect(data.transactions.find((t) => t.id === 'u').debtId).toBe('1-2');
    expect(data.transactions.find((t) => t.id === 't').debtId).toBe('1');
  });

  it('leaves bank connections behind and says which to connect again', () => {
    const r = mergeAccounts(
      { bankLinks: [{ itemId: 'k', institution: 'Chase' }] },
      { bankLinks: [{ itemId: 'o', institution: 'Ally' }, { itemId: 'p', institution: 'Chase' }], debts: [debt('d2', { bankAccountId: 'z' })] },
    );
    expect(r.data.bankLinks).toEqual([{ itemId: 'k', institution: 'Chase' }]);
    expect(r.banks).toEqual(['Ally']);
    expect(r.data.debts[0].bankAccountId).toBeUndefined();
  });

  it('adds up budgets, history and an empty kept account', () => {
    const { data } = mergeAccounts(
      { budgetCategories: [{ name: 'Food', limit: 0 }], debtHistory: [{ month: '2026-11', at: '2026-11-30', total: 10, byDebt: { a: 10 } }] },
      { budgetCategories: [{ name: 'Food', limit: 300 }, { name: 'Pets', limit: 5 }], debtHistory: [{ month: '2026-11', at: '2026-11-29', total: 5, byDebt: { b: 5 } }] },
    );
    expect(data.budgetCategories).toEqual([{ name: 'Food', limit: 300 }, { name: 'Pets', limit: 5 }]);
    expect(data.debtHistory[0]).toMatchObject({ total: 15, byDebt: { a: 10, b: 5 } });
    expect(mergeAccounts(null, { settings: { currency: 'EUR' }, transactions: [txn('b')] }).data).toMatchObject({ settings: { currency: 'EUR' }, transactions: [{ id: 'b' }] });
  });

  it('changes nothing in either original, and nothing more when repeated', () => {
    const keep = { debts: [debt('d1')], transactions: [txn('a'), txn('c', { date: '2026-11-01' })], recurringItems: [], settings: {} };
    const other = { debts: [debt('d2'), debt('d3', { name: 'Loan' })], transactions: [txn('b'), txn('e', { name: 'Loan', debtId: 'd3', debtApplied: 5 })], billAsides: [{ id: 's', billId: 'd3', amount: 5, due: '2026-12-20', date: '2026-12-01' }], settings: {} };
    const copies = structuredClone([keep, other]);
    const once = mergeAccounts(keep, other).data;
    expect([keep, other]).toEqual(copies);
    expect(mergeAccounts(once, other).data).toEqual(once);
  });

  it('opens in the app with balances untouched', () => {
    const { data } = mergeAccounts({ debts: [debt('d1')] }, { debts: [debt('d2', { name: 'Loan', balance: 200 })], transactions: [txn('b', { category: 'Debt Payment', name: 'Loan', debtId: 'd2', debtApplied: 5 })] });
    const state = stampedReducer(stampedReducer(sanitize({}), { type: 'HYDRATE', payload: data }), { type: 'REFRESH' });
    expect(state.debts.map((d) => d.balance)).toEqual([500, 200]);
  });
});
