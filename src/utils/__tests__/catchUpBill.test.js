import { describe, it, expect } from 'vitest';
import { reducer, refreshDerived } from '../../context/FinanceContext.jsx';
import { unpaidMissed, monthsLabel, earlierMissedChoices } from '../missedBills.js';
import { listBills, markBillPaid } from '../../../workers/mcp/src/finance.js';

const today = new Date('2026-12-26T12:00:00Z');
const months = ['06', '07', '08', '09', '10', '11', '12'];
const base = (bill = {}) => ({
  settings: {},
  recurringItems: [{ id: 'b', name: 'Academy', type: 'subscription', category: 'Education', amount: 100, frequency: 'monthly', nextDate: '2027-01-01', isActive: true, catchUpDebtId: 'd', ...bill }],
  debts: [{ id: 'd', name: 'Academy (missed payments)', balance: 700, originalBalance: 700, apr: 0, minPayment: 100, dueDay: 1, kind: 'loan', fromRecurringId: 'b', missedDates: months.map((m) => `2026-${m}-01`) }],
  transactions: [{ id: 'may', type: 'expense', name: 'Academy', amount: 100, date: '2026-05-27', category: 'Education', recurringId: 'b', recurringDue: '2026-05-01' }],
});
const bill = (s) => s.recurringItems[0];
const pay = (s, over) => refreshDerived(reducer(s, { type: 'ADD_TRANSACTION', payload: { type: 'expense', amount: 100, date: '2026-12-28', category: 'Education', name: 'Academy', ...over } }), today);

describe('a bill and its own missed payments', () => {
  it('counts the payments still missed, oldest paid first', () => {
    let s = base();
    expect(unpaidMissed(s, bill(s))).toMatchObject({ count: 7, owed: 700, each: 100, partial: false });
    s = reducer(s, { type: 'MAKE_DEBT_PAYMENT', debtId: 'd', debtName: 'Academy (missed payments)', amount: 150, date: '2026-12-26' });
    expect(unpaidMissed(s, bill(s))).toMatchObject({ count: 6, owed: 550, partial: true });
    expect(monthsLabel(unpaidMissed(s, bill(s)).dates)).toBe('Jul – Dec');
  });

  it('unlinks a bill that paid its own missed payments, keeping the balance', () => {
    const s = refreshDerived(base({ debtId: 'd', debtIds: ['d'], syncAmount: true, category: 'Debt Payment' }), today);
    expect(bill(s)).toMatchObject({ debtId: '', category: 'Education', catchUpDebtId: 'd' });
    expect(s.debts[0].balance).toBe(700);
    const after = pay(s, {});
    expect(bill(after).nextDate).toBe('2027-02-01');
    expect(after.debts[0].balance).toBe(700);
  });

  it('keeps the link when you pick it again yourself', () => {
    let s = refreshDerived(base({ debtId: 'd' }), today);
    s = refreshDerived(reducer(s, { type: 'UPDATE_DEBT', payload: { ...s.debts[0], paidByRecurringId: 'b' } }), today);
    expect(bill(s)).toMatchObject({ debtId: 'd', paysOwnMissed: true });
  });

  it('never counts paying back (or its bank copy) as the upcoming month', () => {
    let s = reducer(base(), { type: 'MAKE_DEBT_PAYMENT', debtId: 'd', debtName: 'Academy (missed payments)', amount: 100, date: '2026-12-28' });
    s = refreshDerived(s, today);
    s = pay(s, { source: 'bank', name: 'Transworld Academy', date: '2026-12-29' });
    expect(bill(s).nextDate).toBe('2027-01-01');
  });

  it('recognises the bill when the bank writes the name as a plural', () => {
    expect(bill(pay(base(), { source: 'bank', name: 'Transworld Academys' })).nextDate).toBe('2027-02-01');
  });

  it('adds an earlier month only when you say so', () => {
    const s = base();
    const choices = earlierMissedChoices(s, bill(s), { today }).map((c) => c.date);
    expect(choices).toContain('2026-04-01');
    expect(choices).not.toContain('2026-05-01');
    expect(choices).not.toContain('2026-06-01');
    const after = reducer(s, { type: 'ADD_MISSED_MONTH', id: 'b', date: '2026-04-01', today });
    expect(after.debts[0]).toMatchObject({ balance: 800, originalBalance: 800 });
    expect(monthsLabel(unpaidMissed(after, bill(after)).dates)).toBe('Apr, Jun – Dec');
  });

  it('lets a connected app read the months and pay one without ticking the next bill', () => {
    const s = base();
    const listed = listBills(s, { days: 31, today: '2026-12-28' }).bills.find((b) => b.bill_id === 'bill:b');
    expect(listed.missed).toMatchObject({ count: 7, total: 700 });
    const res = markBillPaid(s, { bill_id: 'bill:b', due_date: '2026-08-01', amount: 100, paid_on: '2026-12-28' });
    expect(res.result.next_due_date).toBe('2027-01-01');
    expect(res.result.missed.months.map((m) => m.month)).toEqual(['2026-06', '2026-07', '2026-09', '2026-10', '2026-11', '2026-12']);
    expect(res.state.debts[0].balance).toBe(600);
    const old = markBillPaid(res.state, { bill_id: 'bill:b', due_date: '2026-03-01', older_month: true, amount: 100, paid_on: '2026-12-28' });
    expect(bill(old.state).nextDate).toBe('2027-01-01');
    expect(old.state.debts[0].balance).toBe(600);
  });

  it('pays January through a connected app without touching June, before anything was saved', () => {
    const stored = base({ debtId: 'd', debtIds: ['d'], category: 'Debt Payment' });
    const s = reducer(stored, { type: 'HYDRATE', payload: stored });
    const res = markBillPaid(s, { bill_id: 'bill:b', due_date: '2027-01-01', amount: 100, paid_on: '2026-12-28' });
    expect(res.result.next_due_date).toBe('2027-02-01');
    expect(res.state.debts.find((d) => d.id === 'd').balance).toBe(700);
  });

  it('uses the bank’s early charge instead of logging the payment twice', () => {
    const s = base();
    s.transactions.push({ id: 'bk', type: 'expense', name: 'Academy', amount: 100, date: '2026-12-20', category: 'Education', source: 'bank' });
    const res = markBillPaid(s, { bill_id: 'bill:b', due_date: '2027-01-01', amount: 100, paid_on: '2026-12-21' });
    expect(res.state.transactions).toHaveLength(2);
    expect(res.state.transactions.find((t) => t.id === 'bk')).toMatchObject({ recurringId: 'b', recurringDue: '2027-01-01' });
    expect(res.result.next_due_date).toBe('2027-02-01');
  });

  it('says which months are paid, so unknown ones aren’t taken as paid', () => {
    let s = base();
    s = reducer(s, { type: 'MAKE_DEBT_PAYMENT', debtId: 'd', debtName: 'x', amount: 100, date: '2026-12-26' });
    const listed = listBills(s, { days: 31, today: '2026-12-28' }).bills.find((b) => b.bill_id === 'bill:b');
    expect(listed.paid_months).toEqual(['2026-05', '2026-06']);
    const again = markBillPaid(s, { bill_id: 'bill:b', due_date: '2026-06-01', older_month: true, amount: 100, paid_on: '2026-12-28' });
    expect(again.error).toBeTruthy();
  });
});
