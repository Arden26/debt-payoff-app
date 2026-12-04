/**
 * Places where two parts of the app worked the same number out differently, or counted the
 * same money twice. Each test pins one of them down.
 */
import { describe, it, expect } from 'vitest';
import { debtPaymentSummary } from '../debtLink.js';
import { simulatePayoff } from '../debtCalc.js';
import { debtBudget } from '../insights.js';
<<<<<<< HEAD
import { generatePersonalizedPlan } from '../smartStrategy.js';
import { buildSnapshot } from '../insights.js';
=======
import { analyzeFinances, generatePersonalizedPlan } from '../smartStrategy.js';
>>>>>>> origin/main
import { buildIncomePlan } from '../incomePlan.js';
import { getUpcomingReminders } from '../reminders.js';
import { incomeModeCheck } from '../incomeSource.js';
import { budgetOf } from '../../aura/model.js';
import { reducer } from '../../context/FinanceContext.jsx';
<<<<<<< HEAD
import { addDays, toISODate } from '../formatters.js';
=======
import { addDays, toISODate, monthISO } from '../formatters.js';
>>>>>>> origin/main

const pay = (over) => ({ type: 'expense', category: 'Debt Payment', name: 'x', amount: 100, ...over });

describe('debt payments: one logged payment does not zero out the other debts', () => {
  const today = new Date(2026, 11, 20);
  const card = { id: 'c', name: 'Visa', balance: 1000, minPayment: 50 };
  const loan = { id: 'l', name: 'Car loan', balance: 8000, minPayment: 250 };

  it('debts with no payment logged still count at their minimum', () => {
    const s = debtPaymentSummary({
      debts: [card, loan], settings: {},
      transactions: [pay({ id: '1', debtId: 'c', amount: 130, date: '2026-12-05' })],
    }, { today, weeks: 13 });
    expect(s.logged).toBe(true);
    expect(s.actual).toBeCloseTo((130 / 13) * (52 / 12), 6);
    expect(s.unlogged).toBe(250);
    expect(s.monthly).toBeCloseTo(s.actual + 250, 6);
    // It never drops below what's due.
    expect(s.monthly).toBeGreaterThan(s.minimums - 50);
  });

  it('a payment not linked to any debt counts toward the unlogged minimums, not on top of them', () => {
    const s = debtPaymentSummary({
      debts: [loan], settings: {},
      transactions: [pay({ id: '1', amount: 250 * 3, date: '2026-12-01' })],
    }, { today, weeks: 13 });
    const perMonth = (750 / 13) * (52 / 12);
    expect(s.unlogged).toBeCloseTo(Math.max(0, 250 - perMonth), 6);
    expect(s.monthly).toBeCloseTo(perMonth + s.unlogged, 6);
  });

  it('What you can afford uses that figure for "went to debt"', () => {
    const t = toISODate(today);
    const state = {
      debts: [card, loan], settings: {}, budgetCategories: [], recurringItems: [],
      transactions: [
        { id: 'i', type: 'income', amount: 1000, date: addDays(t, -7), name: 'Pay' },
        pay({ id: '1', debtId: 'c', amount: 50, date: addDays(t, -3) }),
      ],
    };
    const plan = buildIncomePlan(state, { today });
    expect(plan.overview.debt).toBeCloseTo(plan.paid.actual + 250, 6);
  });
});

describe('payoff simulation spends the same monthly amount that is shown', () => {
  it('caps a minimum at what is left, like debtBudget', () => {
    const debts = [
      { id: 'k', name: 'Klarna', balance: 25, minPayment: 50, apr: 0 },
      { id: 'c', name: 'Visa', balance: 1000, minPayment: 40, apr: 20 },
    ];
    const budget = debtBudget({}, debts);
    expect(budget).toBe(65);
    const sim = simulatePayoff(debts, budget, 'avalanche');
    // Month 1: Klarna's last $25 plus $40 (+ interest-free extra 0) on the Visa: total paid 65.
    const before = 25 + 1000 * (1 + 0.2 / 12);
    expect(before - sim.months[0].totalBalance).toBeCloseTo(65, 2);
  });
});

describe('What you can afford: "spare" matches "Left each month"', () => {
  it('takes what you already move to savings off the spare money', () => {
    const state = { debts: [], savingsGoals: [{ id: 'g', name: 'Fund', targetAmount: 5000, currentAmount: 0 }] };
    const plan = generatePersonalizedPlan(state, {
      avgMonthlyIncome: 3000, totalNeeds: 1500, totalWants: 500, wantsBreakdown: {}, totalSavings: 200, currentDebt: 0,
    });
    expect(plan.disposable).toBe(800); // 3000 − 1500 − 500 − 200
  });

  it('never counts a minimum above the balance left', () => {
    const state = { debts: [{ id: 'k', name: 'Klarna', balance: 25, minPayment: 50, apr: 0 }], savingsGoals: [] };
    const plan = generatePersonalizedPlan(state, { avgMonthlyIncome: 1000, totalNeeds: 0, totalWants: 0, wantsBreakdown: {} });
    expect(plan.totalMins).toBe(25);
    expect(plan.disposable).toBe(975);
  });
});

<<<<<<< HEAD
describe('AI coach numbers come from the Plan page, so bills are not counted twice', () => {
  const today = new Date(2026, 11, 20);
  const netflix = { id: 'r1', name: 'Netflix', amount: 15, frequency: 'monthly', category: 'Subscriptions', type: 'subscription', isActive: true };
  const state = {
    debts: [], settings: {}, savingsGoals: [], budgetCategories: [], recurringItems: [netflix],
    transactions: [
      { id: 'i', type: 'income', amount: 2000, date: '2026-12-01', name: 'Pay' },
      { id: 't', type: 'expense', name: 'NETFLIX.COM', amount: 15, date: '2026-12-10', category: 'Subscriptions' },
    ],
  };

  it('spending per category and money left match the Plan page', () => {
    const snap = buildSnapshot(state, today);
    const plan = buildIncomePlan(state, { today });
    expect(snap.wants.Subscriptions).toBe(Math.round(plan.byCategory.Subscriptions));
    expect(snap.income).toBe(Math.round(plan.overview.income));
    expect(snap.cashRemaining).toBe(Math.round(plan.overview.left));
  });

  it('a bill marked paid is linked to its recurring item', () => {
    const s = reducer({ transactions: [], debts: [], recurringItems: [{ ...netflix, nextDate: '2026-12-10' }], settings: {}, budgetCategories: [] },
      { type: 'MARK_RECURRING_PAID', id: 'r1' });
    expect(s.transactions[0].recurringId).toBe('r1');
=======
describe('AI coach numbers: recurring bills are not counted twice', () => {
  const now = new Date();
  const lastMonth = monthISO(new Date(now.getFullYear(), now.getMonth() - 1, 1));
  const base = { debts: [], settings: {}, savingsGoals: [] };
  const netflix = { id: 'r1', name: 'Netflix', amount: 15, frequency: 'monthly', category: 'Subscriptions', type: 'subscription', isActive: true };

  it('a bill that is already in the transactions is not added again', () => {
    const a = analyzeFinances({
      ...base, recurringItems: [netflix],
      transactions: [{ id: 't', type: 'expense', name: 'NETFLIX.COM', amount: 15, date: `${lastMonth}-10`, category: 'Subscriptions' }],
    });
    expect(a.wantsBreakdown.Subscriptions).toBeCloseTo(5, 6); // 15 over 3 months, once
  });

  it('a bill marked paid is linked to its recurring item', () => {
    const s = reducer({ transactions: [], debts: [], recurringItems: [{ ...netflix, nextDate: `${lastMonth}-10` }], settings: {}, budgetCategories: [] },
      { type: 'MARK_RECURRING_PAID', id: 'r1' });
    expect(s.transactions[0].recurringId).toBe('r1');
    const a = analyzeFinances({ ...base, recurringItems: s.recurringItems, transactions: s.transactions });
    expect(a.wantsBreakdown.Subscriptions).toBeCloseTo(5, 6);
  });

  it('a bill with no transactions yet still counts', () => {
    const a = analyzeFinances({ ...base, recurringItems: [netflix], transactions: [] });
    expect(a.wantsBreakdown.Subscriptions).toBeCloseTo(15, 6);
>>>>>>> origin/main
  });
});

describe('Budget: a payment linked to a debt counts under Debt Payment', () => {
  it('a Klarna instalment filed under Shopping is not Shopping overspending', () => {
    const now = new Date(2026, 11, 15);
    const state = {
      debts: [{ id: 'k', name: 'Klarna', balance: 50, minPayment: 50, klarnaKey: 'klarna:25:2026-12-01', klarnaCadence: 'biweekly' }],
      settings: {},
      budgetCategories: [{ name: 'Shopping', limit: 20 }, { name: 'Debt Payment', limit: 0 }],
      transactions: [{ id: 't', type: 'expense', name: 'KLARNA', category: 'Shopping', amount: 25, date: '2026-12-01', debtId: 'k' }],
    };
    const b = budgetOf(state, '2026-12', now);
    expect(b.cats.find((c) => c.name === 'Shopping').spent).toBe(0);
    expect(b.cats.find((c) => c.name === 'Debt Payment').spent).toBe(25);
    expect(b.overCats).toHaveLength(0);
  });
});

describe('Reminders: one reminder per payment', () => {
  it('a debt paid by a recurring payment is listed once, by the recurring item', () => {
    const soon = addDays(toISODate(new Date()), 2);
    const state = {
      debts: [{ id: 'd', name: 'Car loan', balance: 5000, minPayment: 250, dueDay: Number(soon.slice(8, 10)) }],
      recurringItems: [{ id: 'r', name: 'Car loan', amount: 250, nextDate: soon, isActive: true, type: 'bill', debtId: 'd' }],
      transactions: [], savingsGoals: [],
    };
    const list = getUpcomingReminders(state, { withinDays: 14 });
    expect(list.filter((r) => r.name === 'Car loan')).toHaveLength(1);
    expect(list[0].kind).toBe('bill');
  });

  it("a debt's reminder never asks for more than what's left", () => {
    const soon = addDays(toISODate(new Date()), 2);
    const state = {
      debts: [{ id: 'k', name: 'Klarna', balance: 25, minPayment: 50, dueDay: Number(soon.slice(8, 10)) }],
      recurringItems: [], transactions: [], savingsGoals: [],
    };
    expect(getUpcomingReminders(state, { withinDays: 40 })[0].amount).toBe(25);
  });
});

describe('Main income setting that leaves out most of the income', () => {
  const today = new Date(2026, 11, 20);
  const cashIn = { id: 'c', type: 'income', amount: 135, date: '2026-12-10', incomeSource: 'cash' };
  const deposit = { id: 'b', type: 'income', amount: 1800, date: '2026-12-12', source: 'bank', bankTxnId: 'x' };

  it('flags Cash when bank deposits are most of what came in', () => {
    expect(incomeModeCheck([cashIn, deposit], { incomeMode: 'cash' }, today)).toEqual({ mode: 'cash', counted: 135, leftOut: 1800 });
  });
  it('stays quiet when the setting fits, or in Both', () => {
    expect(incomeModeCheck([cashIn, { ...deposit, amount: 100 }], { incomeMode: 'cash' }, today)).toBeNull();
    expect(incomeModeCheck([cashIn, deposit], { incomeMode: 'mixed' }, today)).toBeNull();
    expect(incomeModeCheck([cashIn, deposit], { incomeMode: 'bank' }, today)).toBeNull();
  });
  it('only looks at recent income', () => {
    expect(incomeModeCheck([cashIn, { ...deposit, date: '2026-09-01' }], { incomeMode: 'cash' }, today)).toBeNull();
  });
});
