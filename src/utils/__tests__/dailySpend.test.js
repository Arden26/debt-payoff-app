import { describe, it, expect } from 'vitest';
import { todayLimit, todaySpend, dailyHistory, withDayLimit } from '../dailySpend.js';
import { safeWith } from '../comingIn.js';

const today = '2026-12-07';
const base = (tx = [], extra = {}) => ({
  transactions: tx, debts: [], recurringItems: [], budgetCategories: [], savingsGoals: [],
  settings: { onHand: { amount: 700, at: '2026-12-01' } }, ...extra,
});
const spend = (amount, more = {}) => ({ id: `t${amount}${more.date || ''}`, type: 'expense', name: 'x', category: 'Food', amount, date: today, ...more });

describe('today’s limit', () => {
  it('does not shrink as you spend today, so the money is counted once', () => {
    const start = todayLimit(base(), { today });
    expect(start).toBeGreaterThan(0);
    expect(todayLimit(base([spend(40)]), { today })).toBe(start);
  });

  it('holds for a connected bank whose balance already dropped', () => {
    const bank = (available, tx) => base(tx, {
      settings: {}, bankLinks: [{ accounts: [{ id: 'a', type: 'depository', subtype: 'checking', available, balance: available }] }],
    });
    const start = todayLimit(bank(700, []), { today });
    expect(todayLimit(bank(660, [spend(40, { source: 'bank' })]), { today })).toBe(start);
  });
});

describe('daily history', () => {
  it('leaves bills, debt payments, savings and planned purchases out of the day', () => {
    const tx = [spend(10), spend(500, { recurringId: 'r' }), spend(90, { category: 'Debt Payment' }),
      spend(30, { category: 'Savings' }), spend(25, { plannedId: 'p' })];
    expect(dailyHistory(base(tx), { today, limit: 50 }).at(-1).spent).toBe(10);
  });

  it('leaves out bank payments that were never linked to their bill or debt', () => {
    const bank = (amount, name, category, bankDetailed) => spend(amount, { name, category, source: 'bank', bank: { bankDetailed } });
    const extra = {
      recurringItems: [{ id: 'gym', name: 'City Gym', amount: 30, type: 'bill', category: 'Personal', isActive: true, nextDate: '2027-01-20', frequency: 'monthly' }],
      debts: [{ id: 'd', name: 'Store', balance: 400, minPayment: 60 }],
    };
    const not = [
      bank(90, 'App Shop', 'Subscriptions', 'ENTERTAINMENT_OTHER_ENTERTAINMENT'),
      bank(34, 'CITY GYM', 'Personal'), // the bill, with a price change
      bank(60, 'Store', 'Shopping'), // the debt's payment, filed as shopping
      bank(45, 'Phone plan', 'Shopping', 'LOAN_PAYMENTS_BNPL'),
      bank(1.2, 'Round up', 'Other', 'TRANSFER_OUT_SAVINGS'),
      bank(50, 'Online Banking transfer to SAV 0000', 'Other'),
      bank(12, 'Monthly Maintenance Fee', 'Other', 'BANK_FEES_OTHER_BANK_FEES'),
    ];
    const is = [
      bank(11, 'Cafe', 'Food', 'FOOD_AND_DRINK_COFFEE'),
      bank(22, 'Store', 'Shopping'), // shopping there, not paying its card
      bank(20, 'Payment to a friend', 'Entertainment', 'TRANSFER_OUT_TRANSFER_OUT_FROM_APPS'),
      bank(31, 'City Gym', 'Personal'),
    ];
    is[3].recurringId = ''; // you said it isn't the bill
    expect(dailyHistory(base([...not, ...is], extra), { today, limit: 50 }).at(-1).spent).toBe(84);
    expect(todaySpend(base(not, extra), { today }).spent).toBe(0);
  });

  it('does not add a credit card purchase back to the checking balance', () => {
    const at = (tx) => base(tx, {
      settings: {}, bankLinks: [{ accounts: [
        { id: 'a', type: 'depository', subtype: 'checking', available: 700, balance: 700 },
        { id: 'c', type: 'credit', subtype: 'credit card', balance: 40 }] }],
    });
    expect(todayLimit(at([spend(40, { source: 'bank', accountId: 'c' })]), { today })).toBe(todayLimit(at([]), { today }));
  });

  it('judges a past day only by the limit saved that day', () => {
    const state = base([spend(80, { date: '2026-12-05' }), spend(80, { date: '2026-12-06' })]);
    state.settings.dayLimits = { '2026-12-06': 50 };
    const [fri, sat, now] = dailyHistory(state, { today, limit: 100 });
    expect(fri).toMatchObject({ date: '2026-12-05', limit: null, over: null });
    expect(sat).toMatchObject({ limit: 50, over: true });
    expect(now).toMatchObject({ date: today, limit: 100, over: false });
  });

  it('saves a changed limit and drops old days', () => {
    expect(withDayLimit({ [today]: 40 }, today, 40.2)).toBeNull();
    expect(withDayLimit({ '2026-01-01': 9 }, today, 40)).toEqual({ [today]: 40 });
  });
});

describe('one number everywhere', () => {
  it('the limit, what is left and the coming-in preview agree', () => {
    const state = base([spend(40)]);
    const now = todaySpend(state, { today });
    expect(now).toMatchObject({ spent: 40, left: Math.round((now.limit - 40) * 100) / 100 });
    expect(now.safe.total / now.safe.days).toBeCloseTo(now.limit, 1);
    expect(safeWith(70, todaySpend, state, today).now).toBe(now.limit);
    expect(safeWith(70, todaySpend, state, today).after).toBeGreaterThan(now.limit);
  });
});
