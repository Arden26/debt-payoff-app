import { describe, it, expect } from 'vitest';
import { billAsides } from '../billAside.js';
import { safeToSpend, buildFreedom } from '../freedom.js';
import { reducer, INITIAL_STATE } from '../../context/financeState.js';

const today = new Date('2026-12-07T12:00:00');
const rego = { id: 'rego', type: 'bill', name: 'Car registration', amount: 191, frequency: 'yearly', nextDate: '2027-04-01', isActive: true };
const debts = [{ id: 'visa', name: 'Visa', balance: 500, apr: 20, minPayment: 25, dueDay: 15 }];
const base = { ...INITIAL_STATE, debts, recurringItems: [rego], settings: { ...INITIAL_STATE.settings, onHand: { amount: 1000, at: today.toISOString() } } };
const add = (s, amount) => reducer(s, { type: 'ADD_BILL_ASIDE', billId: 'rego', amount, due: '2027-04-01' });

describe('money set aside for a later bill', () => {
  it('adds up, logs no transaction, and comes off Safe to spend once', () => {
    const s = add(add(base, 27), 30);
    expect(billAsides(s, today).rego.saved).toBe(57);
    expect(s.transactions).toEqual([]);
    const free = (x) => safeToSpend(x, { today }).fromMoney.total;
    expect(free(base) - free(s)).toBeCloseTo(57);
  });

  it('lowers the per-paycheck amount still to save', () => {
    const tip = buildFreedom(add(base, 91), { today }).payments.later.find((l) => l.billId === 'rego');
    expect(tip.saved).toBe(91);
    expect(tip.perPaycheck).toBeCloseTo(100 / tip.paychecks, 1);
  });

  it('keeps it through a nudged date, and drops it once the bill rolls on', () => {
    const s = add(base, 50);
    const moved = (nextDate) => billAsides({ ...s, recurringItems: [{ ...rego, nextDate }] }, today);
    expect(moved('2027-04-10').rego.saved).toBe(50);
    expect(moved('2028-04-01')).toEqual({});
  });

  it('can be undone', () => {
    const s = add(base, 50);
    expect(billAsides(reducer(s, { type: 'REMOVE_BILL_ASIDE', id: s.billAsides[0].id }), today)).toEqual({});
  });
});
