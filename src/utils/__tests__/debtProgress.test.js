import { describe, it, expect } from 'vitest';
import { recordDebtHistory, makeDebtPlan, ensureDebtPlan, expectedOn, debtProgress, addMonths } from '../debtProgress.js';

const debts = [
  { id: 'a', name: 'Card', balance: 1000, apr: 0, minPayment: 100 },
  { id: 'b', name: 'Loan', balance: 500, apr: 0, minPayment: 50 },
];
const state = { debts, settings: { extraDebtPayment: 50, debtStrategy: 'avalanche' }, debtHistory: [] };
const day = (s) => new Date(`${s}T12:00:00`);

describe('recordDebtHistory', () => {
  it('keeps one entry per month with the latest balances', () => {
    let s = recordDebtHistory(state, day('2026-12-04'));
    expect(s.debtHistory).toEqual([{ month: '2026-12', at: '2026-12-04', total: 1500, byDebt: { a: 1000, b: 500 } }]);
    s = recordDebtHistory({ ...s, debts: [{ ...debts[0], balance: 900 }, debts[1]] }, day('2026-12-20'));
    expect(s.debtHistory).toHaveLength(1);
    expect(s.debtHistory[0].total).toBe(1400);
    s = recordDebtHistory(s, day('2027-01-02'));
    expect(s.debtHistory.map((h) => h.month)).toEqual(['2026-12', '2027-01']);
  });

  it('changes nothing when the balances are the same', () => {
    const s = recordDebtHistory(state, day('2026-12-04'));
    expect(recordDebtHistory(s, day('2026-12-05'))).toBe(s);
  });
});

describe('debt plan and progress', () => {
  const plan = makeDebtPlan(state, day('2026-12-04'));

  it('projects the plan month by month from today', () => {
    expect(plan.startTotal).toBe(1500);
    expect(plan.budget).toBe(200);
    expect(plan.points[0]).toEqual({ month: '2026-12', total: 1300 });
    expect(plan.points.at(-1).total).toBe(0);
    expect(plan.debtIds).toEqual(['a', 'b']);
  });

  it('expects a straight line within each month', () => {
    expect(expectedOn(plan, '2026-12-04')).toBe(1500);
    expect(expectedOn(plan, '2026-12-31')).toBe(1300);
    expect(expectedOn(plan, '2027-01-31')).toBe(1100);
    const mid = expectedOn(plan, '2027-01-15');
    expect(mid).toBeGreaterThan(1100);
    expect(mid).toBeLessThan(1300);
  });

  it('says on track, ahead or behind', () => {
    const at = (bal) => debtProgress({ ...state, debtPlan: plan, debts: [{ ...debts[0], balance: bal }, debts[1]] }, day('2027-01-31'));
    expect(at(600).status).toBe('on-track'); // 600 + 500 = 1100, as planned
    const ahead = at(200);
    expect(ahead.status).toBe('ahead');
    expect(ahead.diff).toBe(400);
    expect(ahead.monthsAhead).toBe(2);
    const behind = at(1000);
    expect(behind.status).toBe('behind');
    expect(behind.monthsAhead).toBeLessThan(0);
  });

  it('leaves out debts added after the plan started', () => {
    const p = debtProgress({ ...state, debtPlan: plan, debts: [...debts, { id: 'c', balance: 5000 }] }, day('2026-12-04'));
    expect(p.actual).toBe(1500);
  });

  it('charts the plan next to each month\'s actual balance', () => {
    const history = [{ month: '2026-12', total: 1250, byDebt: { a: 800, b: 450 } }];
    const p = debtProgress({ ...state, debtPlan: plan, debtHistory: history }, day('2027-01-10'));
    expect(p.chart[0]).toEqual({ month: '2026-12', plan: 1300, actual: 1250 });
    // This month's plan point is where the plan expects you today (Jan 10), like the actual one.
    expect(p.chart[1]).toEqual({ month: '2027-01', plan: p.expected, actual: 1500 });
    expect(p.expected).toBeGreaterThan(1100);
    expect(p.chart[2].actual).toBeNull();
  });

  it('makes a plan only when there are debts and a monthly amount', () => {
    expect(ensureDebtPlan({ debts: [], settings: {} })).toEqual({ debts: [], settings: {} });
    expect(ensureDebtPlan(state, day('2026-12-04')).debtPlan.startTotal).toBe(1500);
  });
});

describe('addMonths', () => {
  it('rolls over years', () => {
    expect(addMonths('2026-12', 1)).toBe('2027-01');
    expect(addMonths('2027-01', -1)).toBe('2026-12');
  });
});
