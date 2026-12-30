import { describe, it, expect } from 'vitest';
import { spendingTotals, spendingNote, isSavingsMove, asksIfPast } from '../spending.js';
import { findDuplicates } from '../cleanup.js';
import { moneyOnHand } from '../freedom.js';

const t = (over) => ({ id: Math.random().toString(36), type: 'expense', amount: 10, date: '2026-12-10', name: 'Cafe', category: 'Food', ...over });

describe('what counts as spent', () => {
  it('leaves out money moved to your own savings, however the bank files it', () => {
    const list = [
      t({ amount: 1500, category: 'Savings', name: 'Savings: Starter emergency fund' }),
      t({ amount: 100, category: 'Other', name: 'Online Banking transfer to SAV 5935 Confirmation# XXXXX31550' }),
      t({ amount: 0.45, category: 'Other', name: 'KEEP THE CHANGE TRANSFER TO ACCT 5935 FOR 12/01/26', categoryConfirmed: true }),
      t({ amount: 50, category: 'Debt Payment', name: 'Venmo' }),
      t({ amount: 20, category: 'Entertainment', name: 'Zelle Transfer CONF# X; JAE' }),
    ];
    expect(spendingTotals(list)).toEqual({ spent: 70, toDebt: 50, saved: 1600.45, past: 0 });
    expect(spendingNote(spendingTotals(list))).toBe('Includes $50 paid to debts. $1,600 moved to savings isn’t counted.');
  });

  it('respects a category you chose yourself', () => {
    expect(isSavingsMove(t({ name: 'Transfer to checking', category: 'Food', categoryEdited: true }))).toBe(false);
  });

  it('asks about a catch-up debt payment and leaves it out once you say so', () => {
    const old = t({ amount: 666, category: 'Debt Payment', name: 'Debt Payment: Klarna', notes: 'All payment till now' });
    expect(asksIfPast(old)).toBe(true);
    expect(asksIfPast({ ...old, pastRecord: false })).toBe(false);
    expect(spendingTotals([{ ...old, pastRecord: true }])).toMatchObject({ spent: 0, past: 666 });
    const state = { settings: { onHand: { amount: 100, at: '2026-12-01' } }, transactions: [{ ...old, pastRecord: true }] };
    expect(moneyOnHand(state, { today: new Date('2026-12-20T12:00:00') }).amount).toBe(100);
  });

  it('asks about hand entries whose bank copy is a little different', () => {
    const found = findDuplicates([
      t({ amount: 321, category: 'Debt Payment', name: 'Debt Payment: Klarna (4 × $321)', date: '2026-12-15' }),
      t({ amount: 326.54, category: 'Debt Payment', name: 'Klarna', source: 'bank', bankTxnId: 'a', date: '2026-12-16' }),
      t({ amount: 77, name: 'Car insurance ', category: 'Transport', date: '2026-12-02' }),
      t({ amount: 82.77, name: 'GEICO', source: 'bank', bankTxnId: 'b', date: '2026-12-01' }),
      t({ amount: 100, name: 'Claude max', date: '2026-12-27' }),
      t({ amount: 100, name: 'Claude', source: 'bank', bankTxnId: 'c', date: '2026-12-28' }),
    ]);
    expect(found.map((g) => g.kind).sort()).toEqual(['bank', 'likely', 'likely']);
  });
});
