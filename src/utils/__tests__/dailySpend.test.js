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
