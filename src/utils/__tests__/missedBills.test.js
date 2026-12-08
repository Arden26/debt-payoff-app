import { describe, it, expect } from 'vitest';
import { reducer, refreshDerived } from '../../context/FinanceContext.jsx';
import { findMissedBills, missedDates, behindOn } from '../missedBills.js';
import { billsBetween } from '../freedom.js';
import { debtPaymentSummary } from '../debtLink.js';

const TODAY = '2026-12-08';
// Rent, monthly on the 1st, last paid for May: unpaid since Jun 1 (190 days).
const rent = { id: 'r1', name: 'Rent', amount: 1000, frequency: 'monthly', nextDate: '2026-06-01', category: 'Housing', type: 'bill', isActive: true };
const hydrate = (extra = {}) => reducer(undefined, { type: 'HYDRATE', payload: { transactions: [], debts: [], recurringItems: [rent], ...extra } });
const settle = (state, as, id = 'r1', today = TODAY) => reducer(state, { type: 'SETTLE_MISSED_BILL', id, as, today });

describe('finding missed recurring payments', () => {
  it('counts every due date that passed: a monthly bill 190 days behind is 7 payments (Jun 1 to Dec 1)', () => {
    const { dates, next } = missedDates(rent, TODAY);
    expect(dates).toEqual(['2026-06-01', '2026-07-01', '2026-08-01', '2026-09-01', '2026-10-01', '2026-11-01', '2026-12-01']);
    expect(next).toBe('2027-01-01');
    const [m] = findMissedBills(hydrate(), { today: TODAY });
    expect(m).toMatchObject({ id: 'r1', count: 7, owed: 7000, since: '2026-06-01', next: '2027-01-01', debt: null, paysDebt: false });
  });

  it('gives a just-due bill a few days before calling it missed, and skips income and paused items', () => {
    const state = hydrate({ recurringItems: [
      { ...rent, nextDate: '2026-12-06' },
      { ...rent, id: 'pay', type: 'income', nextDate: '2026-01-01' },
      { ...rent, id: 'off', isActive: false, nextDate: '2026-01-01' },
    ] });
    expect(findMissedBills(state, { today: TODAY })).toEqual([]);
    expect(findMissedBills(state, { today: '2026-12-09' })).toHaveLength(1);
  });

  it('counts weekly bills by the week', () => {
    const gym = { ...rent, id: 'g', amount: 10, frequency: 'weekly', nextDate: '2026-11-10' };
    const [m] = findMissedBills(hydrate({ recurringItems: [gym] }), { today: TODAY });
    expect(m.count).toBe(4); // Nov 10, 17, 24, Dec 1 (Dec 8 is due today)
    expect(m.owed).toBe(40);
  });
});

describe('settling missed payments (confirm first)', () => {
  it('Add as debt: one interest-free debt for what is owed, and the bill is current again', () => {
    const s = settle(hydrate(), 'debt');
    expect(s.debts).toHaveLength(1);
    const d = s.debts[0];
    expect(d).toMatchObject({ name: 'Rent (missed payments)', balance: 7000, originalBalance: 7000, apr: 0, minPayment: 1000, dueDay: 1, fromRecurringId: 'r1', kind: 'loan' });
    expect(d.missedDates).toHaveLength(7);
    const r = s.recurringItems[0];
    expect(r.nextDate).toBe('2027-01-01');
    expect(r.catchUpDebtId).toBe(d.id);
    expect(s.transactions).toEqual([]); // nothing was paid
    expect(findMissedBills(s, { today: TODAY })).toEqual([]);
    const derived = refreshDerived(s, new Date(`${TODAY}T12:00:00`)); // runs after every change
    expect(derived.debtPlan.debtIds).toContain(d.id); // the payoff plan covers it
  });

  it('missing more later adds to the same debt instead of making another', () => {
    let s = settle(hydrate(), 'debt');
    const id = s.debts[0].id;
    s = settle(s, 'debt', 'r1', '2027-03-10'); // Jan, Feb, Mar missed too
    expect(s.debts).toHaveLength(1);
    expect(s.debts[0].id).toBe(id);
    expect(s.debts[0].balance).toBe(10000);
    expect(s.debts[0].missedDates).toHaveLength(10);
    expect(s.recurringItems[0].nextDate).toBe('2027-04-01');
  });

  it('I paid these: logs one payment per missed due date, linked to the bill', () => {
    const s = settle(hydrate(), 'paid');
    expect(s.transactions).toHaveLength(7);
    expect(s.transactions.every((t) => t.recurringId === 'r1' && t.amount === 1000 && t.category === 'Housing')).toBe(true);
    expect(s.transactions.map((t) => t.date).sort()[0]).toBe('2026-06-01');
    expect(s.debts).toEqual([]);
    expect(s.recurringItems[0].nextDate).toBe('2027-01-01');
  });

  it('Not owed: moves on without logging anything or adding debt', () => {
    const s = settle(hydrate(), 'skip');
    expect(s.transactions).toEqual([]);
    expect(s.debts).toEqual([]);
    expect(s.recurringItems[0].nextDate).toBe('2027-01-01');
  });

  it('a bill that pays a debt is never doubled into a new debt', () => {
    const card = { id: 'd1', name: 'Chase', balance: 900, apr: 20, minPayment: 25 };
    const state = hydrate({ debts: [card], recurringItems: [{ ...rent, debtId: 'd1', category: 'Debt Payment' }] });
    const [m] = findMissedBills(state, { today: TODAY });
    expect(m.paysDebt).toBe(true);
    expect(settle(state, 'debt')).toBe(state);
  });
});

describe('payments stay in sync between Debt and Recurring', () => {
  it('a payment from the Debt page (or Pay back on Recurring, the same action) lowers what the bill shows behind', () => {
    let s = settle(hydrate(), 'debt');
    const debt = s.debts[0];
    expect(behindOn(s, s.recurringItems[0]).owed).toBe(7000);
    s = reducer(s, { type: 'MAKE_DEBT_PAYMENT', debtId: debt.id, debtName: debt.name, amount: 1500, date: TODAY });
    expect(s.debts[0].balance).toBe(5500);
    expect(behindOn(s, s.recurringItems[0]).owed).toBe(5500);
    // Deleting the payment puts it back on both.
    s = reducer(s, { type: 'DELETE_TRANSACTION', id: s.transactions[0].id });
    expect(behindOn(s, s.recurringItems[0]).owed).toBe(7000);
  });

  it('Safe to spend counts the catch-up minimum once, not the overdue bill as well', () => {
    const before = hydrate();
    const lateBefore = billsBetween(before, TODAY, '2026-12-31').filter((b) => b.recurringId === 'r1');
    expect(lateBefore).toHaveLength(1);
    expect(lateBefore[0].late).toBe(true);

    const s = settle(before, 'debt');
    const bills = billsBetween(s, TODAY, '2027-01-02');
    expect(bills.filter((b) => b.late)).toEqual([]);
    expect(bills.filter((b) => b.recurringId === 'r1').map((b) => b.date)).toEqual(['2027-01-01']);
    expect(bills.filter((b) => b.debtId === s.debts[0].id && b.kind === 'debt').map((b) => b.date)).toEqual(['2027-01-01']);
  });

  it('a paid-back catch-up payment counts toward debt payments, and the regular bill does not', () => {
    let s = settle(hydrate(), 'debt');
    s = reducer(s, { type: 'MARK_RECURRING_PAID', id: 'r1' });
    s = reducer(s, { type: 'MAKE_DEBT_PAYMENT', debtId: s.debts[0].id, debtName: s.debts[0].name, amount: 1000, date: TODAY });
    const sum = debtPaymentSummary(s, { today: new Date(`${TODAY}T12:00:00`) });
    expect(sum.logged).toBe(true);
    expect(s.debts[0].balance).toBe(6000);
    const rentTxn = s.transactions.find((t) => t.recurringId === 'r1');
    expect(rentTxn.debtId).toBeUndefined();
  });

  it('deleting the catch-up debt unlinks the bill', () => {
    let s = settle(hydrate(), 'debt');
    s = reducer(s, { type: 'DELETE_DEBT', id: s.debts[0].id });
    expect(s.recurringItems[0].catchUpDebtId).toBeUndefined();
    expect(behindOn(s, s.recurringItems[0])).toBeNull();
  });
});
