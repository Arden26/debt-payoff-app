import { describe, it, expect } from 'vitest';
import { categorySpending, suggestLimits, MAX_CUT } from '../limitSuggest.js';
import { DEFAULT_BUDGET_CATEGORIES } from '../categoryConfig.js';
import { reducer } from '../../context/FinanceContext.jsx';
import { addDays } from '../formatters.js';

const TODAY = new Date(2026, 11, 3); // Dec 3, 2026
const END = '2026-12-03';
const WPM = 52 / 12;

/** n weekly transactions of `amount`, newest today. */
const weekly = (n, amount, extra) =>
  Array.from({ length: n }, (_, i) => ({ type: 'expense', amount, date: addDays(END, -7 * i), ...extra }));
const income = (n, amount) =>
  Array.from({ length: n }, (_, i) => ({ type: 'income', amount, category: 'Salary', date: addDays(END, -7 * i) }));

const state = (transactions, more = {}) => ({
  transactions,
  debts: [],
  settings: { extraDebtPayment: 0, debtStrategy: 'avalanche' },
  budgetCategories: DEFAULT_BUDGET_CATEGORIES.map((c) => ({ ...c })),
  recurringItems: [],
  ...more,
});
const row = (r, name) => r.rows.find((x) => x.name === name);

describe('categorySpending', () => {
  it('averages each category per month over the window', () => {
    const s = categorySpending(weekly(13, 50, { category: 'Food', name: 'Grocer' }), TODAY);
    expect(s.weeks).toBe(13);
    expect(s.byCategory.Food.monthly).toBeCloseTo(50 * WPM, 6);
    expect(s.byCategory.Food.oneOff).toBeNull();
  });

  it('leaves a one-off big purchase out of the typical month', () => {
    const tx = [
      ...weekly(13, 10, { category: 'Shopping', name: 'Target' }),
      { type: 'expense', amount: 900, date: addDays(END, -20), category: 'Shopping', name: 'Best Buy' },
    ];
    const s = categorySpending(tx, TODAY).byCategory.Shopping;
    expect(s.oneOff.name).toBe('Best Buy');
    expect(s.typical).toBeCloseTo(10 * WPM, 6);
    expect(s.monthly).toBeGreaterThan(s.typical);
  });

  it('counts debt payments under Debt Payment', () => {
    const s = categorySpending(weekly(4, 100, { category: 'Other', debtId: 'd1' }), TODAY);
    expect(s.byCategory['Debt Payment']).toBeTruthy();
    expect(s.byCategory.Other).toBeUndefined();
  });
});

describe('suggestLimits', () => {
  it('is not ready with no spending', () => {
    expect(suggestLimits(state(income(13, 1000)), { today: TODAY }).ready).toBe(false);
  });

  it('covers bills in full and rounds up to $5', () => {
    const r = suggestLimits(state(weekly(13, 101, { category: 'Utilities', name: 'Power' })), { today: TODAY });
    const u = row(r, 'Utilities');
    expect(u.suggested % 5).toBe(0);
    expect(u.suggested).toBeGreaterThanOrEqual(101 * WPM);
    expect(u.changed).toBe(true); // current limit is 0
  });

  it('trims shopping toward the plan, by at most 25% at once', () => {
    // $1000/week income → Ideal plan; shopping far above its 10% share.
    const tx = [
      ...income(13, 1000),
      ...weekly(13, 300, { category: 'Shopping', name: 'Amazon' }),
      ...weekly(13, 100, { category: 'Housing', name: 'Rent' }),
    ];
    const r = suggestLimits(state(tx), { today: TODAY });
    const s = row(r, 'Shopping');
    expect(s.suggested).toBeLessThan(s.typical);
    expect(s.suggested).toBeGreaterThanOrEqual(Math.floor(s.typical * (1 - MAX_CUT) / 5) * 5);
    expect(s.reason).toMatch(/trims/);
    expect(r.freed).toBeGreaterThan(0);
  });

  it('keeps spending that fits the plan', () => {
    const tx = [...income(13, 2000), ...weekly(13, 20, { category: 'Entertainment', name: 'Cinema' })];
    const e = row(suggestLimits(state(tx), { today: TODAY }), 'Entertainment');
    expect(e.suggested).toBeGreaterThanOrEqual(e.typical);
    expect(e.reason).toMatch(/within your plan/);
  });

  it('does not flag a limit that already matches', () => {
    const tx = weekly(13, 100, { category: 'Housing', name: 'Rent' });
    const first = suggestLimits(state(tx), { today: TODAY });
    const s = state(tx);
    s.budgetCategories = s.budgetCategories.map((c) => (c.name === 'Housing' ? { ...c, limit: row(first, 'Housing').suggested } : c));
    expect(row(suggestLimits(s, { today: TODAY }), 'Housing').changed).toBe(false);
  });

  it('suggests at least the debt minimums, and shows what cuts do to the debt', () => {
    const tx = [
      ...income(13, 1000),
      ...weekly(13, 300, { category: 'Shopping', name: 'Amazon' }),
    ];
    const debts = [{ id: 'd1', name: 'Visa', balance: 5000, apr: 24, minPayment: 150 }];
    const r = suggestLimits(state(tx, { debts }), { today: TODAY });
    const d = row(r, 'Debt Payment');
    expect(d.suggested).toBeGreaterThanOrEqual(150);
    const tip = r.tips.find((t) => t.id === 'freed-to-debt');
    expect(tip.title).toMatch(/Visa/);
    expect(tip.body).toMatch(/sooner/);
  });

  it('points out subscriptions and frequent merchants', () => {
    const tx = [
      ...weekly(13, 25, { category: 'Food', name: 'DoorDash' }),
    ];
    const recurringItems = [
      { name: 'Netflix', amount: 15, frequency: 'monthly', type: 'subscription', isActive: true },
      { name: 'Spotify', amount: 12, frequency: 'monthly', type: 'subscription', isActive: true },
    ];
    const r = suggestLimits(state(tx, { recurringItems }), { today: TODAY });
    expect(r.tips.find((t) => t.id === 'subscriptions').title).toMatch(/2 subscriptions/);
    expect(r.tips.find((t) => t.id === 'frequent-merchant').title).toMatch(/DoorDash: 13 times/);
  });
});

describe('SET_BUDGET_LIMITS', () => {
  it('sets several limits at once and leaves the rest', () => {
    const s = state([]);
    s.budgetCategories = s.budgetCategories.map((c) => (c.name === 'Food' ? { ...c, limit: 200 } : c));
    const next = reducer(s, { type: 'SET_BUDGET_LIMITS', payload: { limits: { Housing: 1200, Shopping: 150 } } });
    const lim = Object.fromEntries(next.budgetCategories.map((c) => [c.name, c.limit]));
    expect(lim).toMatchObject({ Housing: 1200, Shopping: 150, Food: 200 });
  });
});
