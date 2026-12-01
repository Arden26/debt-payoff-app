import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { analyzeFinances, generatePersonalizedPlan } from '../smartStrategy.js';

// Fixed "now": mid-June 2024 -> analyzed months are 2024-05, 2024-04, 2024-03.
beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date(2024, 5, 15, 12, 0));
});
afterEach(() => vi.useRealTimers());

const base = (over = {}) => ({
  transactions: [],
  recurringItems: [],
  debts: [],
  savingsGoals: [],
  settings: {},
  ...over,
});

describe('analyzeFinances', () => {
  it('reports no data for empty state', () => {
    const a = analyzeFinances(base());
    expect(a.hasData).toBe(false);
    expect(a.incomeSource).toBe('none');
    expect(a.monthsAnalyzed).toEqual(['2024-05', '2024-04', '2024-03']);
  });

  it('prefers settings income, converting biweekly to monthly', () => {
    const a = analyzeFinances(base({ settings: { monthlyIncome: '1200', paySchedule: 'biweekly' } }));
    expect(a.incomeSource).toBe('settings');
    expect(a.avgMonthlyIncome).toBeCloseTo(2600, 6);
    expect(a.targetNeeds).toBeCloseTo(1300, 6);
    expect(a.targetWants).toBeCloseTo(780, 6);
  });

  it('falls back to 3-month transaction average, ignoring the current month', () => {
    const tx = [
      { type: 'income', date: '2024-05-01', amount: 3000 },
      { type: 'income', date: '2024-04-01', amount: 3000 },
      { type: 'income', date: '2024-03-01', amount: 3000 },
      { type: 'income', date: '2024-06-01', amount: 99999 },
    ];
    const a = analyzeFinances(base({ transactions: tx }));
    expect(a.incomeSource).toBe('transactions');
    expect(a.avgMonthlyIncome).toBe(3000);
  });

  it('falls back to recurring income', () => {
    const a = analyzeFinances(base({
      recurringItems: [{ isActive: true, type: 'income', amount: 500, frequency: 'weekly' }],
    }));
    expect(a.incomeSource).toBe('recurring');
    expect(a.avgMonthlyIncome).toBeCloseTo((500 * 52) / 12, 6);
  });

  it('splits needs/wants and adds active recurring bills at monthly equivalent', () => {
    const tx = [
      { type: 'expense', date: '2024-05-10', amount: 900, category: 'Housing' },
      { type: 'expense', date: '2024-04-10', amount: 900, category: 'Housing' },
      { type: 'expense', date: '2024-03-10', amount: 900, category: 'Housing' },
      { type: 'expense', date: '2024-05-12', amount: 300, category: 'Entertainment' },
      { type: 'expense', date: '2024-05-13', amount: 30 },
    ];
    const recurring = [
      { isActive: true, type: 'subscription', amount: 15, frequency: 'monthly' },
      { isActive: false, type: 'subscription', amount: 500, frequency: 'monthly' },
    ];
    const a = analyzeFinances(base({ transactions: tx, recurringItems: recurring }));
    expect(a.needsBreakdown.Housing).toBe(900);
    expect(a.wantsBreakdown.Entertainment).toBe(100);
    expect(a.wantsBreakdown.Other).toBe(10);
    expect(a.wantsBreakdown.Subscriptions).toBe(15);
    expect(a.totalNeeds).toBe(900);
    expect(a.totalWants).toBe(125);
  });

  it('computes debt payment, savings average and cash remaining', () => {
    const a = analyzeFinances(base({
      settings: { monthlyIncome: '4000', extraDebtPayment: '100' },
      debts: [{ minPayment: '50' }, { minPayment: 75 }],
      transactions: [{ type: 'expense', category: 'Savings', date: '2024-05-02', amount: 300 }],
    }));
    expect(a.currentDebtPayment).toBe(225);
    expect(a.avgMonthlySavings).toBe(100);
    expect(a.cashRemaining).toBe(4000 - 225 - 100);
  });

  it('recommendations are capped, rounded to $5 and stay within 10-35% cut', () => {
    const tx = [];
    for (const c of ['Entertainment', 'Shopping', 'Personal', 'Education', 'Subscriptions', 'Other']) {
      tx.push({ type: 'expense', date: '2024-05-01', amount: 300, category: c });
    }
    const a = analyzeFinances(base({ transactions: tx, settings: { monthlyIncome: '1000' } }));
    expect(a.overWants).toBeGreaterThan(0);
    expect(a.recommendations).toHaveLength(5);
    for (const r of a.recommendations) {
      expect(r.cutPct).toBeGreaterThanOrEqual(0.1);
      expect(r.cutPct).toBeLessThanOrEqual(0.35);
      expect(r.suggestedCut % 5).toBe(0);
    }
  });
});

describe('generatePersonalizedPlan', () => {
  it('returns null without income', () => {
    expect(generatePersonalizedPlan(base())).toBeNull();
  });

  it('allocates disposable income and never overspends the pool', () => {
    const state = base({
      settings: { monthlyIncome: '5000' },
      debts: [
        { id: 'cc', name: 'Card', balance: '3000', apr: '24', minPayment: '90' },
        { id: 'car', name: 'Car', balance: '8000', apr: '5', minPayment: '250' },
      ],
      savingsGoals: [
        { id: 'g1', name: 'Trip', targetAmount: 1200, currentAmount: 0, deadline: '2024-10-15' },
      ],
    });
    const plan = generatePersonalizedPlan(state);
    expect(plan.canPlan).toBe(true);
    expect(plan.totalMins).toBe(340);
    expect(plan.disposable).toBe(5000 - 340);
    const spent = plan.allocations.reduce((s, a) => s + a.amount, 0);
    expect(spent).toBeLessThanOrEqual(plan.disposable + 1e-9);
    expect(plan.leftover).toBeCloseTo(plan.disposable - spent, 6);
    expect(plan.allocations[0]).toMatchObject({ type: 'savings', id: 'g1', urgency: 'urgent' });
    const hi = plan.allocations.find((a) => a.id === 'cc');
    expect(hi.urgency).toBe('high');
    expect(hi.monthsToPayoff).toBeGreaterThan(0);
    expect(plan.hasDebts).toBe(true);
    expect(plan.hasGoals).toBe(true);
    const months = plan.timeline.map((t) => t.months);
    expect(months).toEqual([...months].sort((a, b) => a - b));
  });

  it('allocates nothing when minimums exceed income', () => {
    const plan = generatePersonalizedPlan(base({
      settings: { monthlyIncome: '500' },
      debts: [{ id: 'd', name: 'D', balance: 5000, apr: 20, minPayment: 600 }],
    }));
    expect(plan.disposable).toBeLessThan(0);
    expect(plan.allocations).toEqual([]);
    expect(plan.leftover).toBe(0);
  });

  it('ignores paid-off debts and completed goals', () => {
    const plan = generatePersonalizedPlan(base({
      settings: { monthlyIncome: '3000' },
      debts: [{ id: 'd', name: 'D', balance: 0, apr: 20, minPayment: 50 }],
      savingsGoals: [{ id: 'g', name: 'G', targetAmount: 100, currentAmount: 100 }],
    }));
    expect(plan.hasDebts).toBe(false);
    expect(plan.hasGoals).toBe(false);
    expect(plan.allocations).toEqual([]);
  });
});
