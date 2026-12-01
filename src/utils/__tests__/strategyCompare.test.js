import { describe, it, expect } from 'vitest';
import { compareStrategies, whatIfExtra, underwaterDebts } from '../strategyCompare.js';
import { simulatePayoff, STRATEGIES } from '../debtCalc.js';

const debt = (id, balance, apr, minPayment) => ({ id, name: id, balance, apr, minPayment });

describe('custom order strategy', () => {
  it('attacks debts in the order they are listed', () => {
    const debts = [debt('Family loan', 2000, 0, 50), debt('Card', 1500, 25, 40)];
    const r = simulatePayoff(debts, 400, STRATEGIES.CUSTOM);
    expect(r.debtPayoffOrder[0].name).toBe('Family loan');
    const aval = simulatePayoff(debts, 400, STRATEGIES.AVALANCHE);
    expect(aval.debtPayoffOrder[0].name).toBe('Card');
    expect(r.totalInterest).toBeGreaterThan(aval.totalInterest);
  });
});

describe('compareStrategies', () => {
  it('returns null without debts or budget', () => {
    expect(compareStrategies([], 300)).toBeNull();
    expect(compareStrategies([debt('a', 100, 10, 10)], 0)).toBeNull();
  });

  it('says the choice does not matter when every strategy picks the same order', () => {
    // smallest balance also has the highest APR → snowball and avalanche agree
    const c = compareStrategies([debt('Card', 1000, 25, 40), debt('Car', 8000, 6, 200)], 400);
    expect(c.allSame).toBe(true);
    expect(c.recommendation.kind).toBe('same');
    expect(c.rows.every((r) => r.cheapest)).toBe(true);
  });

  it('weighs avalanche savings against snowball quick wins', () => {
    const debts = [debt('Store card', 600, 12, 25), debt('Visa', 6000, 27, 150)];
    const c = compareStrategies(debts, 400);
    const aval = c.rows.find((r) => r.strategy === 'avalanche');
    const snow = c.rows.find((r) => r.strategy === 'snowball');
    expect(aval.cheapest).toBe(true);
    expect(snow.quickestWin).toBe(true);
    expect(snow.firstWin.name).toBe('Store card');
    // both finish the store card first, but avalanche sends its extra money to the Visa
    expect(aval.target).toBe('Visa');
    expect(snow.target).toBe('Store card');
    expect(c.allSame).toBe(false);
    expect(c.recommendation.interestGap).toBe(Math.round(snow.interest - aval.interest));
    expect(['avalanche', 'snowball-cheap']).toContain(c.recommendation.kind);
  });

  it('only shows one row for a single debt', () => {
    const c = compareStrategies([debt('Visa', 2000, 20, 60)], 200);
    expect(c.rows).toHaveLength(1);
  });

  it('flags budgets that never pay off', () => {
    const c = compareStrategies([debt('Visa', 20000, 30, 400)], 400);
    expect(c.rows[0].never).toBe(true);
    expect(c.recommendation.kind).toBe('never');
  });
});

describe('minimums-only baseline', () => {
  it('is flagged instead of reporting runaway "savings" when a minimum is below the interest', () => {
    const debts = [debt('Card', 9000, 29.9, 200), debt('Loan', 2000, 0, 50)];
    const r = simulatePayoff(debts, 400, STRATEGIES.AVALANCHE);
    expect(r.minimumsOnlyNeverEnds).toBe(true);
    expect(r.neverEnds).toBe(false);
    expect(compareStrategies(debts, 400).savedVsMinimums.minimumsNeverEnd).toBe(true);
  });

  it('is not flagged for ordinary debts', () => {
    const r = simulatePayoff([debt('Card', 3000, 20, 100)], 150, STRATEGIES.AVALANCHE);
    expect(r.minimumsOnlyNeverEnds).toBe(false);
    expect(r.interestSaved).toBeGreaterThan(0);
  });
});

describe('whatIfExtra', () => {
  it('more money is never slower and saves interest', () => {
    const debts = [debt('Visa', 3000, 22, 90), debt('Car', 6000, 7, 200)];
    const rows = whatIfExtra(debts, 290, 'avalanche', [50, 100, 250]);
    expect(rows.map((r) => r.extra)).toEqual([50, 100, 250]);
    expect(rows[0].monthsSaved).toBeGreaterThan(0);
    expect(rows[2].interestSaved).toBeGreaterThan(rows[0].interestSaved);
  });
});

describe('underwaterDebts', () => {
  it('finds minimums that do not cover the monthly interest', () => {
    const out = underwaterDebts([debt('Visa', 10000, 24, 150), debt('Car', 5000, 6, 200), debt('Paid', 0, 20, 10)]);
    expect(out).toEqual([{ id: 'Visa', name: 'Visa', minPayment: 150, monthlyInterest: 200 }]);
  });
});
