import { describe, it, expect } from 'vitest';
import { reducer, refreshDerived } from '../../context/FinanceContext.jsx';
import { INITIAL_STATE, sanitize } from '../../context/financeState.js';
import { mergeStates } from '../syncMerge.js';

describe('debts with friends and deleted transactions in app data', () => {
  it('survive opening the app, and two devices adding them keep both', () => {
    const base = reducer(INITIAL_STATE, { type: 'HYDRATE', payload: { updatedAt: 1, friendDebts: [], deletedTransactions: [] } });
    const phone = reducer(base, { type: 'ADD_FRIEND_DEBT', id: 'f1', at: 5, payload: { person: 'Sam', direction: 'owed_to_me', amount: 20, date: '2026-12-01' } });
    const claude = reducer(base, { type: 'ADD_FRIEND_DEBT', id: 'f2', at: 6, payload: { person: 'Jo', direction: 'i_owe', amount: 10, date: '2026-12-02' } });
    const merged = mergeStates(base, phone, claude);
    expect(merged.friendDebts.map((d) => d.id).sort()).toEqual(['f1', 'f2']);
    expect(refreshDerived(merged).friendDebts).toHaveLength(2);
  });
  it('payments on two devices both come off the balance', () => {
    const base = reducer(INITIAL_STATE, { type: 'ADD_FRIEND_DEBT', id: 'f1', at: 1, payload: { person: 'Sam', direction: 'i_owe', amount: 100, date: '2026-12-01' } });
    const a = reducer(base, { type: 'FRIEND_DEBT_PAYMENT', id: 'f1', paymentId: 'p1', at: 2, payment: { amount: 10, date: '2026-12-02' } });
    const b = reducer(base, { type: 'FRIEND_DEBT_PAYMENT', id: 'f1', paymentId: 'p2', at: 3, payment: { amount: 30, date: '2026-12-03' } });
    expect(mergeStates(base, a, b).friendDebts[0].balance).toBe(60);
  });
  it('a broken list from storage becomes empty instead of crashing', () => {
    expect(sanitize({ friendDebts: 'x', deletedTransactions: null }).friendDebts).toEqual([]);
  });
});
