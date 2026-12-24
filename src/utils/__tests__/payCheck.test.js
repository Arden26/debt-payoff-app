import { describe, it, expect } from 'vitest';
import { paymentsToConfirm, isMissed } from '../payCheck.js';
import { debtSchedule, debtDueDates } from '../debtSchedule.js';
import { debtPaymentSummary } from '../debtLink.js';
import { reducer, INITIAL_STATE } from '../../context/financeState.js';

const today = new Date('2026-12-24T12:00:00');
const visa = { id: 'v', name: 'Visa', balance: 500, minPayment: 35, dueDay: 15, apr: 20 };
const state = (debt = visa, extra = {}) => ({ ...INITIAL_STATE, debts: [debt], ...extra });
const pay = (date, amount = 35, more = {}) => ({ id: `t${date}`, name: 'Visa', type: 'expense', category: 'Debt Payment', debtId: 'v', amount, date, ...more });
const answer = (s, a) => reducer(s, { type: 'CONFIRM_DEBT_DUE', debtId: 'v', due: '2026-12-15', amount: 35, answer: a });

describe('which payments to ask about', () => {
  it('asks about a passed due date with nothing logged', () => {
    expect(paymentsToConfirm(state(), today)).toEqual([{ debtId: 'v', name: 'Visa', amount: 35, due: '2026-12-15', canLog: true }]);
  });

  it('does not ask when it is paid, early, too fresh, newly added, or handled elsewhere', () => {
    expect(paymentsToConfirm(state(visa, { transactions: [pay('2026-12-10')] }), today)).toEqual([]);
    expect(paymentsToConfirm(state(visa, { transactions: [pay('2026-12-16', 35, { debtId: undefined, name: 'ACH' })] }), today)).toEqual([]);
    expect(paymentsToConfirm(state({ ...visa, dueDay: 23 }, { transactions: [pay('2026-11-23')] }), today)).toEqual([]);
    expect(paymentsToConfirm(state({ ...visa, createdAt: '2026-12-20' }), today)).toEqual([]);
    expect(paymentsToConfirm(state({ ...visa, klarnaKey: 'k' }), today)).toEqual([]);
    expect(paymentsToConfirm(state(visa, { recurringItems: [{ id: 'r', isActive: true, debtId: 'v', amount: 35, nextDate: '2027-01-15' }] }), today)).toEqual([]);
  });

  it('does not offer to log for a balance that comes from the bank', () => {
    expect(paymentsToConfirm(state({ ...visa, bankAccountId: 'a' }), today)[0].canLog).toBe(false);
  });
});

describe('the answers', () => {
  it('logging takes it off the balance and stops asking', () => {
    const s = answer(state(), 'log');
    expect(s.debts[0].balance).toBe(465);
    expect(s.transactions[0]).toMatchObject({ amount: 35, date: '2026-12-15', debtId: 'v' });
    expect(paymentsToConfirm(s, today)).toEqual([]);
  });

  it('“already right” changes no money', () => {
    const s = answer(state(), 'counted');
    expect(s.debts[0].balance).toBe(500);
    expect(s.transactions).toEqual([]);
    expect(paymentsToConfirm(s, today)).toEqual([]);
  });

  it('a missed one shows as late, is not counted as paid, and clears once paid', () => {
    const s = answer(state(), 'missed');
    expect(paymentsToConfirm(s, today)).toEqual([]);
    expect(debtSchedule(s.debts[0], s, today)).toMatchObject({ late: true, dueDate: '2026-12-15' });
    expect(debtDueDates(s.debts[0], s, '2026-12-24', '2027-01-20').map((d) => [d.date, Boolean(d.late)]))
      .toEqual([['2026-12-24', true], ['2027-01-15', false]]);
    expect(debtPaymentSummary(s, { today }).unlogged).toBe(0);
    expect(debtPaymentSummary(state(), { today }).unlogged).toBe(35);
    const paid = { ...s, transactions: [pay('2026-12-24')] };
    expect(isMissed(paid.debts[0], paid.transactions)).toBe(false);
  });
});
