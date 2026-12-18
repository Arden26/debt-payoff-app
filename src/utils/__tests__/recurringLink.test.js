import { describe, it, expect } from 'vitest';
import { reducer, refreshDerived } from '../../context/FinanceContext.jsx';
import { matchRecurring, linkRecurringPayments, linkRecurringToDebts, autofillMatches } from '../recurringLink.js';
import { billsBetween } from '../freedom.js';
import { findMissedBills } from '../missedBills.js';

const netflix = { id: 'n', name: 'Netflix', amount: 15.49, frequency: 'monthly', nextDate: '2026-12-10', category: 'Subscriptions', type: 'subscription', isActive: true };
const carBill = { id: 'c', name: 'Car payment', amount: 300, frequency: 'monthly', nextDate: '2026-12-15', category: 'Debt Payment', type: 'bill', isActive: true };
const carLoan = { id: 'loan', name: 'Car loan', balance: 9000, apr: 7, minPayment: 300, dueDay: 15 };
const state = (extra = {}) => reducer(undefined, { type: 'HYDRATE', payload: { transactions: [], debts: [], recurringItems: [netflix], ...extra } });
const txn = (o) => ({ id: o.id || `t${Math.random()}`, type: 'expense', category: 'Subscriptions', notes: '', ...o });

describe('matching a payment to its recurring bill', () => {
  it('matches by name and a close amount, not a different amount or a one-off', () => {
    expect(matchRecurring(txn({ name: 'NETFLIX.COM 866-579', amount: 15.49 }), [netflix])?.id).toBe('n');
    expect(matchRecurring(txn({ name: 'Netflix', amount: 60 }), [netflix])).toBeNull();
    expect(matchRecurring(txn({ name: 'Groceries', amount: 15.49 }), [netflix])).toBeNull();
    expect(matchRecurring({ type: 'income', name: 'Netflix', amount: 15.49 }, [netflix])).toBeNull();
  });

  it('keeps an explicit "not this bill"', () => {
    expect(matchRecurring(txn({ name: 'Netflix', amount: 15.49, recurringId: '' }), [netflix])).toBeNull();
  });
});

describe('payments mark the bill paid (no tick needed)', () => {
  it('a bank charge for the bill moves its next date on and links the payment', () => {
    const s = linkRecurringPayments(state({ transactions: [txn({ id: 'b', name: 'NETFLIX.COM', amount: 15.49, date: '2026-12-10', source: 'bank' })] }));
    expect(s.recurringItems[0].nextDate).toBe('2027-01-10');
    expect(s.transactions[0]).toMatchObject({ recurringId: 'n', recurringDue: '2026-12-10' });
    // Safe to spend / Today no longer count it as still due.
    expect(billsBetween(s, '2026-12-11', '2026-12-31').filter((b) => b.recurringId === 'n')).toEqual([]);
  });

  it('leaves older history alone', () => {
    const s = state({ transactions: [txn({ name: 'Netflix', amount: 15.49, date: '2026-11-10' })] });
    expect(linkRecurringPayments(s)).toBe(s);
  });

  it('a bill behind on payments is caught up by the payments that did go out', () => {
    const behind = { ...netflix, nextDate: '2026-10-10' };
    const s = linkRecurringPayments(state({
      recurringItems: [behind],
      transactions: [
        txn({ name: 'Netflix', amount: 15.49, date: '2026-10-11' }),
        txn({ name: 'Netflix', amount: 15.49, date: '2026-11-10' }),
      ],
    }));
    expect(s.recurringItems[0].nextDate).toBe('2026-12-10');
    expect(findMissedBills(s, { today: '2026-12-12' })).toHaveLength(0);
  });

  it('ticked as paid and then the bank copy arrives: counted once', () => {
    let s = state();
    s = reducer(s, { type: 'MARK_RECURRING_PAID', id: 'n' });
    expect(s.recurringItems[0].nextDate).toBe('2027-01-10');
    s = reducer(s, { type: 'ADD_TRANSACTION', payload: txn({ name: 'NETFLIX.COM', amount: 15.49, date: '2026-12-11', source: 'bank' }) });
    s = refreshDerived(s);
    expect(s.recurringItems[0].nextDate).toBe('2027-01-10');
    expect(s.transactions[0]).toMatchObject({ recurringId: 'n' });
    expect(s.transactions[0].recurringDue).toBeUndefined();
  });

  it('deleting the payment makes the bill due again', () => {
    let s = refreshDerived(state({ transactions: [txn({ id: 'b', name: 'Netflix', amount: 15.49, date: '2026-12-10' })] }));
    expect(s.recurringItems[0].nextDate).toBe('2027-01-10');
    s = reducer(s, { type: 'DELETE_TRANSACTION', id: 'b' });
    expect(s.recurringItems[0].nextDate).toBe('2026-12-10');
  });

  it('picking "not a recurring payment" on a payment gives the bill its date back', () => {
    let s = refreshDerived(state({ transactions: [txn({ id: 'b', name: 'Netflix', amount: 15.49, date: '2026-12-10' })] }));
    const t = s.transactions[0];
    s = refreshDerived(reducer(s, { type: 'UPDATE_TRANSACTION', payload: { ...t, recurringId: '' } }));
    expect(s.recurringItems[0].nextDate).toBe('2026-12-10');
    expect(s.transactions[0].recurringId).toBe('');
  });

  it('picking the bill on a new payment marks it paid', () => {
    const s = reducer(state(), { type: 'ADD_TRANSACTION', payload: txn({ name: 'Streaming', amount: 15.49, date: '2026-12-09', recurringId: 'n' }) });
    expect(s.recurringItems[0].nextDate).toBe('2027-01-10');
    expect(s.transactions[0]).toMatchObject({ recurringId: 'n', recurringDue: '2026-12-10' });
  });
});

describe('a recurring bill that pays a debt', () => {
  it('a Debt Payment bill is linked to the debt its name matches, so Today counts it once', () => {
    const s = linkRecurringToDebts(state({ recurringItems: [{ ...carBill, name: 'Car loan' }], debts: [carLoan] }));
    expect(s.recurringItems[0].debtId).toBe('loan');
    const due = billsBetween(s, '2026-12-01', '2026-12-31');
    expect(due.filter((b) => b.name === 'Car loan')).toHaveLength(1);
  });

  it('keeps "pays no debt" when you said so', () => {
    const s = state({ recurringItems: [{ ...carBill, name: 'Car loan', debtId: '' }], debts: [carLoan] });
    expect(linkRecurringToDebts(s)).toBe(s);
  });

  it('paying the debt from the Debt page marks the bill paid, and the bill tick pays the debt', () => {
    let s = state({ recurringItems: [{ ...carBill, debtId: 'loan' }], debts: [carLoan] });
    s = refreshDerived(reducer(s, { type: 'MAKE_DEBT_PAYMENT', debtId: 'loan', debtName: 'Car loan', amount: 300, date: '2026-12-14' }));
    expect(s.recurringItems[0].nextDate).toBe('2027-01-15');
    expect(s.debts[0].balance).toBe(8700);

    s = reducer(s, { type: 'MARK_RECURRING_PAID', id: 'c' });
    expect(s.debts[0].balance).toBe(8400);
    expect(s.transactions[0]).toMatchObject({ debtId: 'loan', category: 'Debt Payment', recurringId: 'c' });
  });

  it('the debt form can pick the bill that pays it, and un-pick it', () => {
    let s = state({ recurringItems: [netflix, { ...carBill, debtId: '' }], debts: [carLoan] });
    s = reducer(s, { type: 'UPDATE_DEBT', payload: { ...carLoan, paidByRecurringId: 'c' } });
    expect(s.recurringItems.find((r) => r.id === 'c')).toMatchObject({ debtId: 'loan', category: 'Debt Payment' });
    expect(s.debts[0].paidByRecurringId).toBeUndefined();
    s = reducer(s, { type: 'UPDATE_DEBT', payload: { ...carLoan, paidByRecurringId: '' } });
    expect(s.recurringItems.find((r) => r.id === 'c').debtId).toBe('');
  });

  it('a new debt can be paid by an existing bill', () => {
    const s = reducer(state({ recurringItems: [carBill] }), { type: 'ADD_DEBT', payload: { ...carLoan, id: undefined, paidByRecurringId: 'c' } });
    expect(s.recurringItems[0].debtId).toBe(s.debts[0].id);
  });
});

describe('autofill while adding a transaction', () => {
  const visa = { id: 'visa', name: 'Chase Visa', balance: 3200, apr: 25, minPayment: 95 };
  const s = { recurringItems: [netflix, { ...carBill, debtId: 'loan' }, { id: 'pay', name: 'Paycheck', amount: 820, frequency: 'weekly', type: 'income', category: 'Salary', isActive: true, nextDate: '2026-12-11' }], debts: [carLoan, visa] };

  it('offers the bill whose name you start typing, with everything to fill in', () => {
    const [m] = autofillMatches(s, { name: 'netf' });
    expect(m).toMatchObject({ key: 'r:n', kind: 'bill', name: 'Netflix' });
    expect(m.fill).toEqual({ name: 'Netflix', amount: 15.49, category: 'Subscriptions', recurringId: 'n' });
  });

  it('offers a debt as a debt payment with its minimum', () => {
    const [m] = autofillMatches(s, { name: 'chase' });
    expect(m.fill).toEqual({ name: 'Debt Payment: Chase Visa', amount: 95, category: 'Debt Payment', debtId: 'visa' });
  });

  it('a debt paid by a bill is offered once, as that bill, linked to both', () => {
    const ms = autofillMatches(s, { name: 'car' });
    expect(ms.map((m) => m.key)).toEqual(['r:c']);
    expect(ms[0].fill).toMatchObject({ category: 'Debt Payment', debtId: 'loan', recurringId: 'c', amount: 300 });
  });

  it('with no name yet, matches a bill by its exact amount; income only matches income', () => {
    expect(autofillMatches(s, { amount: 15.49 }).map((m) => m.key)).toEqual(['r:n']);
    expect(autofillMatches(s, { type: 'income', name: 'pay' }).map((m) => m.key)).toEqual(['r:pay']);
    expect(autofillMatches(s, { type: 'income', name: 'netf' })).toEqual([]);
    expect(autofillMatches(s, { name: 'x' })).toEqual([]);
  });

  it('saving an autofilled bill payment marks the bill paid and pays its debt', () => {
    const [m] = autofillMatches(s, { name: 'car' });
    let st = state({ recurringItems: s.recurringItems, debts: [carLoan, visa] });
    st = reducer(st, { type: 'ADD_TRANSACTION', payload: { type: 'expense', notes: '', date: '2026-12-14', ...m.fill } });
    expect(st.recurringItems.find((r) => r.id === 'c').nextDate).toBe('2027-01-15');
    expect(st.debts.find((d) => d.id === 'loan').balance).toBe(8700);
  });
});
