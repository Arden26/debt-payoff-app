import { describe, it, expect } from 'vitest';
import {
  nextPayday, billsBetween, moneyOnHand, safeToSpend, cashForecast, starterFund, windfallWhatIf,
  lowerRateFinder, debtKind, checkInStatus, completeCheckIn, cardUtilization, utilLevel, buildFreedom,
  interestOver, essentialsFloor, toggleShortPlan,
} from '../freedom.js';
import { buildIncomePlan } from '../incomePlan.js';
import { simulatePayoff } from '../debtCalc.js';
import { debtBudget } from '../insights.js';
import { addDays } from '../formatters.js';

const TODAY = '2026-12-10';
const today = new Date(2026, 11, 10);

/** Weekly cash pay of $700 every Friday for 13 weeks, the last on Dec 4. */
function weeklyPay(amount = 700, last = '2026-12-04', weeks = 13) {
  return Array.from({ length: weeks }, (_, i) => ({
    id: `pay${i}`, type: 'income', category: 'Salary', name: 'Pay', amount, incomeSource: 'cash', date: addDays(last, -7 * i),
  }));
}

function base(over = {}) {
  return {
    transactions: weeklyPay(),
    debts: [],
    recurringItems: [],
    savingsGoals: [],
    budgetCategories: [],
    bankLinks: [],
    settings: { incomeMode: 'cash', extraDebtPayment: 0, debtStrategy: 'avalanche' },
    ...over,
  };
}

describe('nextPayday', () => {
  it('reads a weekly payday from logged income', () => {
    const p = nextPayday(base(), { today: TODAY });
    expect(p.cadence.days).toBe(7);
    expect(p.date).toBe('2026-12-11');
    expect(p.days).toBe(1);
    expect(p.source).toBe('pattern');
    // The plan's cushioned weekly income, not the raw average.
    const plan = buildIncomePlan(base(), { today });
    expect(p.amount).toBeCloseTo(plan.planWeekly, 6);
  });

  it('treats entries a day or two apart as one payday', () => {
    const tx = [...weeklyPay(), ...weeklyPay(50, '2026-12-05').map((t) => ({ ...t, id: `tip${t.id}` }))];
    const p = nextPayday(base({ transactions: tx }), { today: TODAY });
    expect(p.cadence.days).toBe(7);
  });

  it('a recurring income item wins', () => {
    const p = nextPayday(base({ recurringItems: [{ id: 'r', type: 'income', isActive: true, name: 'Job', amount: 1500, frequency: 'biweekly', nextDate: '2026-12-01' }] }), { today: TODAY });
    expect(p.date).toBe('2026-12-15');
    expect(p.amount).toBe(1500);
    expect(p.source).toBe('recurring');
  });

  it('is null with no income', () => {
    expect(nextPayday(base({ transactions: [] }), { today: TODAY })).toBeNull();
  });
});

describe('billsBetween', () => {
  it('lists recurring bills and debt minimums in the window, a late unpaid bill as due today', () => {
    const state = base({
      recurringItems: [
        { id: 'phone', type: 'bill', isActive: true, name: 'Phone', amount: 60, frequency: 'monthly', nextDate: '2026-12-12' },
        { id: 'gym', type: 'subscription', isActive: true, name: 'Gym', amount: 20, frequency: 'monthly', nextDate: '2026-12-01' },
        { id: 'job', type: 'income', isActive: true, name: 'Job', amount: 900, frequency: 'monthly', nextDate: '2026-12-12' },
      ],
      debts: [{ id: 'v', name: 'Visa', balance: 400, minPayment: 35, dueDay: 15 }],
    });
    const bills = billsBetween(state, TODAY, '2026-12-16');
    expect(bills.map((b) => [b.name, b.date, b.amount])).toEqual([
      ['Gym', TODAY, 20], ['Phone', '2026-12-12', 60], ['Visa', '2026-12-15', 35],
    ]);
    expect(bills[0].late).toBe(true);
  });

  it('leaves out a minimum already paid this month and a debt billed by a recurring item', () => {
    const state = base({
      debts: [
        { id: 'v', name: 'Visa', balance: 400, minPayment: 35, dueDay: 15 },
        { id: 'car', name: 'Car', balance: 4000, minPayment: 200, dueDay: 20 },
      ],
      transactions: [...weeklyPay(), { id: 'p', type: 'expense', category: 'Debt Payment', amount: 35, date: '2026-12-02', debtId: 'v' }],
      recurringItems: [{ id: 'carpay', type: 'bill', isActive: true, name: 'Car payment', amount: 200, frequency: 'monthly', nextDate: '2026-12-20', debtId: 'car' }],
    });
    const bills = billsBetween(state, TODAY, '2026-12-31');
    expect(bills.map((b) => b.name)).toEqual(['Car payment']);
  });

  it('never asks for more than the balance', () => {
    const bills = billsBetween(base({ debts: [{ id: 'k', name: 'Klarna', balance: 12, minPayment: 30, dueDay: 11 }] }), TODAY, '2026-12-12');
    expect(bills[0].amount).toBe(12);
  });
});

describe('moneyOnHand', () => {
  it('moves a typed amount on by what was logged since', () => {
    const state = base({
      settings: { incomeMode: 'cash', onHand: { amount: 500, at: '2026-12-01' } },
      transactions: [
        ...weeklyPay(),
        { id: 'e1', type: 'expense', category: 'Food', amount: 40, date: '2026-12-03' },
        { id: 'e0', type: 'expense', category: 'Food', amount: 99, date: '2026-12-01' }, // on the day: already in the typed amount
        { id: 'b1', type: 'income', amount: 700, date: '2026-12-05', source: 'bank' }, // not counted in Cash mode
      ],
    });
    const m = moneyOnHand(state, { today: TODAY });
    expect(m.source).toBe('typed');
    expect(m.amount).toBe(500 + 700 - 40);
  });

  it('uses connected checking accounts, not savings', () => {
    const state = base({
      bankLinks: [{ itemId: 'i', lastSync: Date.UTC(2026, 11, 10), accounts: [
        { id: 'a', type: 'depository', subtype: 'checking', available: 812.5, balance: 900 },
        { id: 'b', type: 'depository', subtype: 'savings', available: 3000, balance: 3000 },
        { id: 'c', type: 'credit', subtype: 'credit card', balance: 400, limit: 1000 },
      ] }],
    });
    expect(moneyOnHand(state, { today: TODAY })).toMatchObject({ amount: 812.5, source: 'bank', accounts: 1 });
  });

  it('is null when nothing is known', () => {
    expect(moneyOnHand(base(), { today: TODAY })).toBeNull();
  });
});

describe('safeToSpend', () => {
  it('takes bills before payday and the plan’s set-asides off what you have, per day', () => {
    const state = base({
      settings: { incomeMode: 'cash', onHand: { amount: 400, at: TODAY }, extraDebtPayment: 0 },
      recurringItems: [{ id: 'phone', type: 'bill', isActive: true, name: 'Phone', amount: 60, frequency: 'monthly', nextDate: '2026-12-10' }],
    });
    const s = safeToSpend(state, { today: TODAY });
    const plan = buildIncomePlan(state, { today });
    const week = (id) => plan.week.parts.find((p) => p.id === id);
    const hold = (week('debt').amount - (week('debt').required || 0)) + week('savings').amount;
    const fromMoney = (400 - 60 - hold) / 1;
    expect(s.payday.days).toBe(1);
    expect(s.fromMoney.perDay).toBeCloseTo(fromMoney, 6);
    // The lower of the two ways wins.
    expect(s.raw).toBeCloseTo(Math.min(s.fromMoney.perDay, s.fromPlan.perDay), 6);
  });

  it('works from the plan alone when there’s no balance', () => {
    const state = base({ transactions: [...weeklyPay(), { id: 'f', type: 'expense', category: 'Food', amount: 50, date: '2026-12-08' }] });
    const s = safeToSpend(state, { today: TODAY });
    expect(s.basis).toBe('plan');
    expect(s.fromPlan.spent).toBe(50);
    expect(s.fromMoney).toBeNull();
    expect(s.raw).toBeCloseTo(s.fromPlan.allowance - 50, 6);
  });

  it('says over when bills are more than you have, and never shows a negative number', () => {
    const state = base({
      settings: { incomeMode: 'cash', onHand: { amount: 50, at: TODAY } },
      recurringItems: [{ id: 'rent', type: 'bill', isActive: true, name: 'Rent', amount: 900, frequency: 'monthly', nextDate: '2026-12-10' }],
    });
    const s = safeToSpend(state, { today: TODAY });
    expect(s.status).toBe('over');
    // Never $0: the essentials floor, labelled as such, with the real number kept in raw.
    expect(s.perDay).toBe(15);
    expect(s.essentialsOnly).toBe(true);
    expect(s.label).toBe('Essentials only today');
    expect(s.raw).toBeLessThan(0);
    // Rent first, and it's the one that can't be covered.
    expect(s.short.order[0].name).toBe('Rent');
    expect(s.short.uncovered.map((b) => b.name)).toEqual(['Rent']);
  });

  it('has nothing to say with no income and no balance', () => {
    expect(safeToSpend(base({ transactions: [] }), { today: TODAY }).status).toBe('none');
  });
});

describe('essentials and short weeks', () => {
  // Payday Fri Dec 18 (weekly, last paid Dec 11); today Thu Dec 10 is replaced by Mon Dec 14.
  const T = '2026-12-14';
  const groceries = Array.from({ length: 56 }, (_, i) => ({ id: `g${i}`, type: 'expense', category: 'Food', name: 'Groceries', amount: 20, date: addDays(T, -i) }));
  const gas = Array.from({ length: 8 }, (_, i) => ({ id: `gas${i}`, type: 'expense', category: 'Transport', name: 'Shell', amount: 35, date: addDays(T, -7 * i) }));
  function shortWeek(over = {}) {
    return base({
      transactions: [...weeklyPay(700, '2026-12-11'), ...groceries, ...gas],
      debts: [
        { id: 'card', name: 'Visa', balance: 4000, apr: 24, minPayment: 120, dueDay: 16 },
        { id: 'car', name: 'Car loan', balance: 9000, apr: 7, minPayment: 310, dueDay: 0 },
      ],
      recurringItems: [
        { id: 'carpay', type: 'bill', isActive: true, name: 'Car loan', amount: 400, frequency: 'monthly', nextDate: '2026-12-17', debtId: 'car' },
        { id: 'power', type: 'bill', isActive: true, name: 'Electric', amount: 140, frequency: 'monthly', nextDate: '2026-12-15', category: 'Utilities' },
        { id: 'tv', type: 'subscription', isActive: true, name: 'Streaming', amount: 18, frequency: 'monthly', nextDate: '2026-12-16' },
      ],
      settings: { incomeMode: 'cash', onHand: { amount: 700, at: T }, extraDebtPayment: 150, debtStrategy: 'avalanche', starterFirst: false },
      ...over,
    });
  }

  it('sizes the floor from food, gas and health spending, lean', () => {
    const f = essentialsFloor(shortWeek(), { today: T });
    // $20 a day of groceries + $35 a week of gas = $25 a day; 80% = $20.
    expect(f.source).toBe('history');
    expect(f.usual).toBeCloseTo(25, 0);
    expect(f.perDay).toBe(20);
  });

  it('a typed floor wins, and the default is $15 with no history', () => {
    expect(essentialsFloor(shortWeek({ settings: { essentialsPerDay: 30 } }), { today: T }).perDay).toBe(30);
    expect(essentialsFloor(base(), { today: T }).perDay).toBe(15);
  });

  it('shows the floor instead of $0 when three big payments take everything, with trades that cover it', () => {
    const s = safeToSpend(shortWeek(), { today: T });
    expect(s.payday.date).toBe('2026-12-18');
    expect(s.raw).toBeLessThan(5);
    expect(s.perDay).toBe(20);
    expect(s.essentialsOnly).toBe(true);
    expect(s.short).not.toBeNull();
    const keys = s.short.options.map((o) => o.key);
    // Painless first: extra for debt, savings, the car's minimum, then pausing the subscription.
    expect(keys[0]).toBe('extra');
    expect(keys).toContain('min:carpay');
    expect(keys).toContain('defer:tv-2026-12-16');
    expect(s.short.options.find((o) => o.key === 'min:carpay').amount).toBe(90);
    // Only the ones it takes are suggested.
    const suggested = s.short.options.filter((o) => o.suggested);
    expect(suggested.reduce((t, o) => t + o.amount, 0)).toBeGreaterThanOrEqual(s.short.gap - 0.5);
    // Electric before debts before the subscription.
    expect(s.short.order.map((b) => b.name)).toEqual(['Electric', 'Visa', 'Car loan', 'Streaming']);
  });

  it('applies only the trades you said yes to, for this pay period', () => {
    const st = shortWeek();
    const before = safeToSpend(st, { today: T });
    const keys = toggleShortPlan(st, before.period, 'min:carpay');
    const after = safeToSpend({ ...st, settings: { ...st.settings, shortPlan: keys } }, { today: T });
    expect(after.fromMoney.total).toBeCloseTo(before.fromMoney.total + 90, 6);
    expect(after.chosen.map((c) => c.key)).toEqual(['min:carpay']);
    expect(after.short?.options.find((o) => o.key === 'min:carpay')).toBeUndefined();
    // A plan for another period doesn't count.
    const stale = safeToSpend({ ...st, settings: { ...st.settings, shortPlan: { period: '2026-12-11', keys: ['min:carpay'] } } }, { today: T });
    expect(stale.fromMoney.total).toBeCloseTo(before.fromMoney.total, 6);
  });

  it('keeps the floor without a shortfall when your plan’s money is spent but you have plenty', () => {
    const st = shortWeek({ settings: { incomeMode: 'cash', onHand: { amount: 3000, at: T }, extraDebtPayment: 0, planChoice: 'emergency' } });
    const s = safeToSpend(st, { today: T });
    expect(s.basis).toBe('plan');
    expect(s.essentialsOnly).toBe(true);
    expect(s.perDay).toBe(20);
    expect(s.short).toBeNull();
  });

  it('stays "Safe to spend" with the real number when there is room', () => {
    const st = shortWeek({ transactions: weeklyPay(700, '2026-12-11'), settings: { incomeMode: 'cash', onHand: { amount: 3000, at: T }, extraDebtPayment: 0 } });
    const s = safeToSpend(st, { today: T });
    expect(s.essentialsOnly).toBe(false);
    expect(s.short).toBeNull();
    expect(s.label).toBe('Safe to spend today');
    expect(s.perDay).toBeGreaterThan(15);
  });
});

describe('cashForecast', () => {
  it('warns about the first bill that would go below $0, before payday', () => {
    const state = base({
      transactions: [],
      settings: { incomeMode: 'cash', onHand: { amount: 100, at: TODAY } },
      recurringItems: [
        { id: 'job', type: 'income', isActive: true, name: 'Job', amount: 1000, frequency: 'biweekly', nextDate: '2026-12-18' },
        { id: 'phone', type: 'bill', isActive: true, name: 'Phone', amount: 60, frequency: 'monthly', nextDate: '2026-12-12' },
        { id: 'ins', type: 'bill', isActive: true, name: 'Insurance', amount: 80, frequency: 'monthly', nextDate: '2026-12-14' },
      ],
    });
    const f = cashForecast(state, { today: TODAY });
    expect(f.ready).toBe(true);
    expect(f.warning.bill.name).toBe('Insurance');
    expect(f.warning.date).toBe('2026-12-14');
    expect(f.warning.short).toBeCloseTo(40, 6);
    // Payday brings it back up.
    expect(f.days.find((d) => d.date === '2026-12-18').balance).toBeCloseTo(960, 6);
    expect(f.low.balance).toBeCloseTo(-40, 6);
  });

  it('needs a balance', () => {
    expect(cashForecast(base(), { today: TODAY })).toMatchObject({ ready: false, reason: 'no-balance' });
  });
});

describe('starterFund', () => {
  it('suggests about two weeks of essentials, between $500 and $2,000', () => {
    const spend = Array.from({ length: 13 }, (_, i) => ({ id: `r${i}`, type: 'expense', category: 'Housing', amount: 300, date: addDays('2026-12-08', -7 * i) }));
    const s = starterFund(base({ transactions: [...weeklyPay(), ...spend] }), { today });
    const essentials = (300 * 52) / 12;
    expect(s.suggested).toBe(Math.min(2000, Math.max(500, Math.ceil(essentials / 2 / 50) * 50)));
    expect(s.goal).toBeNull();
    expect(s.holdingExtra).toBe(false);
  });

  it('holds the extra debt payment until the goal is full, and shows the cost', () => {
    const state = base({
      debts: [{ id: 'v', name: 'Visa', balance: 3000, apr: 24, minPayment: 90 }],
      settings: { incomeMode: 'cash', extraDebtPayment: 100, debtStrategy: 'avalanche' },
      savingsGoals: [{ id: 'g', name: 'Starter emergency fund', starter: true, targetAmount: 1000, currentAmount: 400 }],
    });
    const s = starterFund(state, { today });
    expect(s.gap).toBe(600);
    expect(s.holdingExtra).toBe(true);
    expect(s.monthsToFill).toBeGreaterThan(0);
    expect(s.delayMonths).toBeGreaterThanOrEqual(0);
    expect(starterFund({ ...state, settings: { ...state.settings, starterFirst: false } }, { today }).holdingExtra).toBe(false);
    expect(starterFund({ ...state, savingsGoals: [{ ...state.savingsGoals[0], currentAmount: 1000 }] }, { today }).full).toBe(true);
  });
});

describe('windfallWhatIf', () => {
  const state = base({
    debts: [
      { id: 'v', name: 'Visa', balance: 2000, apr: 25, minPayment: 60 },
      { id: 'car', name: 'Car', balance: 5000, apr: 6, minPayment: 200 },
    ],
    settings: { extraDebtPayment: 50, debtStrategy: 'avalanche' },
  });

  it('pays off sooner and saves interest, on the same monthly payment', () => {
    const w = windfallWhatIf(state, 1000);
    const baseSim = simulatePayoff(state.debts, debtBudget(state.settings, state.debts), 'avalanche');
    expect(w.base.months).toBe(baseSim.payoffMonths);
    expect(w.applied).toEqual([{ id: 'v', name: 'Visa', amount: 1000, clears: false }]);
    expect(w.monthsSooner).toBeGreaterThan(0);
    expect(w.interestSaved).toBeGreaterThan(0);
  });

  it('goes on the debt you pick, the rest down your plan’s order', () => {
    const w = windfallWhatIf(state, 6000, { debtId: 'car' });
    expect(w.applied.map((a) => [a.id, a.amount, a.clears])).toEqual([['car', 5000, true], ['v', 1000, false]]);
  });

  it('can clear everything', () => {
    const w = windfallWhatIf(state, 9000);
    expect(w.debtFree).toBe(true);
    expect(w.leftover).toBe(2000);
    expect(w.after.months).toBe(0);
  });

  it('is null with nothing to pay', () => {
    expect(windfallWhatIf(state, 0)).toBeNull();
    expect(windfallWhatIf(base(), 500)).toBeNull();
  });
});

describe('lowerRateFinder', () => {
  it('flags high-rate cards for a transfer and a rate cut, never pay-in-4', () => {
    const state = base({
      debts: [
        { id: 'v', name: 'Chase Freedom', balance: 4000, apr: 27.99, minPayment: 120 },
        { id: 'k', name: 'Klarna Nike', balance: 90, apr: 0, minPayment: 30, klarnaKey: 'x' },
        { id: 'low', name: 'Student loan', balance: 9000, apr: 5, minPayment: 100 },
      ],
    });
    const r = lowerRateFinder(state, { today });
    expect(r.debts.map((d) => d.id)).toEqual(['v']);
    const ideas = r.debts[0].ideas.map((i) => i.id);
    expect(ideas).toContain('transfer');
    expect(ideas).toContain('ask');
    expect(r.debts[0].script).toMatch(/27\.99%/);
  });

  it('suggests a hardship plan when money is tight', () => {
    const state = base({
      transactions: [
        ...weeklyPay(300),
        ...Array.from({ length: 13 }, (_, i) => ({ id: `rent${i}`, type: 'expense', category: 'Housing', amount: 290, date: addDays('2026-12-08', -7 * i) })),
      ],
      debts: [{ id: 'l', name: 'Personal loan', balance: 6000, apr: 29, minPayment: 250 }],
    });
    const r = lowerRateFinder(state, { today });
    expect(r.stressed).toBe(true);
    expect(r.debts[0].ideas.map((i) => i.id)).toContain('hardship');
    expect(r.debts[0].script).toMatch(/hardship/);
  });

  it('works out what kind each debt is', () => {
    expect(debtKind({ name: 'Capital One Quicksilver' })).toBe('card');
    expect(debtKind({ name: 'Afterpay' })).toBe('bnpl');
    expect(debtKind({ name: 'Mom' })).toBe('loan');
    expect(debtKind({ name: 'Mom', kind: 'card' })).toBe('card');
    expect(debtKind({ name: 'X', bankAccountId: 'a' }, { bankLinks: [{ accounts: [{ id: 'a', type: 'credit' }] }] })).toBe('card');
  });

  it('interestOver matches a simple amortization', () => {
    expect(interestOver(1200, 12, 100, 1)).toBeCloseTo(12, 6);
    expect(interestOver(1000, 0, 100, 12)).toBe(0);
  });
});

describe('weekly check-in', () => {
  it('is due when never done or a week has passed', () => {
    expect(checkInStatus(base(), { today: TODAY }).due).toBe(true);
    expect(checkInStatus(base({ settings: { lastCheckIn: '2026-12-05' } }), { today: TODAY }).due).toBe(false);
    expect(checkInStatus(base({ settings: { lastCheckIn: '2026-12-03' } }), { today: TODAY }).due).toBe(true);
  });

  it('lists unpaid bills to confirm once each, and progress since last time', () => {
    const state = base({
      debts: [{ id: 'v', name: 'Visa', balance: 900, minPayment: 35, dueDay: 12 }],
      recurringItems: [{ id: 'gym', type: 'subscription', isActive: true, name: 'Gym', amount: 20, frequency: 'weekly', nextDate: '2026-12-06' }],
      settings: { lastCheckIn: '2026-12-03', lastCheckInDebt: 1000, checkInStreak: 3 },
    });
    const c = checkInStatus(state, { today: TODAY });
    expect(c.toConfirm.map((b) => b.name)).toEqual(['Gym', 'Visa']);
    expect(c.debtChange).toBe(-100);
    expect(c.streak).toBe(3);
  });

  it('completing it saves the date, debt and streak', () => {
    const state = base({ debts: [{ id: 'v', balance: 900 }], settings: { lastCheckIn: '2026-12-03', checkInStreak: 3 } });
    expect(completeCheckIn(state, { today: TODAY })).toEqual({ lastCheckIn: TODAY, lastCheckInDebt: 900, checkInStreak: 4 });
    expect(completeCheckIn({ ...state, settings: { lastCheckIn: '2026-11-01', checkInStreak: 3 } }, { today: TODAY }).checkInStreak).toBe(1);
  });
});

describe('cardUtilization', () => {
  const state = base({
    debts: [
      { id: 'a', name: 'Visa', balance: 950, creditLimit: 1000, apr: 22 },
      { id: 'b', name: 'Discover card', balance: 1200, creditLimit: 4000, apr: 26 },
      { id: 'c', name: 'Amex', balance: 300, apr: 20 },
      { id: 'd', name: 'Car loan', balance: 8000, apr: 6 },
      { id: 'e', name: 'Bank card', balance: 200, bankAccountId: 'acc', apr: 20 },
    ],
    bankLinks: [{ accounts: [{ id: 'acc', type: 'credit', limit: 2000 }] }],
  });

  it('works out each card’s share and the order to pay them for your score', () => {
    const u = cardUtilization(state);
    expect(u.cards.map((c) => [c.id, Math.round(c.util * 100)])).toEqual([['a', 95], ['b', 30], ['e', 10]]);
    expect(u.first.id).toBe('a');
    expect(u.first.step).toBe(0.9);
    expect(u.first.toStep).toBe(Math.ceil(950 - 900 + 1));
    expect(u.first.under30).toBe(Math.ceil(950 - 300 + 1));
    expect(u.missing.map((m) => m.id)).toEqual(['c']);
    expect(u.overall).toBeCloseTo(2350 / 7000, 6);
    expect(u.overallTo30).toBe(Math.ceil(2350 - 2100 + 1));
  });

  it('names the level', () => {
    expect([0.05, 0.2, 0.45, 0.8, 1.2].map(utilLevel)).toEqual(['great', 'good', 'fair', 'high', 'maxed']);
  });
});

describe('buildFreedom', () => {
  it('computes everything from one plan without throwing on an empty account', () => {
    const f = buildFreedom({ transactions: [], debts: [], recurringItems: [], savingsGoals: [], settings: {} }, { today: TODAY });
    expect(f.safe.status).toBe('none');
    expect(f.forecast.ready).toBe(false);
    expect(f.utilization.cards).toEqual([]);
    expect(f.lowerRate.debts).toEqual([]);
    expect(f.checkIn.due).toBe(true);
  });
});
