import { describe, it, expect } from 'vitest';
import {
  incomeMode, incomeSourceOf, defaultIncomeSource, findSameMoney, incomeStatus, countedIncome, untaggedIncome,
} from '../incomeSource.js';
import { incomeAverage, buildIncomePlan } from '../incomePlan.js';
import { reducer } from '../../context/FinanceContext.jsx';

const TODAY = new Date(2026, 11, 3); // Dec 3, 2026
const cash = (id, amount, date) => ({ id, type: 'income', name: 'Paycheck', amount, date, incomeSource: 'cash' });
const plaid = (id, amount, date) => ({ id, type: 'income', name: 'DEPOSIT', amount, date, source: 'bank', bankTxnId: `b-${id}` });
const csv = (id, amount, date) => ({ id, type: 'income', name: 'DEPOSIT', amount, date, importedFrom: 'csv', incomeSource: 'bank' });
const ids = (list) => list.map((t) => t.id).sort();

describe('incomeSourceOf / incomeMode', () => {
  it('reads the entry, then bank sync and CSV imports as bank, else unknown', () => {
    expect(incomeSourceOf(cash('a', 1, '2026-12-01'))).toBe('cash');
    expect(incomeSourceOf(plaid('b', 1, '2026-12-01'))).toBe('bank');
    expect(incomeSourceOf({ type: 'income', importedFrom: 'csv' })).toBe('bank');
    expect(incomeSourceOf({ type: 'income', amount: 5 })).toBe(null);
  });

  it('defaults to Both, which counts everything like before', () => {
    expect(incomeMode({})).toBe('mixed');
    expect(incomeMode({ incomeMode: 'nonsense' })).toBe('mixed');
    expect(incomeMode({ incomeMode: 'cash' })).toBe('cash');
  });

  it('preselects the main type, or the last one used with Both', () => {
    expect(defaultIncomeSource({ incomeMode: 'bank' })).toBe('bank');
    expect(defaultIncomeSource({ incomeMode: 'mixed' }, [])).toBe('cash');
    expect(defaultIncomeSource({ incomeMode: 'mixed' }, [plaid('p', 5, '2026-12-02'), { ...cash('c', 5, '2026-12-01'), incomeSource: 'bank' }])).toBe('bank');
  });
});

describe('which income counts', () => {
  const txns = [
    cash('c1', 800, '2026-11-27'),
    plaid('b1', 800, '2026-11-29'),       // the cash above, deposited
    plaid('b2', 1200, '2026-11-20'),      // something else
    { id: 'old', type: 'income', name: 'Old paycheck', amount: 500, date: '2026-11-10' }, // before the setting
    { id: 'x', type: 'expense', name: 'Rent', amount: 900, date: '2026-11-01' },
  ];

  it('Cash ignores bank deposits', () => {
    expect(ids(countedIncome(txns, { incomeMode: 'cash' }))).toEqual(['c1', 'old']);
    expect(incomeStatus(txns[1], { incomeMode: 'cash' })).toEqual({ counted: false, reason: 'mode' });
  });

  it('Bank ignores cash', () => {
    expect(ids(countedIncome(txns, { incomeMode: 'bank' }))).toEqual(['b1', 'b2', 'old']);
  });

  it('Bank counts a cash entry the bank sync matched to its deposit', () => {
    const matched = { ...cash('m', 300, '2026-11-25'), bankTxnId: 'b-m' };
    expect(incomeStatus(matched, { incomeMode: 'bank' }).counted).toBe(true);
  });

  it('Both counts both, but leaves out a deposit that looks like logged cash until answered', () => {
    const s = { incomeMode: 'mixed' };
    const pairs = findSameMoney(txns, s);
    expect(pairs).toHaveLength(1);
    expect(pairs[0].cash.id).toBe('c1');
    expect(pairs[0].bank.id).toBe('b1');
    expect(ids(countedIncome(txns, s))).toEqual(['b2', 'c1', 'old']);
  });

  it('"Same money" keeps the deposit out; "different" counts both; neither is deleted', () => {
    const s = { incomeMode: 'mixed' };
    const same = txns.map((t) => (t.id === 'b1' ? { ...t, sameAsIncomeId: 'c1' } : t));
    expect(findSameMoney(same, s)).toHaveLength(0);
    expect(ids(countedIncome(same, s))).toEqual(['b2', 'c1', 'old']);
    expect(same).toHaveLength(txns.length);

    const diff = txns.map((t) => (t.id === 'b1' ? { ...t, notSameIncome: true } : t));
    expect(findSameMoney(diff, s)).toHaveLength(0);
    expect(ids(countedIncome(diff, s))).toEqual(['b1', 'b2', 'c1', 'old']);
  });

  it('switching to Bank counts a deposit you marked as the same money', () => {
    const same = txns.map((t) => (t.id === 'b1' ? { ...t, sameAsIncomeId: 'c1' } : t));
    // In Bank the cash entry is the one left out, so the deposit counts.
    expect(incomeStatus(same[1], { incomeMode: 'bank' }).counted).toBe(true);
  });
});

describe('findSameMoney matching', () => {
  const s = { incomeMode: 'mixed' };

  it('allows a small difference in amount and up to a week later', () => {
    expect(findSameMoney([cash('c', 500, '2026-11-01'), csv('b', 495, '2026-11-08')], s)).toHaveLength(1);
    expect(findSameMoney([cash('c', 500, '2026-11-01'), csv('b', 480, '2026-11-03')], s)).toHaveLength(0); // 4% off
    expect(findSameMoney([cash('c', 500, '2026-11-01'), csv('b', 500, '2026-11-09')], s)).toHaveLength(0); // 8 days
    expect(findSameMoney([cash('c', 500, '2026-11-05'), csv('b', 500, '2026-11-03')], s)).toHaveLength(0); // before the cash
  });

  it('pairs each cash entry with one deposit', () => {
    const pairs = findSameMoney([
      cash('c', 500, '2026-11-01'),
      csv('far', 500, '2026-11-06'),
      csv('near', 500, '2026-11-02'),
    ], s);
    expect(pairs).toHaveLength(1);
    expect(pairs[0].bank.id).toBe('near');
  });

  it('only flags in Both', () => {
    const t = [cash('c', 500, '2026-11-01'), csv('b', 500, '2026-11-02')];
    expect(findSameMoney(t, { incomeMode: 'cash' })).toHaveLength(0);
    expect(findSameMoney(t, { incomeMode: 'bank' })).toHaveLength(0);
  });

  it('treats older untagged entries as cash', () => {
    const t = [{ id: 'o', type: 'income', name: 'Pay', amount: 500, date: '2026-11-01' }, csv('b', 500, '2026-11-02')];
    expect(findSameMoney(t, s)).toHaveLength(1);
    expect(ids(untaggedIncome(t))).toEqual(['o']);
  });
});

describe('the income average follows the setting', () => {
  const weeks = Array.from({ length: 13 }, (_, i) => {
    const d = new Date(2026, 11, 3 - 7 * i).toISOString().slice(0, 10);
    return [cash(`c${i}`, 700, d), plaid(`b${i}`, 300, d)];
  }).flat();

  it('Cash, Bank and Both give different weekly averages from the same data', () => {
    expect(incomeAverage(weeks, TODAY, { incomeMode: 'cash' }).weekly).toBeCloseTo(700, 6);
    expect(incomeAverage(weeks, TODAY, { incomeMode: 'bank' }).weekly).toBeCloseTo(300, 6);
    expect(incomeAverage(weeks, TODAY, { incomeMode: 'mixed' }).weekly).toBeCloseTo(1000, 6);
    expect(incomeAverage(weeks, TODAY).weekly).toBeCloseTo(1000, 6); // no setting = Both
  });

  it('What you can afford uses it', () => {
    const plan = buildIncomePlan({ transactions: weeks, debts: [], settings: { incomeMode: 'cash' } }, { today: TODAY });
    expect(plan.avg.weekly).toBeCloseTo(700, 6);
  });
});

describe('reducer', () => {
  const base = { transactions: [cash('c', 500, '2026-11-01'), plaid('b', 500, '2026-11-02')], debts: [], settings: {} };

  it('SAME_MONEY marks, flips and undoes without deleting', () => {
    let s = reducer(base, { type: 'SAME_MONEY', bankId: 'b', cashId: 'c', same: true });
    expect(s.transactions.find((t) => t.id === 'b').sameAsIncomeId).toBe('c');
    s = reducer(s, { type: 'SAME_MONEY', bankId: 'b', cashId: 'c', same: false });
    const b = s.transactions.find((t) => t.id === 'b');
    expect(b.sameAsIncomeId).toBeUndefined();
    expect(b.notSameIncome).toBe(true);
    s = reducer(s, { type: 'SAME_MONEY', bankId: 'b', same: null });
    expect(s.transactions.find((t) => t.id === 'b').notSameIncome).toBeUndefined();
    expect(s.transactions).toHaveLength(2);
  });

  it('SET_INCOME_SOURCE tags income only', () => {
    const s = reducer({ ...base, transactions: [{ id: 'o', type: 'income', amount: 5 }, { id: 'e', type: 'expense', amount: 5 }] },
      { type: 'SET_INCOME_SOURCE', ids: ['o', 'e'], source: 'bank' });
    expect(s.transactions[0].incomeSource).toBe('bank');
    expect(s.transactions[1].incomeSource).toBeUndefined();
  });

  it('CSV imports are bank deposits', () => {
    const s = reducer(base, { type: 'IMPORT_TRANSACTIONS', payload: [{ type: 'income', name: 'DEP', amount: 10, date: '2026-11-03' }] });
    expect(s.transactions[0]).toMatchObject({ importedFrom: 'csv', incomeSource: 'bank' });
  });
});
