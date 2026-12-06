import { describe, it, expect } from 'vitest';
import { reducer } from '../../context/FinanceContext.jsx';

const base = () => reducer(undefined, { type: 'HYDRATE', payload: {
  transactions: [{ id: 't1', type: 'expense', name: 'Chase payment', amount: 100, date: '2026-12-01', category: 'Debt Payment', debtId: 'd1', debtApplied: 100 }],
  debts: [{ id: 'd1', name: 'Chase', balance: 900, apr: 20, minPayment: 25 }],
  recurringItems: [{ id: 'r1', name: 'Phone', amount: 55, frequency: 'monthly', nextDate: '2026-12-08', category: 'Utilities', type: 'bill', isActive: true, debtId: 'd1' }],
  savingsGoals: [{ id: 's1', name: 'Fund', targetAmount: 100, currentAmount: 10 }],
} });

const slicesOf = (state, keys) => Object.fromEntries(keys.map((k) => [k, state[k]]));

describe('undoing a delete (RESTORE_SLICES)', () => {
  it('puts a deleted transaction back and re-applies its debt payment', () => {
    const before = base();
    const after = reducer(before, { type: 'DELETE_TRANSACTION', id: 't1' });
    expect(after.transactions).toHaveLength(0);
    expect(after.debts[0].balance).toBe(1000);
    const restored = reducer(after, { type: 'RESTORE_SLICES', slices: slicesOf(before, ['transactions', 'debts']) });
    expect(restored.transactions).toEqual(before.transactions);
    expect(restored.debts[0].balance).toBe(900);
  });

  it('puts a deleted debt back with the links it had', () => {
    const before = base();
    const after = reducer(before, { type: 'DELETE_DEBT', id: 'd1' });
    expect(after.debts).toHaveLength(0);
    const restored = reducer(after, { type: 'RESTORE_SLICES', slices: slicesOf(before, ['debts', 'transactions', 'recurringItems']) });
    expect(restored.debts).toEqual(before.debts);
    expect(restored.transactions[0].debtId).toBe('d1');
    expect(restored.recurringItems[0].debtId).toBe('d1');
  });

  it('puts back a goal or a bill without touching anything else', () => {
    const before = base();
    let s = reducer(before, { type: 'DELETE_SAVINGS_GOAL', id: 's1' });
    s = reducer(s, { type: 'RESTORE_SLICES', slices: slicesOf(before, ['savingsGoals']) });
    expect(s.savingsGoals).toEqual(before.savingsGoals);
    let r = reducer(before, { type: 'DELETE_RECURRING', id: 'r1' });
    r = reducer(r, { type: 'RESTORE_SLICES', slices: slicesOf(before, ['recurringItems']) });
    expect(r.recurringItems).toEqual(before.recurringItems);
  });
});
