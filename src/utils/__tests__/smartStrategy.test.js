import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { generatePersonalizedPlan, planOverride } from '../smartStrategy.js';
import { buildIncomePlan } from '../incomePlan.js';

// Fixed "now": mid-June 2024.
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

describe('generatePersonalizedPlan', () => {
  it('returns null without income', () => {
    expect(generatePersonalizedPlan(base())).toBeNull();
  });

  it('allocates disposable income and never overspends the pool', () => {
    const state = base({
      debts: [
        { id: 'cc', name: 'Card', balance: '3000', apr: '24', minPayment: '90' },
        { id: 'car', name: 'Car', balance: '8000', apr: '5', minPayment: '250' },
      ],
      savingsGoals: [
        { id: 'g1', name: 'Trip', targetAmount: 1200, currentAmount: 0, deadline: '2024-10-15' },
      ],
    });
    const plan = generatePersonalizedPlan(state, { avgMonthlyIncome: 5000, totalNeeds: 0, totalWants: 0, wantsBreakdown: {} });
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
      debts: [{ id: 'd', name: 'D', balance: 5000, apr: 20, minPayment: 600 }],
    }), { avgMonthlyIncome: 500, totalNeeds: 0, totalWants: 0, wantsBreakdown: {} });
    expect(plan.disposable).toBeLessThan(0);
    expect(plan.allocations).toEqual([]);
    expect(plan.leftover).toBe(0);
  });

  it('ignores paid-off debts and completed goals', () => {
    const plan = generatePersonalizedPlan(base({
      debts: [{ id: 'd', name: 'D', balance: 0, apr: 20, minPayment: 50 }],
      savingsGoals: [{ id: 'g', name: 'G', targetAmount: 100, currentAmount: 100 }],
    }), { avgMonthlyIncome: 3000, totalNeeds: 0, totalWants: 0, wantsBreakdown: {} });
    expect(plan.hasDebts).toBe(false);
    expect(plan.hasGoals).toBe(false);
    expect(plan.allocations).toEqual([]);
  });
});

describe('planOverride: What to do next works from the Plan page numbers', () => {
  it('is null until income is logged, and the typed income is no longer used', () => {
    expect(planOverride(buildIncomePlan(base({ settings: { monthlyIncome: '5000' } })))).toBeNull();
    expect(generatePersonalizedPlan(base({ settings: { monthlyIncome: '5000' } }))).toBeNull();
  });

  it('spare money is the Plan page\'s "Left each month" when payments cover the minimums', () => {
    const state = base({
      transactions: [
        { id: 'i1', type: 'income', amount: 1000, date: '2024-06-14', name: 'Pay' },
        { id: 'i2', type: 'income', amount: 1000, date: '2024-06-07', name: 'Pay' },
        { id: 'r', type: 'expense', amount: 600, date: '2024-06-10', name: 'Rent', category: 'Housing' },
        { id: 'f', type: 'expense', amount: 100, date: '2024-06-11', name: 'Food', category: 'Food' },
        { id: 's', type: 'expense', amount: 50, date: '2024-06-12', name: 'To savings', category: 'Savings' },
      ],
    });
    const p = buildIncomePlan(state, { today: new Date(2024, 5, 15) });
    const plan = generatePersonalizedPlan(state, planOverride(p));
    expect(plan.disposable).toBeCloseTo(p.overview.left, 6);
  });
});
