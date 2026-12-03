import { describe, it, expect } from 'vitest';
import {
  matchDebt, applyPayment, reversePayment, linkExistingPayments, debtPaidStats,
  debtPaymentSummary, effectiveBudgetLimit, isDebtPayment,
} from '../debtLink.js';
import { reducer } from '../../context/FinanceContext.jsx';

const card = { id: 'c', name: 'Chase Visa', balance: 1000, minPayment: 50 };
const car = { id: 'a', name: 'Car loan', balance: 8000, minPayment: 250 };
const bankCard = { id: 'b', name: 'Amex', balance: 500, minPayment: 40, bankAccountId: 'acct1' };
const pay = (over = {}) => ({ id: 't', type: 'expense', category: 'Debt Payment', amount: 100, date: '2026-12-02', name: 'x', ...over });

describe('matchDebt', () => {
  it('uses the debtId, then the name', () => {
    expect(matchDebt(pay({ debtId: 'a' }), [card, car])).toBe(car);
    expect(matchDebt(pay({ name: 'Debt Payment: Chase Visa' }), [card, car])).toBe(card);
    expect(matchDebt(pay({ name: 'CHASE VISA AUTOPAY 1234' }), [card, car])).toBe(card);
  });
  it('does not guess when unclear or not a debt payment', () => {
    expect(matchDebt(pay({ name: 'Payment' }), [card, car])).toBeNull();
    expect(matchDebt(pay({ name: 'Chase Visa', category: 'Food' }), [card])).toBeNull();
  });
});

describe('applyPayment / reversePayment', () => {
  it('takes a payment off the balance and puts exactly that back', () => {
    const { debts, txn } = applyPayment([card], pay({ debtId: 'c', amount: 120 }));
    expect(debts[0].balance).toBe(880);
    expect(txn.debtApplied).toBe(120);
    expect(reversePayment(debts, txn)[0].balance).toBe(1000);
  });
  it('never goes below zero, and reverses only what was applied', () => {
    const { debts, txn } = applyPayment([card], pay({ debtId: 'c', amount: 1500 }));
    expect(debts[0].balance).toBe(0);
    expect(txn.debtApplied).toBe(1000);
    expect(reversePayment(debts, txn)[0].balance).toBe(1000);
  });
  it('links bank-tracked debts without moving their balance', () => {
    const { debts, txn } = applyPayment([bankCard], pay({ debtId: 'b' }));
    expect(debts[0].balance).toBe(500);
    expect(txn).toMatchObject({ debtId: 'b', debtApplied: 0 });
  });
  it('keeps an explicit "not linked" choice', () => {
    const { debts, txn } = applyPayment([card], pay({ name: 'Debt Payment: Chase Visa', debtId: '' }));
    expect(debts[0].balance).toBe(1000);
    expect(txn.debtId).toBe('');
    expect(isDebtPayment(txn)).toBe(true);
  });
  it('drops the link when it stops being a debt payment', () => {
    const { txn } = applyPayment([card], pay({ debtId: 'c', category: 'Food', debtApplied: 100 }));
    expect(txn.debtId).toBeUndefined();
    expect(txn.debtApplied).toBeUndefined();
  });
});

describe('linkExistingPayments (migration)', () => {
  it('links old payments without changing balances and records a starting balance', () => {
    const state = {
      debts: [{ ...card }],
      transactions: [
        pay({ id: '1', name: 'Debt Payment: Chase Visa', amount: 200 }),
        pay({ id: '2', name: 'CHASE VISA ONLINE PMT', amount: 100, source: 'bank', bankTxnId: 'p' }),
        { id: '3', type: 'expense', category: 'Food', amount: 5, date: '2026-12-01', name: 'Chase Visa' },
      ],
    };
    const next = linkExistingPayments(state);
    expect(next.debts[0].balance).toBe(1000);
    expect(next.debts[0].originalBalance).toBe(1300);
    expect(next.transactions[0]).toMatchObject({ debtId: 'c', debtApplied: 200 }); // Pay button already applied it
    expect(next.transactions[1]).toMatchObject({ debtId: 'c', debtApplied: 0 });
    expect(next.transactions[2].debtId).toBeUndefined();
    expect(linkExistingPayments(next)).toBe(next); // idempotent
  });
});

describe('stats and summaries', () => {
  const today = new Date(2026, 11, 20);
  const txs = [
    pay({ id: '1', debtId: 'c', amount: 60, date: '2026-12-05' }),
    pay({ id: '2', debtId: 'c', amount: 40, date: '2026-11-05' }),
  ];
  it('paid this month and in total', () => {
    expect(debtPaidStats(card, txs, today)).toEqual({ month: 60, total: 100, last: '2026-12-05', minMet: true });
  });
  it('one monthly figure: logged payments, else minimums + extra', () => {
    const none = debtPaymentSummary({ debts: [card, { ...car, balance: 0 }], settings: { extraDebtPayment: 25 }, transactions: [] }, { today });
    expect(none).toMatchObject({ minimums: 50, planned: 75, logged: false, monthly: 75 });
    const some = debtPaymentSummary({ debts: [card], settings: {}, transactions: txs }, { today, weeks: 13 });
    expect(some.logged).toBe(true);
    expect(some.monthly).toBeCloseTo((100 / 13) * (52 / 12), 6);
  });
  it('Debt Payment budget follows the debts until a limit is set', () => {
    const state = { debts: [card], settings: { extraDebtPayment: 10 } };
    expect(effectiveBudgetLimit({ name: 'Debt Payment', limit: 0 }, state)).toEqual({ limit: 60, auto: true });
    expect(effectiveBudgetLimit({ name: 'Debt Payment', limit: 500 }, state)).toEqual({ limit: 500, auto: false });
    expect(effectiveBudgetLimit({ name: 'Food', limit: 0 }, state)).toEqual({ limit: 0, auto: false });
  });
});

describe('app state: payments stay in sync with debts', () => {
  const start = () => reducer(undefined ?? { transactions: [], debts: [{ ...card }], recurringItems: [], settings: {}, budgetCategories: [] }, { type: 'NOOP' });

  it('a Debt Payment added in Activity comes off the debt; editing and deleting it adjusts back', () => {
    let s = reducer(start(), { type: 'ADD_TRANSACTION', payload: pay({ id: undefined, debtId: 'c', amount: 100 }) });
    expect(s.debts[0].balance).toBe(900);
    const t = s.transactions[0];
    s = reducer(s, { type: 'UPDATE_TRANSACTION', payload: { ...t, amount: 150 } });
    expect(s.debts[0].balance).toBe(850);
    s = reducer(s, { type: 'DELETE_TRANSACTION', id: t.id });
    expect(s.debts[0].balance).toBe(1000);
  });

  it('the Pay button links its transaction to the debt', () => {
    const s = reducer(start(), { type: 'MAKE_DEBT_PAYMENT', debtId: 'c', debtName: 'Chase Visa', amount: 75, date: '2026-12-01' });
    expect(s.debts[0].balance).toBe(925);
    expect(s.transactions[0]).toMatchObject({ debtId: 'c', debtApplied: 75, category: 'Debt Payment' });
  });

  it('editing notes on an old linked payment does not move the balance', () => {
    let s = reducer(start(), { type: 'HYDRATE', payload: { debts: [{ ...card }], transactions: [pay({ id: 'o', name: 'CHASE VISA PMT', source: 'bank', bankTxnId: 'x' })] } });
    expect(s.transactions[0]).toMatchObject({ debtId: 'c', debtApplied: 0 });
    s = reducer(s, { type: 'UPDATE_TRANSACTION', payload: { ...s.transactions[0], notes: 'hi' } });
    expect(s.debts[0].balance).toBe(1000);
  });

  it('hydrating old data adds the new budget categories without dropping limits', () => {
    const s = reducer(start(), { type: 'HYDRATE', payload: { budgetCategories: [{ name: 'Food', limit: 300 }] } });
    expect(s.budgetCategories.find((c) => c.name === 'Food').limit).toBe(300);
    expect(s.budgetCategories.some((c) => c.name === 'Debt Payment')).toBe(true);
  });

  it('deleting a debt keeps its payments, unlinked', () => {
    let s = reducer(start(), { type: 'MAKE_DEBT_PAYMENT', debtId: 'c', debtName: 'Chase Visa', amount: 75 });
    s = reducer(s, { type: 'DELETE_DEBT', id: 'c' });
    expect(s.transactions).toHaveLength(1);
    expect(s.transactions[0].debtId).toBeUndefined();
  });
});
