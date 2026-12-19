import { describe, it, expect } from 'vitest';
import {
  balanceCheck, balanceCheckDue, findBankMatch, explainMonth, confirmBalance, notSameAccount,
  monthRecap, recapDue, defaultRecapMonth, recapMonths, isInterestCharge,
} from '../monthEnd.js';

const day = (s) => new Date(`${s}T12:00:00`);
const TODAY = day('2026-12-19');
const synced = Date.parse('2026-12-19T08:00:00');

const base = (extra = {}) => ({
  transactions: [],
  debts: [],
  debtHistory: [],
  bankLinks: [],
  settings: { extraDebtPayment: 100, debtStrategy: 'avalanche' },
  ...extra,
});

const link = (accounts, extra = {}) => ({ itemId: 'item-1', institution: 'Chase', lastSync: synced, status: 'ok', accounts, ...extra });

describe('balance check', () => {
  it('a linked debt with a fresh bank is synced, and explains how the month moved it', () => {
    const state = base({
      debts: [{ id: 'visa', name: 'Chase Visa', balance: 1080, apr: 24, minPayment: 40, bankAccountId: 'acc-visa' }],
      bankLinks: [link([{ id: 'acc-visa', name: 'Chase Visa', type: 'credit', balance: 1080 }])],
      debtHistory: [{ month: '2026-11', at: '2026-11-30', total: 1000, byDebt: { visa: 1000 } }],
      transactions: [
        { id: 't1', type: 'expense', name: 'Debt Payment: Chase Visa', amount: 100, date: '2026-12-05', category: 'Debt Payment', debtId: 'visa' },
        { id: 't2', type: 'expense', name: 'Target', amount: 160, date: '2026-12-08', category: 'Shopping', accountId: 'acc-visa', source: 'bank' },
        { id: 't3', type: 'expense', name: 'INTEREST CHARGE', amount: 20, date: '2026-12-15', category: 'Other', accountId: 'acc-visa', source: 'bank' },
      ],
    });
    const check = balanceCheck(state, { today: TODAY });
    expect(check.items[0].status).toBe('synced');
    expect(check.asks).toBe(0);
    const e = check.items[0].explain;
    expect(e).toMatchObject({ start: 1000, payments: 100, charges: 160, interest: 20, interestKnown: true, now: 1080, unexplained: 0 });
  });

  it('flags a bank that stopped updating', () => {
    const state = base({
      debts: [{ id: 'visa', name: 'Chase Visa', balance: 900, apr: 24, minPayment: 40, bankAccountId: 'acc-visa' }],
      bankLinks: [link([{ id: 'acc-visa', name: 'Chase Visa', type: 'credit', balance: 900 }], { lastSync: Date.parse('2026-12-10T08:00:00') })],
    });
    const check = balanceCheck(state, { today: TODAY });
    expect(check.items[0].status).toBe('stale');
    expect(check.items[0].bank.days).toBe(9);
    expect(check.asks).toBe(1);
  });

  it('offers the bank balance for a hand-entered debt that matches a connected card', () => {
    const state = base({
      debts: [{ id: 'cap', name: 'Capital One Quicksilver', balance: 1500, apr: 29, minPayment: 45, kind: 'card' }],
      bankLinks: [link([
        { id: 'acc-cap', name: 'Quicksilver', type: 'credit', balance: 1640, mask: '4821' },
        { id: 'acc-chk', name: 'Checking', type: 'depository', subtype: 'checking', balance: 400 },
      ], { institution: 'Capital One' })],
    });
    const check = balanceCheck(state, { today: TODAY });
    expect(check.items[0]).toMatchObject({ status: 'drift', diff: -140 });
    expect(check.items[0].bank.id).toBe('acc-cap');
  });

  it('never offers an account you said is not the same, or one already tracked', () => {
    const debt = { id: 'cap', name: 'Quicksilver', balance: 1500, apr: 29, minPayment: 45 };
    const accounts = [{ id: 'acc-cap', name: 'Quicksilver', type: 'credit', balance: 1640 }];
    const state = base({ debts: [debt], bankLinks: [link(accounts)] });
    expect(findBankMatch(debt, state)?.id).toBe('acc-cap');
    const said = { ...state, settings: { ...state.settings, ...notSameAccount(state, 'cap', 'acc-cap') } };
    expect(findBankMatch(debt, said)).toBeNull();
    const tracked = { ...state, debts: [debt, { id: 'other', name: 'X', balance: 1, bankAccountId: 'acc-cap' }] };
    expect(findBankMatch(debt, tracked)).toBeNull();
  });

  it('asks about a debt with no bank once a month, with a hint about interest', () => {
    const state = base({ debts: [{ id: 'loan', name: 'Mom', balance: 1200, apr: 12, minPayment: 100 }] });
    const check = balanceCheck(state, { today: TODAY });
    expect(check.items[0].status).toBe('ask');
    expect(check.items[0].hint).toEqual({ interest: 12, likely: 1212 });
    const done = { ...state, settings: { ...state.settings, ...confirmBalance(state, 'loan', { today: TODAY }) } };
    expect(balanceCheck(done, { today: TODAY }).items[0].status).toBe('confirmed');
    // Next month it asks again.
    expect(balanceCheck(done, { today: day('2027-01-02') }).items[0].status).toBe('ask');
  });

  it('never asks about pay-in-4 plans', () => {
    const state = base({ debts: [{ id: 'k', name: 'Klarna', balance: 120, apr: 0, minPayment: 30, klarnaKey: '120|2026-12-01' }] });
    const check = balanceCheck(state, { today: TODAY });
    expect(check.items[0].status).toBe('tracked');
    expect(check.asks).toBe(0);
    expect(balanceCheckDue(state, { today: TODAY })).toBeNull();
  });

  it('compares typed money on hand with the bank', () => {
    const state = base({
      debts: [{ id: 'loan', name: 'Loan', balance: 100, apr: 0, minPayment: 10, confirmed: true }],
      settings: { onHand: { amount: 900, at: '2026-12-01' }, balanceConfirmed: { loan: '2026-12-02' } },
      bankLinks: [link([{ id: 'chk', name: 'Checking', type: 'depository', subtype: 'checking', balance: 610, available: 600 }])],
    });
    const check = balanceCheck(state, { today: TODAY });
    expect(check.cash).toMatchObject({ status: 'drift', app: 900, bank: 600, diff: 300 });
    expect(check.asks).toBe(1);
  });
});

describe('explainMonth', () => {
  it('estimates interest from the rate when the bank sent none, and finds what it cannot explain', () => {
    const debt = { id: 'd', name: 'Card', balance: 1300, apr: 12, minPayment: 25 };
    const state = base({ debts: [debt], debtHistory: [{ month: '2026-11', total: 1000, byDebt: { d: 1000 } }] });
    const e = explainMonth(state, debt, { today: day('2026-12-31') });
    expect(e.interestKnown).toBe(false);
    expect(e.interest).toBe(10);
    expect(e.unexplained).toBe(290);
  });
});

describe('isInterestCharge', () => {
  it('spots interest by name', () => {
    expect(isInterestCharge({ type: 'expense', name: 'PURCHASE INTEREST CHARGE' })).toBe(true);
    expect(isInterestCharge({ type: 'expense', name: 'Interesting Books' })).toBe(false);
  });
});

describe('month recap', () => {
  const debts = [
    { id: 'store', name: 'Store card', balance: 0, apr: 20, minPayment: 35 },
    { id: 'visa', name: 'Visa', balance: 2000, apr: 24, minPayment: 60 },
  ];
  const state = base({
    debts,
    debtHistory: [
      { month: '2026-10', at: '2026-10-31', total: 2600, byDebt: { store: 300, visa: 2300 } },
      { month: '2026-11', at: '2026-11-30', total: 2000, byDebt: { store: 0, visa: 2000 } },
    ],
    transactions: [
      { id: 'i1', type: 'income', name: 'Paycheck', amount: 3000, date: '2026-11-07', category: 'Salary' },
      { id: 'p1', type: 'expense', name: 'Debt Payment: Store card', amount: 300, date: '2026-11-10', category: 'Debt Payment', debtId: 'store' },
      { id: 'p2', type: 'expense', name: 'Debt Payment: Visa', amount: 346, date: '2026-11-12', category: 'Debt Payment', debtId: 'visa' },
      { id: 'f1', type: 'expense', name: 'Groceries', amount: 500, date: '2026-11-14', category: 'Food' },
    ],
  });
  const budget = { overCats: [{ name: 'Food', icon: '🍎', spent: 500, limit: 400 }] };
  const r = monthRecap(state, '2026-11', { today: TODAY, budget });

  it('says what got paid off and how much went to debt', () => {
    expect(r.paidOff.map((d) => d.name)).toEqual(['Store card']);
    expect(r.toDebt).toBe(646);
    expect(r.startTotal).toBe(2600);
    expect(r.endTotal).toBe(2000);
    expect(r.debtDown).toBe(600);
    expect(r.income).toBe(3000);
  });

  it('estimates the interest from the rates', () => {
    expect(r.interestEstimated).toBe(true);
    // Visa: avg 2150 × 2% = 43; store card avg 150 × 20%/12 = 2.5
    expect(r.interest).toBeCloseTo(45.5, 1);
  });

  it('lists where spending went over', () => {
    expect(r.over).toEqual([{ name: 'Food', icon: '🍎', spent: 500, limit: 400, by: 100 }]);
  });

  it('says how next month’s plan moved', () => {
    expect(r.plan.freed).toBe(35);
    expect(r.plan.focus.name).toBe('Visa');
    expect(r.plan.freeAfter).toMatch(/^\d{4}-\d{2}$/);
    expect(r.plan.freeBefore).toMatch(/^\d{4}-\d{2}$/);
    expect(typeof r.plan.moved).toBe('number');
  });
});

describe('when to show the recap', () => {
  const state = base({ transactions: [{ id: 'a', type: 'expense', name: 'X', amount: 5, date: '2026-11-20', category: 'Food' }] });
  it('points to last month in the first 10 days, until it is opened', () => {
    expect(recapDue(state, { today: day('2026-12-03') })).toBe('2026-11');
    expect(recapDue(state, { today: day('2026-12-11') })).toBeNull();
    expect(recapDue({ ...state, settings: { recapSeen: '2026-11' } }, { today: day('2026-12-03') })).toBeNull();
  });
  it('defaults to last month early on, then this month so far', () => {
    expect(defaultRecapMonth(day('2026-12-03'))).toBe('2026-11');
    expect(defaultRecapMonth(day('2026-12-19'))).toBe('2026-12');
    expect(recapMonths(state, TODAY)).toEqual(['2026-12', '2026-11']);
  });
});
