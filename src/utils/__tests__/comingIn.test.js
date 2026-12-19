import { describe, it, expect } from 'vitest';
import { reducer, refreshDerived } from '../../context/FinanceContext.jsx';
import { payMode, usualPay, upcomingPaydays, rollPaydays, loggedPayId, expectedMatch, expectedToCheck, whereToPut } from '../comingIn.js';
import { nextPayday, buildFreedom } from '../freedom.js';
import { mergeStates } from '../syncMerge.js';

const TODAY = '2026-12-19';
const day = new Date(`${TODAY}T12:00:00`);
const pay = (over = {}) => ({ id: 'p1', name: 'Paycheck', type: 'income', amount: 800, frequency: 'biweekly', nextDate: '2026-12-19', category: 'Salary', isActive: true, ...over });
const hydrate = (extra = {}) => reducer(undefined, { type: 'HYDRATE', payload: { transactions: [], debts: [], recurringItems: [], ...extra } });
const income = (id, date, amount, extra = {}) => ({ id, type: 'income', name: 'Work', amount, date, category: 'Salary', ...extra });

describe('payday modes', () => {
  it('defaults to Remind me, and Log it for me needs a set amount', () => {
    expect(payMode(pay())).toBe('ask');
    expect(payMode(pay({ payMode: 'log' }))).toBe('log');
    expect(payMode(pay({ payMode: 'log', amountVaries: true }))).toBe('ask');
    expect(payMode(pay({ payMode: 'info' }))).toBe('info');
  });

  it('Log it for me logs each payday once, only from when it was turned on', () => {
    const item = pay({ payMode: 'log', nextDate: '2026-11-21', logFrom: '2026-12-01' });
    const s = rollPaydays(hydrate({ recurringItems: [item] }), day);
    // Nov 21 is before it was turned on; Dec 5 and Dec 19 are logged.
    expect(s.transactions.map((t) => t.date)).toEqual(['2026-12-19', '2026-12-05']);
    expect(s.transactions[0]).toMatchObject({ id: loggedPayId('p1', '2026-12-19'), type: 'income', amount: 800, recurringId: 'p1', autoLogged: true });
    expect(s.recurringItems[0]).toMatchObject({ nextDate: '2027-01-02', loggedThrough: '2026-12-19' });
    // Running again changes nothing.
    expect(rollPaydays(s, day)).toBe(s);
  });

  it('deleting a logged payday does not log it again', () => {
    let s = refreshDerived(hydrate({ recurringItems: [pay({ payMode: 'log', logFrom: TODAY })] }), day);
    expect(s.transactions).toHaveLength(1);
    s = refreshDerived(reducer(s, { type: 'DELETE_TRANSACTION', id: s.transactions[0].id }), day);
    expect(s.transactions).toHaveLength(0);
    expect(s.recurringItems[0].nextDate).toBe('2027-01-02');
  });

  it('two devices logging the same payday merge into one entry', () => {
    const base = hydrate({ recurringItems: [pay({ payMode: 'log', logFrom: TODAY })] });
    const a = rollPaydays(base, day);
    const b = rollPaydays(base, day);
    const merged = mergeStates(base, a, b);
    expect(merged.transactions).toHaveLength(1);
  });

  it('Just show it never logs and always shows the next date', () => {
    const s = rollPaydays(hydrate({ recurringItems: [pay({ payMode: 'info', nextDate: '2026-11-21', amountVaries: true, amount: 0 })] }), day);
    expect(s.transactions).toHaveLength(0);
    expect(s.recurringItems[0].nextDate).toBe('2026-12-19');
    const later = rollPaydays(s, new Date('2026-12-20T12:00:00'));
    expect(later.recurringItems[0].nextDate).toBe('2027-01-02');
  });

  it('Remind me waits for you, then logs what you got and moves past today', () => {
    let s = hydrate({ recurringItems: [pay({ amountVaries: true, amount: 0, nextDate: '2026-12-05' })] });
    s = refreshDerived(s, day);
    expect(s.recurringItems[0].nextDate).toBe('2026-12-05'); // still waiting
    expect(upcomingPaydays(s, { today: TODAY, within: 0 }).filter((p) => p.waiting)).toHaveLength(1);
    s = reducer(s, { type: 'MARK_RECURRING_PAID', id: 'p1', amount: 912.4, date: TODAY });
    expect(s.transactions[0]).toMatchObject({ type: 'income', amount: 912.4, date: TODAY });
    expect(s.recurringItems[0].nextDate > TODAY).toBe(true);
  });
});

describe('pay that varies', () => {
  const history = [income('a', '2026-12-12', 700), income('b', '2026-11-28', 900), income('c', '2026-11-14', 800), income('d', '2026-10-31', 800), income('e', '2026-10-17', 800), income('f', '2026-10-03', 800)];

  it('is about what you usually get per payday, from the income you log', () => {
    const s = hydrate({ transactions: history, recurringItems: [pay({ amountVaries: true, amount: 0 })] });
    const est = usualPay(s, s.recurringItems[0], { today: day });
    expect(est).toBeGreaterThan(300);
    expect(est).toBeLessThan(900);
  });

  it('a usual amount you typed wins', () => {
    const s = hydrate({ transactions: history, recurringItems: [pay({ amountVaries: true, amount: 750 })] });
    expect(usualPay(s, s.recurringItems[0], { today: day })).toBe(750);
  });

  it('next payday uses the plan’s cushioned estimate instead of $0', () => {
    const s = hydrate({ transactions: history, recurringItems: [pay({ amountVaries: true, amount: 0, payMode: 'info', nextDate: '2026-12-26' })] });
    const p = nextPayday(s, { today: TODAY });
    expect(p).toMatchObject({ date: '2026-12-26', source: 'recurring', varies: true });
    expect(p.amount).toBeGreaterThan(0);
  });
});

describe('expected money', () => {
  const debt = { id: 'd1', name: 'Visa', balance: 2000, apr: 24, minPayment: 60 };

  it('is never counted until it comes in, then is logged as income', () => {
    let s = reducer(hydrate({ debts: [debt] }), { type: 'ADD_EXPECTED', payload: { name: 'Tax refund', amount: 1200, date: '' } });
    expect(s.expectedIncome).toHaveLength(1);
    expect(s.transactions).toHaveLength(0);
    const id = s.expectedIncome[0].id;
    s = reducer(s, { type: 'RECEIVE_EXPECTED', id, amount: 1150, date: TODAY });
    expect(s.transactions[0]).toMatchObject({ type: 'income', amount: 1150, expectedId: id });
    expect(s.expectedIncome[0]).toMatchObject({ receivedAt: TODAY, received: 1150 });
    // Deleting the income puts it back on the list.
    s = reducer(s, { type: 'DELETE_TRANSACTION', id: s.transactions[0].id });
    expect(s.expectedIncome[0].receivedAt).toBeUndefined();
  });

  it('spots a deposit that looks like it, and asks', () => {
    const e = { id: 'x', name: 'Tax refund', amount: 1200, date: '', createdAt: '2026-12-01' };
    const s = hydrate({ expectedIncome: [e], transactions: [income('t1', '2026-12-18', 1187, { name: 'IRS TREAS 310 TAX REF' })] });
    expect(expectedMatch(s, e)?.id).toBe('t1');
    expect(expectedToCheck(s, { today: TODAY })).toHaveLength(1);
    const no = reducer(s, { type: 'NOT_EXPECTED', id: 'x', txnId: 't1' });
    expect(expectedMatch(no, no.expectedIncome[0])).toBeNull();
    const yes = reducer(s, { type: 'RECEIVE_EXPECTED', id: 'x', txnId: 't1' });
    expect(yes.transactions).toHaveLength(1);
    expect(yes.expectedIncome[0]).toMatchObject({ txnId: 't1', received: 1187 });
  });

  it('suggests where it does the most good: starter fund, then debt', () => {
    const s = hydrate({ debts: [debt], transactions: [income('a', '2026-12-12', 800)] });
    const freedom = buildFreedom(s, { today: TODAY });
    const { steps, debt: d } = whereToPut(s, 1500, { freedom, today: TODAY });
    expect(steps[0].kind).toBe('savings');
    expect(steps.some((x) => x.kind === 'debt' && x.id === 'd1')).toBe(true);
    expect(steps.reduce((t, x) => t + x.amount, 0)).toBeCloseTo(1500, 0);
    expect(d.interestSaved).toBeGreaterThan(0);
  });

  it('a target you picked goes first', () => {
    const s = hydrate({ debts: [debt], expectedIncome: [] });
    const freedom = buildFreedom(s, { today: TODAY });
    const { steps } = whereToPut(s, 500, { freedom, target: 'debt:d1', today: TODAY });
    expect(steps[0]).toMatchObject({ kind: 'debt', id: 'd1', amount: 500 });
  });
});
