import { describe, it, expect } from 'vitest';
import {
  simulatePayoff,
  aprOn,
  promoPlan,
  biweeklyToMonthly,
  calcBudgetRecommendation,
  formatMonths,
  formatCurrency,
  formatCurrencyExact,
  STRATEGIES,
} from '../debtCalc.js';

const debt = (id, balance, apr, minPayment) => ({ id, name: id, balance, apr, minPayment });

describe('simulatePayoff basics', () => {
  it('returns null for empty or unusable input', () => {
    expect(simulatePayoff([], 500, STRATEGIES.SNOWBALL)).toBeNull();
    expect(simulatePayoff(null, 500, STRATEGIES.SNOWBALL)).toBeNull();
    expect(simulatePayoff([debt('a', 0, 10, 50)], 500, STRATEGIES.SNOWBALL)).toBeNull();
    expect(simulatePayoff([debt('a', 100, 10, 0)], 0, STRATEGIES.SNOWBALL)).toBeNull();
  });

  it('keeps a debt with no minimum in the plan and pays it with the extra money', () => {
    const r = simulatePayoff([debt('a', 300, 0, 100), debt('b', 200, 22, 0)], 150, STRATEGIES.AVALANCHE);
    expect(r).not.toBeNull();
    expect(r.debtPayoffOrder.map((d) => d.id).sort()).toEqual(['a', 'b']);
    expect(r.months[0].balances.b).toBeLessThan(200);
  });

  it('zero-interest debt pays off in balance / payment months with no interest', () => {
    const r = simulatePayoff([debt('a', 1000, 0, 100)], 100, STRATEGIES.AVALANCHE);
    expect(r.payoffMonths).toBe(10);
    expect(r.totalInterest).toBe(0);
    expect(r.months).toHaveLength(10);
    expect(r.months.at(-1).totalBalance).toBe(0);
    expect(r.debtPayoffOrder).toHaveLength(1);
    expect(r.debtPayoffOrder[0].month).toBe(10);
  });

  it('accrues monthly interest at APR/12 (hand-computed $1000 @ 12%, $200/mo)', () => {
    const r = simulatePayoff([debt('a', 1000, 12, 200)], 200, STRATEGIES.SNOWBALL);
    expect(r.payoffMonths).toBe(6);
    expect(r.months[0].balances.a).toBe(810);
    expect(r.months[1].balances.a).toBe(618.1);
    expect(r.months[2].balances.a).toBe(424.28);
    expect(r.months[3].balances.a).toBe(228.52);
    expect(r.months[4].balances.a).toBe(30.81);
    expect(r.months[5].balances.a).toBe(0);
    expect(r.totalInterest).toBe(31.12);
    expect(r.debtPayoffOrder[0].totalInterest).toBe(31.12);
  });

  it('accepts string numerics (form inputs)', () => {
    const r = simulatePayoff([debt('a', '1000', '0', '100')], 100, STRATEGIES.SNOWBALL);
    expect(r.payoffMonths).toBe(10);
  });

  it('a budget below total minimums is raised to the minimums', () => {
    const r = simulatePayoff(
      [debt('a', 500, 0, 100), debt('b', 500, 0, 100)],
      50,
      STRATEGIES.SNOWBALL
    );
    expect(r.payoffMonths).toBe(5);
  });

  it('extra budget speeds payoff and saves interest vs minimum only', () => {
    const debts = [debt('a', 5000, 18, 100)];
    const minOnly = simulatePayoff(debts, 100, STRATEGIES.AVALANCHE);
    const extra = simulatePayoff(debts, 400, STRATEGIES.AVALANCHE);
    expect(extra.payoffMonths).toBeLessThan(minOnly.payoffMonths);
    expect(extra.totalInterest).toBeLessThan(minOnly.totalInterest);
    expect(extra.interestSaved).toBeGreaterThan(0);
    expect(extra.monthsSaved).toBeGreaterThan(0);
  });
});

describe('rollover after payoff', () => {
  it('freed minimum rolls into the remaining debt (snowball)', () => {
    const r = simulatePayoff(
      [debt('a', 500, 0, 100), debt('b', 1000, 0, 100)],
      300,
      STRATEGIES.SNOWBALL
    );
    const order = r.debtPayoffOrder;
    expect(order.map((d) => d.id)).toEqual(['a', 'b']);
    expect(order[0].month).toBe(3);
    // $1500 total at $300/mo = exactly 5 months
    expect(r.payoffMonths).toBe(5);
    expect(r.months[0].balances).toEqual({ a: 300, b: 900 });
    expect(r.months[2].balances).toEqual({ a: 0, b: 600 });
    expect(r.months[3].balances.b).toBe(300);
  });

  it('never applies more than the remaining balance (no negative balances)', () => {
    const r = simulatePayoff(
      [debt('a', 50, 0, 100), debt('b', 1000, 0, 100)],
      1000,
      STRATEGIES.SNOWBALL
    );
    for (const m of r.months) {
      for (const v of Object.values(m.balances)) expect(v).toBeGreaterThanOrEqual(0);
    }
    expect(r.payoffMonths).toBe(2);
  });
});

describe('strategy ordering', () => {
  const abc = [debt('small', 1000, 5, 25), debt('big', 5000, 20, 100)];

  it('snowball sends extra to the smallest balance', () => {
    const r = simulatePayoff(abc, 1000, STRATEGIES.SNOWBALL);
    expect(r.debtPayoffOrder[0].id).toBe('small');
    expect(r.months[0].balances.small).toBeLessThan(200);
    expect(r.months[0].balances.big).toBeGreaterThan(4000);
  });

  it('avalanche sends extra to the highest APR', () => {
    const r = simulatePayoff(abc, 1000, STRATEGIES.AVALANCHE);
    expect(r.months[0].balances.small).toBeGreaterThan(900);
    expect(r.months[0].balances.big).toBeLessThan(4400);
    expect(r.debtPayoffOrder[0].id).toBe('big');
  });

  it('avalanche pays less total interest than snowball when APRs and balances disagree', () => {
    const snow = simulatePayoff(abc, 400, STRATEGIES.SNOWBALL);
    const aval = simulatePayoff(abc, 400, STRATEGIES.AVALANCHE);
    expect(aval.totalInterest).toBeLessThan(snow.totalInterest);
  });

  it('hybrid weighs 60% APR rank / 40% balance rank', () => {
    // tiny balance with high-ish APR beats huge balance with marginally higher APR
    const debts = [debt('tiny', 100, 20, 10), debt('huge', 10000, 22, 100)];
    const hybrid = simulatePayoff(debts, 500, STRATEGIES.HYBRID);
    const aval = simulatePayoff(debts, 500, STRATEGIES.AVALANCHE);
    expect(hybrid.debtPayoffOrder[0].id).toBe('tiny');
    expect(aval.debtPayoffOrder[0].id).toBe('tiny'); // tiny is small enough to die from its min + 1 month anyway
    expect(hybrid.months[0].balances.huge).toBeGreaterThan(aval.months[0].balances.huge - 1);
  });

  it('hybrid prefers high APR when balances are comparable', () => {
    const debts = [debt('lo', 2000, 5, 25), debt('hi', 2000, 25, 25)];
    const r = simulatePayoff(debts, 500, STRATEGIES.HYBRID);
    expect(r.debtPayoffOrder[0].id).toBe('hi');
  });

  it('hybrid handles all-zero APR without NaN', () => {
    const r = simulatePayoff(
      [debt('a', 500, 0, 50), debt('b', 800, 0, 50)],
      300,
      STRATEGIES.HYBRID
    );
    expect(Number.isFinite(r.totalInterest)).toBe(true);
    expect(r.debtPayoffOrder[0].id).toBe('a');
  });
});

describe('non-amortizing debts', () => {
  it('minimum below monthly interest terminates at the safety cap', () => {
    // 1000 @ 36% => $30/mo interest, $10 payment: balance grows forever
    const r = simulatePayoff([debt('a', 1000, 36, 10)], 10, STRATEGIES.AVALANCHE);
    expect(r).not.toBeNull();
    expect(r.payoffMonths).toBe(600);
    expect(r.months).toHaveLength(600);
    expect(r.debtPayoffOrder).toHaveLength(0);
    expect(r.months.at(-1).totalBalance).toBeGreaterThan(1000);
    expect(Number.isFinite(r.totalInterest)).toBe(true);
  });
});

describe('utilities', () => {
  it('biweeklyToMonthly uses 26 pay periods per year', () => {
    expect(biweeklyToMonthly(1200)).toBeCloseTo(2600, 6);
    expect(biweeklyToMonthly(0)).toBe(0);
  });

  it('calcBudgetRecommendation is 50/30/20', () => {
    const r = calcBudgetRecommendation(4000);
    expect(r).toEqual({ needs: 2000, wants: 1200, debtAndSavings: 800 });
  });

  it('formatMonths', () => {
    expect(formatMonths(0)).toBe('—');
    expect(formatMonths(5)).toBe('5mo');
    expect(formatMonths(24)).toBe('2yr');
    expect(formatMonths(27)).toBe('2yr 3mo');
  });

  it('currency formatters', () => {
    expect(formatCurrency(1234.56)).toBe('$1,235');
    expect(formatCurrencyExact(1234.5)).toBe('$1,234.50');
    expect(formatCurrency(undefined)).toBe('$0');
  });
});

describe('promo rates', () => {
  const iso = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  const inMonths = (n) => { const d = new Date(); return iso(new Date(d.getFullYear(), d.getMonth() + n, 15)); };

  it('uses the promo rate until it ends, then the regular APR', () => {
    const debt = { apr: 29.99, promoApr: 0, promoEnd: '2027-05-15' };
    expect(aprOn(debt, '2027-05-15')).toBe(0);
    expect(aprOn(debt, '2027-05-16')).toBe(29.99);
    expect(aprOn({ apr: 18 }, '2027-01-01')).toBe(18);
  });

  it('charges no interest during a 0% promo', () => {
    const debts = [{ id: 'a', name: 'Card', balance: 1200, apr: 29.99, minPayment: 100, promoApr: 0, promoEnd: inMonths(24) }];
    const r = simulatePayoff(debts, 100, STRATEGIES.AVALANCHE);
    expect(r.totalInterest).toBe(0);
    expect(r.payoffMonths).toBe(12);
  });

  it('charges the regular APR once the promo is over', () => {
    const debts = [{ id: 'a', name: 'Card', balance: 1200, apr: 29.99, minPayment: 100, promoApr: 0, promoEnd: inMonths(3) }];
    const withPromo = simulatePayoff(debts, 100, STRATEGIES.AVALANCHE);
    const noPromo = simulatePayoff([{ ...debts[0], promoApr: null, promoEnd: null }], 100, STRATEGIES.AVALANCHE);
    expect(withPromo.totalInterest).toBeGreaterThan(0);
    expect(withPromo.totalInterest).toBeLessThan(noPromo.totalInterest);
  });

  it('works out the monthly payment that clears it before the promo ends', () => {
    const today = new Date(2026, 11, 4);
    const plan = promoPlan({ balance: 1200, apr: 25, promoApr: 0, promoEnd: '2027-05-15' }, today);
    expect(plan.months).toBe(6); // Dec, Jan, Feb, Mar, Apr, May
    expect(plan.perMonth).toBe(200);
    expect(plan.endingSoon).toBe(false);
    expect(promoPlan({ balance: 1, apr: 25, promoApr: 0, promoEnd: '2026-01-01' }, today)).toBeNull();
  });
});
