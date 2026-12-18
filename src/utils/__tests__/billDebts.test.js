import { describe, it, expect } from 'vitest';
import { reducer, refreshDerived } from '../../context/FinanceContext.jsx';
import { billShares } from '../billDebts.js';
import { debtSchedule } from '../debtSchedule.js';
import { billsBetween } from '../freedom.js';
import { recurringChecks, billDebtTotal } from '../recurringLink.js';

// One Klarna payment a month that covers three Klarna plans.
const k1 = { id: 'k1', name: 'Klarna (83.25 x 24)', balance: 1500, apr: 0, minPayment: 83.25 };
const k2 = { id: 'k2', name: 'Klarna TV', balance: 600, apr: 0, minPayment: 83.25 };
const k3 = { id: 'k3', name: 'Klarna shoes', balance: 160, apr: 0, minPayment: 79.5 };
const klarna = { id: 'kb', name: 'Klarna', amount: 246, frequency: 'monthly', nextDate: '2026-12-20', category: 'Debt Payment', type: 'bill', isActive: true, debtId: 'k1', debtIds: ['k1', 'k2', 'k3'], syncAmount: true };
const load = (extra = {}) => reducer(undefined, { type: 'HYDRATE', payload: { transactions: [], recurringItems: [klarna], debts: [k1, k2, k3], ...extra } });

describe('one bill paying several debts', () => {
  it('splits each payment by the debts’ payments, adding up to the bill', () => {
    const shares = billShares(klarna, [k1, k2, k3]);
    expect(shares.map((s) => s.debtId)).toEqual(['k1', 'k2', 'k3']);
    expect(shares.reduce((s, x) => s + x.amount, 0)).toBeCloseTo(246, 2);
    expect(shares[0].amount).toBeCloseTo(246 * (83.25 / 246), 1);
  });

  it('each debt is paid on the bill’s date with its part, and Today counts the bill once', () => {
    const s = load();
    expect(debtSchedule(k2, s, '2026-12-10')).toMatchObject({ source: 'recurring', next: '2026-12-20', amount: billShares(klarna, s.debts)[1].amount });
    const due = billsBetween(s, '2026-12-10', '2026-12-31');
    expect(due.filter((b) => b.kind === 'debt')).toHaveLength(1);
    expect(due[0]).toMatchObject({ name: 'Klarna', amount: 246, debtIds: ['k1', 'k2', 'k3'] });
  });

  it('ticking it paid logs each debt’s part and takes it off that debt', () => {
    const s = reducer(load(), { type: 'MARK_RECURRING_PAID', id: 'kb' });
    const logged = s.transactions.filter((t) => t.recurringId === 'kb');
    expect(logged.map((t) => t.debtId).sort()).toEqual(['k1', 'k2', 'k3']);
    expect(logged.reduce((sum, t) => sum + t.amount, 0)).toBeCloseTo(246, 2);
    expect(s.recurringItems[0].nextDate).toBe('2027-01-20');
  });

  it('knows what the debts owe in total', () => {
    expect(billDebtTotal(load(), klarna)).toEqual({ count: 3, owed: 2260 });
  });
});

describe('the amount stays synced, whichever side you link from', () => {
  it('follows the debts’ payments, and drops when one is paid off', () => {
    let s = refreshDerived(load({ recurringItems: [{ ...klarna, amount: 100 }] }));
    expect(s.recurringItems[0].amount).toBe(246);
    s = refreshDerived(reducer(s, { type: 'UPDATE_DEBT', payload: { ...k3, balance: 0 } }));
    expect(s.recurringItems[0].amount).toBe(166.5);
  });

  it('linking a debt from the Debt page adds it to the bill and the amount follows', () => {
    const one = { ...klarna, debtId: 'k1', debtIds: undefined, amount: 83.25, syncAmount: false };
    let s = load({ recurringItems: [one] });
    s = refreshDerived(reducer(s, { type: 'UPDATE_DEBT', payload: { ...k2, paidByRecurringId: 'kb' } }));
    expect(s.recurringItems[0]).toMatchObject({ debtIds: ['k1', 'k2'], syncAmount: true, amount: 166.5 });
    s = refreshDerived(reducer(s, { type: 'UPDATE_DEBT', payload: { ...k2, paidByRecurringId: '' } }));
    expect(s.recurringItems[0]).toMatchObject({ debtId: 'k1', debtIds: ['k1'], amount: 83.25 });
  });

  it('an amount you set yourself stays', () => {
    const s = refreshDerived(load({ recurringItems: [{ ...klarna, amount: 300, syncAmount: false }] }));
    expect(s.recurringItems[0].amount).toBe(300);
  });

  it('deleting one of its debts keeps the others linked', () => {
    const s = reducer(load(), { type: 'DELETE_DEBT', id: 'k1' });
    expect(s.recurringItems[0]).toMatchObject({ debtId: 'k2', debtIds: ['k2', 'k3'] });
  });
});

describe('bank payments that don’t match the bill', () => {
  const bank = (o) => ({ id: o.id, type: 'expense', category: 'Other', notes: '', source: 'bank', ...o });
  const netflix = { id: 'n', name: 'Netflix', amount: 15.49, frequency: 'monthly', nextDate: '2026-12-10', category: 'Subscriptions', type: 'subscription', isActive: true };
  const withNetflix = (txns) => reducer(undefined, { type: 'HYDRATE', payload: { transactions: txns, recurringItems: [netflix], debts: [] } });

  it('a little off: counted as paid, and you’re asked to check it', () => {
    const s = refreshDerived(withNetflix([bank({ id: 'b', name: 'NETFLIX.COM', amount: 16.99, date: '2026-12-10' })]));
    expect(s.recurringItems[0].nextDate).toBe('2027-01-10');
    expect(recurringChecks(s)).toMatchObject([{ linked: true, diff: 1.5 }]);
  });

  it('way off: not counted until you say; "update the bill" fixes the amount and counts it', () => {
    let s = refreshDerived(withNetflix([bank({ id: 'b', name: 'Netflix', amount: 22.99, date: '2026-12-10' })]));
    expect(s.recurringItems[0].nextDate).toBe('2026-12-10');
    expect(recurringChecks(s)).toMatchObject([{ linked: false, diff: 7.5 }]);
    s = refreshDerived(reducer(s, { type: 'RESOLVE_RECURRING_CHECK', id: 'b', as: 'fix' }));
    expect(s.recurringItems[0]).toMatchObject({ amount: 22.99, nextDate: '2027-01-10' });
    expect(recurringChecks(s)).toEqual([]);
  });

  it('"it’s right" keeps the bill’s amount; "not this bill" makes it due again', () => {
    let s = refreshDerived(withNetflix([bank({ id: 'b', name: 'NETFLIX.COM', amount: 16.99, date: '2026-12-10' })]));
    const right = refreshDerived(reducer(s, { type: 'RESOLVE_RECURRING_CHECK', id: 'b', as: 'right' }));
    expect(right.recurringItems[0]).toMatchObject({ amount: 15.49, nextDate: '2027-01-10' });
    expect(recurringChecks(right)).toEqual([]);
    s = refreshDerived(reducer(s, { type: 'RESOLVE_RECURRING_CHECK', id: 'b', as: 'not' }));
    expect(s.recurringItems[0].nextDate).toBe('2026-12-10');
    expect(s.transactions[0].recurringId).toBe('');
  });

  it('typed payments are never flagged', () => {
    const s = refreshDerived(withNetflix([{ id: 't', type: 'expense', name: 'Netflix', amount: 22.99, date: '2026-12-10', category: 'Subscriptions', notes: '' }]));
    expect(recurringChecks(s)).toEqual([]);
  });

  it('a multi-debt bill charged in parts (one Klarna charge per plan) is paid once the parts cover it', () => {
    let s = load({ transactions: [
      bank({ id: 'p1', name: 'Klarna', amount: 83.25, date: '2026-12-19' }),
      bank({ id: 'p2', name: 'Klarna', amount: 83.25, date: '2026-12-19' }),
    ] });
    s = refreshDerived(s);
    expect(s.recurringItems[0].nextDate).toBe('2026-12-20');
    expect(recurringChecks(s)).toEqual([]);
    s = refreshDerived(reducer(s, { type: 'ADD_TRANSACTION', payload: bank({ name: 'Klarna', amount: 79.5, date: '2026-12-20' }) }));
    expect(s.recurringItems[0].nextDate).toBe('2027-01-20');
  });

  it('works it out from past payments before asking: a new price updates the bill', () => {
    const s = refreshDerived(withNetflix([
      bank({ id: 'old', name: 'NETFLIX.COM', amount: 17.99, date: '2026-11-10', recurringId: 'n' }),
      bank({ id: 'b', name: 'NETFLIX.COM', amount: 17.99, date: '2026-12-10' }),
    ]));
    expect(recurringChecks(s)).toEqual([]);
    expect(s.recurringItems[0]).toMatchObject({ amount: 17.99, nextDate: '2027-01-10', priceChange: { from: 15.49, to: 17.99 } });
  });

  it('a bill that varies (power, water) is counted without asking when it’s in its usual range', () => {
    const power = { ...netflix, id: 'p', name: 'PG&E', amount: 90, category: 'Utilities', type: 'bill' };
    const s = refreshDerived(reducer(undefined, { type: 'HYDRATE', payload: { debts: [], recurringItems: [power], transactions: [
      bank({ id: 'a', name: 'PG&E', amount: 72.4, date: '2026-10-10' }),
      bank({ id: 'c', name: 'PG&E', amount: 118.2, date: '2026-11-10' }),
      bank({ id: 'b', name: 'PG&E', amount: 109.5, date: '2026-12-10' }),
    ] } }));
    expect(recurringChecks(s)).toEqual([]);
    expect(s.recurringItems[0]).toMatchObject({ amount: 90, nextDate: '2027-01-10' });
  });

  it('two Klarna plans charged together still count as parts of the bill', () => {
    let s = load({ transactions: [bank({ id: 'two', name: 'Klarna', amount: 166.5, date: '2026-12-19' })] });
    s = refreshDerived(s);
    expect(recurringChecks(s)).toEqual([]);
    expect(s.transactions[0]).toMatchObject({ recurringId: 'kb', recurringPart: true });
    s = refreshDerived(reducer(s, { type: 'ADD_TRANSACTION', payload: bank({ name: 'Klarna', amount: 79.5, date: '2026-12-20' }) }));
    expect(s.recurringItems[0].nextDate).toBe('2027-01-20');
  });

  it('only asks when nothing explains it', () => {
    const s = refreshDerived(withNetflix([
      bank({ id: 'old', name: 'NETFLIX.COM', amount: 15.49, date: '2026-11-10', recurringId: 'n' }),
      bank({ id: 'b', name: 'NETFLIX.COM', amount: 31.98, date: '2026-12-10' }),
    ]));
    expect(recurringChecks(s)).toMatchObject([{ linked: false }]);
  });
});

