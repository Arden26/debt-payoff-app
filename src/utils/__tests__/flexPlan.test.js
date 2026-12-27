import { describe, it, expect } from 'vitest';
import { buildIncomePlan, splitPaycheck } from '../incomePlan.js';
import { safeToSpend, earnedBeforePayday, nextPayday } from '../freedom.js';
import { goodWeek, carryOver, allocate, TREAT_MAX } from '../flexPlan.js';
import { addDays } from '../formatters.js';

const T = '2026-12-10';
const TODAY = new Date(2026, 11, 10);
const pay = (weekly, over = {}) => Array.from({ length: 13 }, (_, i) => ({ id: `p${i}`, type: 'income', name: 'Tips', category: 'Other', incomeSource: 'cash', amount: over[i] ?? weekly, date: addDays(T, -7 * i) }));
const bill = (id, name, amount, more = {}) => ({ id, name, amount, type: 'bill', category: 'Other', frequency: 'monthly', nextDate: '2027-01-01', isActive: true, ...more });
const make = (weekly, { over, ...more } = {}) => ({
  transactions: pay(weekly, over),
  recurringItems: [bill('rent', 'Rent', 866.67), bill('tv', 'Streaming', 86.67, { type: 'subscription', category: 'Subscriptions' })],
  debts: [{ id: 'd', name: 'Card', balance: 2000, apr: 20, minPayment: 260, dueDay: 20 }],
  settings: { incomeMode: 'cash', planChoice: 'suggested', essentialsPerDay: 15 },
  ...more,
});
const plan = (s) => buildIncomePlan(s, { today: TODAY });
const part = (p, id) => p.week.parts.find((x) => x.id === id);

// A week: rent 200, streaming 20, food 105, minimums 60. Must-pays: 365.
describe('Flexible plan', () => {
  it('is suggested once there are recurring bills, and covers them, food and minimums first', () => {
    const p = plan(make(420));
    expect(p.recommendedId).toBe('flex');
    expect(p.planWeekly).toBeCloseTo(420, 6);
    expect(part(p, 'bills').amount).toBeGreaterThanOrEqual(215);
    expect(part(p, 'everyday').amount).toBeGreaterThanOrEqual(105);
    expect(part(p, 'debt').required).toBe(60);
    expect(part(p, 'shopping').amount).toBeGreaterThan(0);
    expect(part(p, 'savings').amount).toBeGreaterThan(0);
    expect(p.week.parts.reduce((s, x) => s + x.amount, 0) + p.week.leftover).toBeCloseTo(420, 6);
  });

  it('falls back to a fixed breakdown without bills', () => {
    const p = plan(make(420, { recurringItems: [] }));
    expect(p.flex).toBeNull();
    expect(p.recommendedId).not.toBe('flex');
  });

  it('gives less to shopping and savings after slow weeks, more after good ones, and says why', () => {
    const slow = plan(make(500, { over: { 0: 200, 1: 200 } }));
    const good = plan(make(500, { over: { 0: 900, 1: 900 } }));
    expect(slow.flex.week.shopping).toBeLessThan(slow.flex.usual.shopping);
    expect(good.flex.week.shopping).toBeGreaterThan(good.flex.usual.shopping);
    expect(slow.flex.reasons[0]).toMatch(/less than your usual/);
    expect(good.flex.reasons[0]).toMatch(/more than your usual/);
    // Must-pays don't move.
    expect(slow.flex.week.required).toBeCloseTo(60, 6);
    expect(slow.flex.week.firm).toBeCloseTo(200, 1);
  });

  it('doesn’t call it a slow stretch when a payday isn’t logged yet', () => {
    const s = make(430, { over: { 0: 200, 1: 200 } });
    s.recurringItems.push({ id: 'job', type: 'income', name: 'Job', amount: 600, frequency: 'biweekly', nextDate: addDays(T, -3), isActive: true });
    const p = plan(s);
    expect(p.planWeekly).toBeCloseTo(p.avg.weekly, 6);
    expect(p.flex.reasons[0]).toMatch(/isn’t logged yet/);
  });

  it('protects food, bills and minimums when income can’t cover everything', () => {
    const p = plan(make(300));
    expect(part(p, 'shopping').amount).toBe(0);
    expect(part(p, 'savings').amount).toBe(0);
    expect(p.flex.week.everyday).toBeCloseTo(105, 6);
    expect(p.flex.short).toBeCloseTo(65, 0);
    expect(p.flex.reasons.join(' ')).toMatch(/more than comes in/);
  });

  it('names a bill you’re months behind on instead of pretending it’s covered', () => {
    const missed = ['2026-08-01', '2026-09-01', '2026-10-01', '2026-11-01'];
    const s = make(400);
    s.recurringItems.push(bill('school', 'School', 400, { catchUpDebtId: 'c' }));
    s.debts.push({ id: 'c', name: 'School (missed payments)', balance: 1600, originalBalance: 1600, apr: 0, minPayment: 400, dueDay: 1, missedDates: missed, fromRecurringId: 'school' });
    const p = plan(s);
    expect(part(p, 'debt').required).toBe(60);
    expect(p.flex.uncovered.map((u) => u.name)).toContain('School');
    expect([...p.flex.waiting].sort()).toEqual(['c', 'school']);
    const safe = safeToSpend({ ...s, settings: { ...s.settings, onHand: { amount: 3000, at: T } } }, { today: T, payday: { date: '2027-01-05', days: 26, amount: 400, cadence: { days: 30, label: 'monthly' } } });
    expect(safe.waiting.map((b) => b.name).sort()).toEqual(['School', 'School (missed payments)']);
    expect(safe.bills.map((b) => b.name)).not.toContain('School');
    // Rent you're behind on is never put off.
    s.recurringItems.at(-1).name = 'Rent for the shop';
    expect(plan(s).flex.waiting.size).toBe(0);
  });

  it('never hands out more than comes in', () => {
    const needs = plan(make(400)).flex.needs;
    for (const income of [0, 50, 200, 365, 400, 800, 3000]) {
      const a = allocate(income, needs);
      expect(a.bills + a.everyday + a.shopping + a.savings + a.debt).toBeCloseTo(income, 6);
    }
  });

  it('splits any paycheck the same way', () => {
    const p = plan(make(420));
    expect(splitPaycheck(420, p.plan.shares, p).parts).toEqual(p.week.parts);
    expect(splitPaycheck(100, p.plan.shares, p).parts.reduce((s, x) => s + x.amount, 0)).toBe(100);
  });
});

describe('spending a bit more', () => {
  const avg = { weeks: 13, weekly: 500, weekTotals: [500, 700] };
  it('gives a fifth of a good week’s extra once bills due soon are covered', () => {
    expect(goodWeek(avg, { cash: 900, billsSoon: 800 }).amount).toBe(40);
    expect(goodWeek(avg, { cash: 700, billsSoon: 800 })).toMatchObject({ amount: 0, would: 40, needs: 'bills' });
    expect(goodWeek({ ...avg, weekTotals: [400] }, { cash: 900 }).needs).toBe('income');
    expect(goodWeek({ ...avg, weekTotals: [5000] }, { cash: 900 }).amount).toBe(TREAT_MAX);
  });
  it('carries what was left over, up to the limit, and only when spending is logged', () => {
    expect(carryOver(120, 90)).toBe(30);
    expect(carryOver(120, 130)).toBe(0);
    expect(carryOver(500, 10)).toBe(TREAT_MAX);
    expect(carryOver(120, 0)).toBe(0);
  });
});

describe('tips before payday', () => {
  const job = { id: 'job', type: 'income', name: 'Job', amount: 600, frequency: 'biweekly', nextDate: addDays(T, 7), isActive: true };
  it('counts a cautious week of them, and never more than you hold today', () => {
    const s = make(420, { over: { 0: 280, 5: 100, 6: 100 } });
    s.recurringItems = [job];
    s.settings.onHand = { amount: 50, at: T };
    const p = plan(s);
    const due = nextPayday(s, { today: T, income: p });
    expect(earnedBeforePayday(s, due, p, { today: TODAY })).toBe(385); // the last four weeks' average
    const safe = safeToSpend(s, { today: T, income: p });
    expect(safe.fromMoney.lines.some((l) => l.amount === 385)).toBe(true);
    expect(safe.fromMoney.perDay).toBeLessThanOrEqual(50);
  });
  it('counts nothing when they don’t come most weeks', () => {
    const s = make(0, { over: { 1: 500, 4: 500 } });
    s.recurringItems = [job];
    const p = plan(s);
    expect(earnedBeforePayday(s, nextPayday(s, { today: T, income: p }), p, { today: TODAY })).toBe(0);
  });
});
