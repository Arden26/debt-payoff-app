import { describe, it, expect } from 'vitest';
import {
  normalizeMerchant, buildMerchantMemory, recallCategory, detectRecurring,
  buildSnapshot, snapshotKey, debtBudget, payoffImpact, strategyImpact,
} from '../insights.js';

const TODAY = new Date(2026, 10, 30); // Nov 30 2026, local time

describe('normalizeMerchant', () => {
  it('strips processor prefixes, store numbers and noise words', () => {
    expect(normalizeMerchant('SQ *BLUE BOTTLE #1234 SF')).toBe('blue bottle');
    expect(normalizeMerchant('NETFLIX.COM 866-579-7172')).toBe('netflix');
    expect(normalizeMerchant('POS DEBIT Trader Joe\'s 552')).toBe("trader joe's");
  });
  it('returns empty for empty input', () => {
    expect(normalizeMerchant('')).toBe('');
    expect(normalizeMerchant(null)).toBe('');
  });
});

describe('merchant memory', () => {
  const txs = [
    { name: 'Blue Bottle #1', type: 'expense', category: 'Other', date: '2026-01-01' },
    { name: 'BLUE BOTTLE #99', type: 'expense', category: 'Food', date: '2026-02-01' },
    { name: 'Acme Payroll', type: 'income', category: 'Salary', date: '2026-02-01' },
  ];
  const memory = buildMerchantMemory(txs);
  it('recalls the latest non-Other category for the same merchant and type', () => {
    expect(recallCategory(memory, 'blue bottle #7', 'expense')).toBe('Food');
    expect(recallCategory(memory, 'Acme Payroll', 'income')).toBe('Salary');
    expect(recallCategory(memory, 'Acme Payroll', 'expense')).toBeNull();
    expect(recallCategory(memory, 'Unknown place', 'expense')).toBeNull();
  });
});

describe('detectRecurring', () => {
  const monthly = (name, amount, dates, category = 'Subscriptions') =>
    dates.map((date) => ({ type: 'expense', name, amount, date, category }));

  it('finds a steady monthly charge that is not tracked yet', () => {
    const txs = monthly('NETFLIX.COM', 15.49, ['2026-08-03', '2026-09-03', '2026-10-03', '2026-11-03']);
    const [found] = detectRecurring(txs, [], TODAY);
    expect(found).toMatchObject({ frequency: 'monthly', amount: 15.49, count: 4, nextDate: '2026-12-03' });
  });

  it('skips merchants already tracked under Recurring', () => {
    const txs = monthly('NETFLIX.COM', 15.49, ['2026-08-03', '2026-09-03', '2026-10-03']);
    expect(detectRecurring(txs, [{ name: 'Netflix' }], TODAY)).toEqual([]);
  });

  it('ignores irregular amounts and too few charges', () => {
    const irregular = [
      ...monthly('Grocer', 40, ['2026-08-03']), ...monthly('Grocer', 180, ['2026-09-03']),
      ...monthly('Grocer', 75, ['2026-10-03']), ...monthly('Grocer', 120, ['2026-11-03']),
    ];
    expect(detectRecurring(irregular, [], TODAY)).toEqual([]);
    expect(detectRecurring(monthly('Gym', 40, ['2026-10-01', '2026-11-01']), [], TODAY)).toEqual([]);
  });

  it('does not mistake regular grocery runs for a subscription', () => {
    const groceries = [
      ...monthly('Whole Foods', 400, ['2026-08-09'], 'Food'), ...monthly('Whole Foods', 430, ['2026-09-09'], 'Food'),
      ...monthly('Whole Foods', 415, ['2026-10-09'], 'Food'), ...monthly('Whole Foods', 440, ['2026-11-09'], 'Food'),
    ];
    expect(detectRecurring(groceries, [], TODAY)).toEqual([]);
    // a utility bill can vary a little and still count
    const power = [
      ...monthly('City Power', 80, ['2026-08-15'], 'Utilities'), ...monthly('City Power', 88, ['2026-09-15'], 'Utilities'),
      ...monthly('City Power', 84, ['2026-10-15'], 'Utilities'), ...monthly('City Power', 79, ['2026-11-15'], 'Utilities'),
    ];
    expect(detectRecurring(power, [], TODAY)).toHaveLength(1);
  });

  it('drops charges that stopped (likely cancelled)', () => {
    const txs = monthly('Old App', 9.99, ['2026-03-01', '2026-04-01', '2026-05-01']);
    expect(detectRecurring(txs, [], TODAY)).toEqual([]);
  });
});

describe('debtBudget', () => {
  it('is minimum payments plus extra, ignoring paid-off debts — not income', () => {
    const debts = [{ balance: 1000, minPayment: 50 }, { balance: 0, minPayment: 80 }, { balance: 500, minPayment: 25 }];
    expect(debtBudget({ monthlyIncome: 4000, extraDebtPayment: 100 }, debts)).toBe(175);
  });
});

describe('impact math', () => {
  const debts = [
    { id: 'a', name: 'Card', balance: 3000, apr: 24, minPayment: 90 },
    { id: 'b', name: 'Loan', balance: 1500, apr: 6, minPayment: 60 },
  ];
  it('more money toward debt saves months and interest', () => {
    const impact = payoffImpact(debts, 150, 'avalanche', 100);
    expect(impact.monthsSaved).toBeGreaterThan(0);
    expect(impact.interestSaved).toBeGreaterThan(0);
  });
  it('avalanche never costs more interest than snowball', () => {
    expect(strategyImpact(debts, 250, 'snowball', 'avalanche').interestSaved).toBeGreaterThanOrEqual(0);
  });
});

describe('buildSnapshot', () => {
  const state = {
    transactions: [
      { type: 'expense', name: 'Rent', amount: 1500, date: '2026-10-01', category: 'Housing' },
      { type: 'expense', name: 'Uber Eats 123', amount: 60, date: '2026-11-02', category: 'Food', notes: 'secret note' },
      { type: 'income', name: 'Payroll', amount: 4000, date: '2026-10-01', category: 'Salary' },
    ],
    recurringItems: [{ name: 'Spotify', amount: 11.99, frequency: 'monthly', isActive: true, type: 'subscription' }],
    debts: [{ name: 'Visa', balance: '2800', apr: '22.9', minPayment: '85' }, { name: 'Paid', balance: 0, apr: 5, minPayment: 10 }],
    savingsGoals: [],
    settings: { extraDebtPayment: 100, debtStrategy: 'snowball' },
  };
  const snap = buildSnapshot(state, TODAY);

  it('summarises without raw transactions, dates or notes', () => {
    const text = JSON.stringify(snap);
    expect(text).not.toContain('secret note');
    expect(text).not.toContain('2026-');
    expect(snap.debts).toEqual([{ name: 'Visa', balance: 2800, apr: 22.9, minPayment: 85 }]);
    expect(snap.recurring).toContainEqual({ name: 'Spotify', monthly: 12, tracked: true });
    expect(snap.strategy).toBe('snowball');
  });

  it('has a stable key that ignores small changes', () => {
    const nudged = { ...snap, cashRemaining: snap.cashRemaining + 3 };
    expect(snapshotKey(nudged)).toBe(snapshotKey(snap));
    expect(snapshotKey({ ...snap, cashRemaining: snap.cashRemaining + 500 })).not.toBe(snapshotKey(snap));
  });
});
