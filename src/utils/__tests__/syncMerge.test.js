import { describe, it, expect } from 'vitest';
import { mergeStates, mergeList, same } from '../syncMerge.js';

const base = {
  updatedAt: 1,
  transactions: [
    { id: 't1', name: 'Coffee', amount: 4, category: 'Food' },
    { id: 't2', name: 'Rent', amount: 900, category: 'Housing' },
  ],
  debts: [
    { id: 'd1', name: 'Visa', balance: 1000, apr: 20 },
    { id: 'd2', name: 'Loan', balance: 500, apr: 5 },
  ],
  savingsGoals: [{ id: 'g1', name: 'Trip', currentAmount: 100, targetAmount: 500 }],
  settings: { extraDebtPayment: 50, keptDuplicates: ['a'] },
};

describe('mergeStates', () => {
  it('keeps items added on both devices', () => {
    const local = { ...base, transactions: [{ id: 'L', name: 'Lunch', amount: 10 }, ...base.transactions] };
    const remote = { ...base, transactions: [{ id: 'R', name: 'Gas', amount: 40 }, ...base.transactions] };
    const out = mergeStates(base, local, remote);
    expect(out.transactions.map((t) => t.id)).toEqual(['L', 'R', 't1', 't2']);
  });

  it('deletes what one side deleted, unless the other side edited it', () => {
    const local = { ...base, transactions: [base.transactions[1]] }; // deleted t1
    const remote = { ...base, transactions: base.transactions.map((t) => (t.id === 't2' ? t : t)) };
    expect(mergeStates(base, local, remote).transactions.map((t) => t.id)).toEqual(['t2']);

    const edited = { ...base, transactions: [{ ...base.transactions[0], amount: 5 }, base.transactions[1]] };
    expect(mergeStates(base, local, edited).transactions.map((t) => t.id)).toEqual(['t1', 't2']);
  });

  it('merges different fields of the same item', () => {
    const local = { ...base, transactions: [{ ...base.transactions[0], category: 'Shopping' }, base.transactions[1]] };
    const remote = { ...base, transactions: [{ ...base.transactions[0], notes: 'with Sam' }, base.transactions[1]] };
    const t1 = mergeStates(base, local, remote).transactions.find((t) => t.id === 't1');
    expect(t1).toMatchObject({ category: 'Shopping', notes: 'with Sam' });
  });

  it('adds up two payments on the same debt made on different devices', () => {
    const local = { ...base, debts: [{ ...base.debts[0], balance: 900 }, base.debts[1]] };
    const remote = { ...base, debts: [{ ...base.debts[0], balance: 950 }, base.debts[1]] };
    expect(mergeStates(base, local, remote).debts[0].balance).toBe(850);
  });

  it('treats a bank-tracked balance as a reading, not a running total', () => {
    const b = { ...base, debts: [{ ...base.debts[0], bankAccountId: 'acc' }] };
    const local = { ...b, debts: [{ ...b.debts[0], balance: 800 }] };
    const remote = { ...b, debts: [{ ...b.debts[0], balance: 820 }] };
    expect(mergeStates(b, local, remote).debts[0].balance).toBe(800);
    // Both read the same new balance: not counted twice.
    const both = { ...b, debts: [{ ...b.debts[0], balance: 800 }] };
    expect(mergeStates(b, local, both).debts[0].balance).toBe(800);
  });

  it('adds up savings contributions from both devices', () => {
    const local = { ...base, savingsGoals: [{ ...base.savingsGoals[0], currentAmount: 150 }] };
    const remote = { ...base, savingsGoals: [{ ...base.savingsGoals[0], currentAmount: 120 }] };
    expect(mergeStates(base, local, remote).savingsGoals[0].currentAmount).toBe(170);
  });

  it('keeps a reorder made on this device', () => {
    const local = { ...base, debts: [base.debts[1], base.debts[0]] };
    const remote = { ...base, debts: [...base.debts, { id: 'd3', name: 'Card', balance: 50 }] };
    expect(mergeStates(base, local, remote).debts.map((d) => d.id)).toEqual(['d2', 'd1', 'd3']);
  });

  it('merges settings key by key and combines remembered lists', () => {
    const local = { ...base, settings: { ...base.settings, extraDebtPayment: 75, keptDuplicates: ['b', 'a'] } };
    const remote = { ...base, settings: { ...base.settings, splitView: 'pick', keptDuplicates: ['c', 'a'] } };
    const s = mergeStates(base, local, remote).settings;
    expect(s.extraDebtPayment).toBe(75);
    expect(s.splitView).toBe('pick');
    expect(s.keptDuplicates.sort()).toEqual(['a', 'b', 'c']);
  });

  it('keeps one copy of a bank transaction synced on both devices', () => {
    const local = { ...base, transactions: [{ id: 'x1', bankTxnId: 'p1', amount: 12 }, ...base.transactions] };
    const remote = { ...base, transactions: [{ id: 'x2', bankTxnId: 'p1', amount: 12 }, ...base.transactions] };
    const out = mergeStates(base, local, remote);
    expect(out.transactions.filter((t) => t.bankTxnId === 'p1')).toHaveLength(1);
  });

  it('gives back a dropped bank copy\'s debt payment', () => {
    const b = { ...base, debts: [{ id: 'd1', name: 'Visa', balance: 1000 }], transactions: [] };
    const pay = (id) => ({ id, bankTxnId: 'p9', type: 'expense', category: 'Debt Payment', amount: 100, debtId: 'd1', debtApplied: 100 });
    const local = { ...b, debts: [{ id: 'd1', name: 'Visa', balance: 900 }], transactions: [pay('a')] };
    const remote = { ...b, debts: [{ id: 'd1', name: 'Visa', balance: 900 }], transactions: [pay('b')] };
    const out = mergeStates(b, local, remote);
    expect(out.transactions).toHaveLength(1);
    expect(out.debts[0].balance).toBe(900);
  });

  it('with no base, keeps everything from both sides', () => {
    const local = { transactions: [{ id: 'a' }], settings: { x: 1 } };
    const remote = { transactions: [{ id: 'b' }], settings: { y: 2 } };
    const out = mergeStates(null, local, remote);
    expect(out.transactions.map((t) => t.id).sort()).toEqual(['a', 'b']);
    expect(out.settings).toEqual({ x: 1, y: 2 });
  });

  it('leaves updatedAt for the caller to stamp', () => {
    expect(mergeStates(base, { ...base, updatedAt: 5 }, { ...base, updatedAt: 6 }).updatedAt).toBeUndefined();
  });
});

describe('mergeList', () => {
  it('keys budget categories by name', () => {
    const b = [{ name: 'Food', limit: 100 }];
    const out = mergeList('budgetCategories', b, [{ name: 'Food', limit: 150 }], [{ name: 'Food', limit: 100 }, { name: 'Pets', limit: 20 }]);
    expect(out).toEqual([{ name: 'Food', limit: 150 }, { name: 'Pets', limit: 20 }]);
  });
});

describe('same', () => {
  it('compares plain data deeply, ignoring undefined keys', () => {
    expect(same({ a: [1, { b: 2 }], c: undefined }, { a: [1, { b: 2 }] })).toBe(true);
    expect(same({ a: 1 }, { a: 2 })).toBe(false);
  });
});
