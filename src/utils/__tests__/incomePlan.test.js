import { describe, it, expect } from 'vitest';
import { incomeAverage, debtHealth, incomeSteadiness, spendingAverage, recommendPlan, buildIncomePlan, splitPaycheck } from '../incomePlan.js';
import { addDays } from '../formatters.js';

const TODAY = new Date(2026, 11, 3); // Dec 3, 2026
const END = '2026-12-03';
const weekly = (n, amount, from = END) =>
  Array.from({ length: n }, (_, i) => ({ type: 'income', amount, date: addDays(from, -7 * i) }));

describe('incomeAverage', () => {
  it('averages 13 weeks of weekly income and turns it into a month', () => {
    const r = incomeAverage(weekly(20, 800), TODAY);
    expect(r.weeks).toBe(13);
    expect(r.entries).toBe(13);
    expect(r.weekly).toBe(800);
    expect(r.monthly).toBeCloseTo((800 * 52) / 12, 6);
    expect(r.partial).toBe(false);
  });

  it('uses only the weeks there are when less than 3 months is logged', () => {
    const r = incomeAverage(weekly(4, 600), TODAY);
    expect(r.weeks).toBe(4);
    expect(r.weekly).toBe(600);
    expect(r.partial).toBe(true);
  });

  it('counts weeks with no income logged as zero', () => {
    // 13 weeks of history, but only 6 paychecks in the window.
    const tx = [...weekly(6, 1000), { type: 'income', amount: 1000, date: addDays(END, -200) }];
    const r = incomeAverage(tx, TODAY);
    expect(r.weeks).toBe(13);
    expect(r.weekly).toBeCloseTo(6000 / 13, 6);
  });

  it('ignores expenses, future dates and empty history', () => {
    expect(incomeAverage([], TODAY).monthly).toBe(0);
    const tx = [
      ...weekly(13, 500),
      { type: 'expense', amount: 9999, date: END },
      { type: 'income', amount: 9999, date: addDays(END, 3) },
    ];
    expect(incomeAverage(tx, TODAY).weekly).toBe(500);
  });
});

describe('debtHealth', () => {
  const debts = [
    { balance: 3000, minPayment: 100 },
    { balance: 2000, minPayment: 80 },
    { balance: 0, minPayment: 50 }, // paid off: not counted
  ];

  it('compares payments and balances with the 20/10 guidelines', () => {
    const h = debtHealth(4000, debts, { extraDebtPayment: 70 });
    expect(h.payments).toBe(250);
    expect(h.maxPayments).toBe(400);
    expect(h.paymentsOk).toBe(true);
    expect(h.balance).toBe(5000);
    expect(h.maxBalance).toBe(9600);
    expect(h.balanceOk).toBe(true);
  });

  it('flags debt above the guidelines', () => {
    const h = debtHealth(1500, debts, { extraDebtPayment: 0 });
    expect(h.paymentsOk).toBe(false); // 180 > 150
    expect(h.balanceOk).toBe(false); // 5000 > 3600
  });

  it('handles no debts', () => {
    const h = debtHealth(3000, [], {});
    expect(h.hasDebts).toBe(false);
    expect(h.paymentsOk).toBe(true);
  });
});


describe('income steadiness', () => {
  it('sees steady weekly pay as steady, with no cushion', () => {
    const avg = incomeAverage(weekly(13, 800), TODAY);
    expect(avg.swing).toBe(0);
    expect(incomeSteadiness(avg)).toEqual({ label: 'steady', cushion: 0 });
  });

  it('keeps a bigger cushion when pay swings', () => {
    const tx = weekly(13, 0).map((t, i) => ({ ...t, amount: i % 2 ? 400 : 1200 }));
    const avg = incomeAverage(tx, TODAY);
    const s = incomeSteadiness(avg);
    expect(s.label).toBe('irregular');
    expect(s.cushion).toBeGreaterThan(0.2);
    expect(s.cushion).toBeLessThanOrEqual(0.3);
  });

  it('uses a set cushion when there are only a few weeks', () => {
    expect(incomeSteadiness(incomeAverage(weekly(2, 800), TODAY))).toEqual({ label: 'new', cushion: 0.1 });
  });
});

describe('spendingAverage', () => {
  it('groups spending into split categories as a monthly average', () => {
    const tx = [
      { type: 'expense', category: 'Housing', amount: 1300, date: END },
      { type: 'expense', category: 'Food', amount: 130, date: END },
      { type: 'expense', category: 'Entertainment', amount: 26, date: END },
      { type: 'expense', category: 'Debt Payment', amount: 260, date: END },
      { type: 'expense', category: 'Housing', amount: 9999, date: addDays(END, -200) }, // too old
    ];
    const s = spendingAverage(tx, 13, TODAY);
    expect(s.bills).toBeCloseTo(1300 / 3, 6);
    expect(s.everyday).toBeCloseTo(130 / 3, 6);
    expect(s.shopping).toBeCloseTo(26 / 3, 6);
    expect(s.debt).toBeCloseTo(260 / 3, 6);
  });
});

describe('recommendPlan', () => {
  const okHealth = { hasDebts: false, balanceOk: true, paymentsOk: true, highInterest: false };
  const steady = { label: 'steady', cushion: 0 };
  const spend = (bills, everyday = 0) => ({ bills, everyday, shopping: 0, debt: 0, savings: 0 });

  it('picks Ideal when bills fit and debt is healthy', () => {
    expect(recommendPlan({ planMonthly: 4000, spend: spend(1500, 400), steadiness: steady, health: okHealth }).id).toBe('ideal');
  });
  it('picks Conservative when bills are over half of income', () => {
    expect(recommendPlan({ planMonthly: 4000, spend: spend(2200), steadiness: steady, health: okHealth }).id).toBe('conservative');
  });
  it('picks Emergency when essentials take almost everything', () => {
    expect(recommendPlan({ planMonthly: 4000, spend: spend(2600, 900), steadiness: steady, health: okHealth }).id).toBe('emergency');
  });
  it('picks Reconstruction when debt is over the healthy limit', () => {
    const health = { ...okHealth, hasDebts: true, balanceOk: false, balance: 20000, maxBalance: 9000 };
    const r = recommendPlan({ planMonthly: 4000, spend: spend(1500), steadiness: steady, health });
    expect(r.id).toBe('reconstruction');
    expect(r.reason).toMatch(/\$20,000/);
  });
  it('leans Conservative when income is irregular', () => {
    expect(recommendPlan({ planMonthly: 4000, spend: spend(1500), steadiness: { label: 'irregular', cushion: 0.3 }, health: okHealth }).id).toBe('conservative');
  });
});

describe('buildIncomePlan', () => {
  it('is not ready without income', () => {
    expect(buildIncomePlan({ transactions: [], debts: [], settings: {} }, { today: TODAY }).ready).toBe(false);
  });

  it('works out a plan, amounts and reasons from the data', () => {
    const state = {
      transactions: [
        ...weekly(13, 1000),
        { type: 'expense', category: 'Housing', amount: 1500 * 3, date: END },
        { type: 'expense', category: 'Food', amount: 300 * 3, date: END },
      ],
      debts: [{ balance: 4000, minPayment: 150, apr: 12 }],
      settings: { extraDebtPayment: 0 },
    };
    const p = buildIncomePlan(state, { today: TODAY });
    expect(p.ready).toBe(true);
    expect(p.steadiness.label).toBe('steady');
    expect(p.planWeekly).toBe(1000);
    expect(p.recommendedId).toBe('ideal');
    expect(p.plan.id).toBe('ideal');
    expect(p.health.maxPayments).toBeCloseTo(433.33, 1);
    expect(p.health.paymentsOk).toBe(true);
    // The $150 minimum comes off the top, then the rest is split 50/15/10/15/10.
    expect(p.month.required).toBe(150);
    expect(p.month.parts.find((x) => x.id === 'bills').amount).toBe(2090);
    const debt = p.month.parts.find((x) => x.id === 'debt');
    expect(debt.required).toBe(150);
    expect(debt.amount).toBeGreaterThan(150);
    const total = p.month.parts.reduce((s, x) => s + x.amount, 0) + p.month.leftover;
    expect(total).toBeCloseTo(p.planMonthly, 1);
    expect(p.why.length).toBeGreaterThanOrEqual(3);
  });

  it('uses your plan when you picked one, and splits a paycheck the same way', () => {
    const state = {
      transactions: [
        ...weekly(13, 1000),
        { type: 'expense', category: 'Housing', amount: 1500 * 3, date: END },
      ],
      debts: [{ balance: 4000, minPayment: 150, apr: 12 }],
      settings: { extraDebtPayment: 0, planChoice: 'reconstruction' },
    };
    const p = buildIncomePlan(state, { today: TODAY });
    expect(p.recommendedId).not.toBe('reconstruction');
    expect(p.plan.id).toBe('reconstruction');
    // A week's pay split on its own matches the plan's weekly split.
    const week = splitPaycheck(p.planWeekly, p.plan.shares, p);
    expect(week.parts.map((x) => x.amount)).toEqual(p.week.parts.map((x) => x.amount));
    expect(week.required).toBeGreaterThan(0);
    // Without income logged it's a plain percentage split.
    const plain = splitPaycheck(1000, p.plan.shares, { ready: false });
    expect(plain.required).toBe(0);
  });

  it('caps healthy debt payments at what is left after essentials', () => {
    const state = {
      transactions: [
        ...weekly(13, 1000),
        { type: 'expense', category: 'Housing', amount: 1900 * 3, date: END },
        { type: 'expense', category: 'Food', amount: 1900 * 3, date: END },
      ],
      debts: [{ balance: 1000, minPayment: 50 }],
      settings: {},
    };
    const p = buildIncomePlan(state, { today: TODAY });
    expect(p.health.limitedByRoom).toBe(true);
    expect(p.health.maxPayments).toBeLessThan(4333.33 * 0.1);
    expect(p.recommendedId).toBe('emergency');
  });

  it('never zeroes healthy debt payments when bills leave no room, and uses one debt figure', () => {
    // Bills and day-to-day above income (like an Emergency month), with real debt payments logged.
    const state = {
      transactions: [
        ...weekly(13, 700),
        { type: 'expense', category: 'Housing', amount: 2200 * 3, date: END },
        { type: 'expense', category: 'Food', amount: 1700 * 3, date: END },
        { type: 'expense', category: 'Debt Payment', name: 'Debt Payment: Card', amount: 2100 * 3, date: END, debtId: 'c' },
      ],
      debts: [{ id: 'c', name: 'Card', balance: 5000, minPayment: 1400, apr: 25 }],
      settings: {},
    };
    const p = buildIncomePlan(state, { today: TODAY });
    expect(p.recommendedId).toBe('emergency');
    expect(p.health.maxPayments).toBeGreaterThan(0);
    expect(p.health.maxBalance).toBeGreaterThan(0);
    // "You pay" on Healthy debt matches "You spend" in the table.
    expect(p.health.payments).toBeCloseTo(p.spend.debt, 6);
    expect(p.health.logged).toBe(true);
    // Emergency has 0% for Debt, but the minimums are still planned for.
    const debt = p.month.parts.find((x) => x.id === 'debt');
    expect(debt.percent).toBe(0);
    expect(debt.amount).toBe(1400);
  });

  it('flags minimums that are more than the plan', () => {
    const state = {
      transactions: weekly(13, 100),
      debts: [{ id: 'c', name: 'Card', balance: 5000, minPayment: 900 }],
      settings: {},
    };
    const p = buildIncomePlan(state, { today: TODAY });
    expect(p.month.short).toBeGreaterThan(0);
    expect(p.month.parts.reduce((s, x) => s + x.amount, 0)).toBeLessThanOrEqual(p.planMonthly);
  });

  it('lets you look at another plan', () => {
    const state = { transactions: weekly(13, 1000), debts: [], settings: {} };
    expect(buildIncomePlan(state, { today: TODAY, planId: 'emergency' }).plan.id).toBe('emergency');
  });
});
