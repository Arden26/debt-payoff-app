import { describe, it, expect } from 'vitest';
import { reducer, refreshDerived } from '../../context/FinanceContext.jsx';
import { keepKlarnaEdits, klarnaFormValues, klarnaFormResult } from '../klarna.js';
import { debtSchedule } from '../debtSchedule.js';

// Arden's case: a suggested "Klarna (4 × $321)" plan, one charge paid, $963 left.
const charge = (id, date) => ({ id, type: 'expense', name: 'KLARNA*STORE', amount: 321, date, category: 'Shopping' });
const debt = { id: 'k1', name: 'Klarna (4 × $321)', balance: 963, apr: 0, minPayment: 321, dueDay: 30, klarnaKey: 'klarna:321:2026-12-01', klarnaCadence: 'biweekly' };
const base = (txns = [charge('c1', '2026-12-01')]) => ({ debts: [debt], transactions: txns, recurringItems: [], settings: {} });
const today = new Date('2026-12-15T12:00:00');
const edit = (state, payload) => refreshDerived(reducer(state, { type: 'UPDATE_DEBT', payload }), today);

describe('editing a suggested Klarna debt', () => {
  it('keeps a new balance instead of putting it back from the charges', () => {
    const next = edit(base(), { ...debt, balance: 900 });
    expect(next.debts[0].balance).toBe(900);
    expect(next.debts[0].klarnaBase).toEqual({ balance: 900, paid: 1 });
  });

  it('still takes later charges off the balance you set', () => {
    const edited = edit(base(), { ...debt, balance: 900 });
    const later = refreshDerived({ ...edited, transactions: [...edited.transactions, charge('c2', '2026-12-15')] }, today);
    expect(later.debts[0].balance).toBe(579);
  });

  it('keeps a schedule you pick (monthly on the 20th)', () => {
    const next = edit(base(), { ...debt, dueDay: 20 });
    expect(next.debts[0].dueDay).toBe(20);
    expect(next.debts[0].scheduleSet).toBe(true);
    const s = debtSchedule(next.debts[0], next, today);
    expect(s.source).toBe('dueDay');
    expect(s.next).toBe('2027-01-20'); // December's $321 is already paid
  });

  it('shows "Every 2 weeks" in the form, and saving untouched stays automatic', () => {
    const shown = klarnaFormValues(debt, base().transactions);
    expect(shown.payFrequency).toBe('biweekly');
    expect(shown.payAmount).toBe(321);
    expect(shown.nextDue).toBe('2026-12-15');
    const saved = klarnaFormResult(debt, shown, { ...shown, name: 'Klarna – shoes', minPayment: 695.5, dueDay: null });
    const next = edit(base(), saved);
    expect(next.debts[0].name).toBe('Klarna – shoes');
    expect(next.debts[0].scheduleSet).toBeUndefined();
    expect(next.debts[0].minPayment).toBe(321);
    expect(debtSchedule(next.debts[0], next, today).source).toBe('klarna');
  });

  it('a new frequency from the form is kept', () => {
    const shown = klarnaFormValues(debt, base().transactions);
    const saved = klarnaFormResult(debt, shown, { ...shown, payFrequency: 'weekly', payAmount: 100, nextDue: '2026-12-18', minPayment: 433.33, dueDay: null });
    const next = edit(base(), saved);
    const s = debtSchedule(next.debts[0], next, today);
    expect(s.frequency).toBe('weekly');
    expect(s.amount).toBe(100);
  });

  it('leaves other debts alone', () => {
    const card = { id: 'v', name: 'Visa', balance: 500, minPayment: 25 };
    expect(keepKlarnaEdits(card, { ...card, balance: 400 }, [])).toEqual({ ...card, balance: 400 });
  });
});
