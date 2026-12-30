import { describe, it, expect } from 'vitest';
import {
  plannedRange, planPlanned, plannedHolds, safeToSpend, cashForecast, buildFreedom, nextPayday, toggleShortPlan,
} from '../freedom.js';
import { reducer } from '../../context/FinanceContext.jsx';
import { mergeStates } from '../syncMerge.js';
import { addDays } from '../formatters.js';

const TODAY = '2026-12-10';

/** Weekly cash pay of $700 every Friday, the last on Dec 4 (next payday Fri Dec 11). */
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
    plannedExpenses: [],
    budgetCategories: [],
    bankLinks: [],
    settings: { incomeMode: 'cash', extraDebtPayment: 0, debtStrategy: 'avalanche', essentialsPerDay: 15, onHand: { amount: 1000, at: TODAY } },
    ...over,
  };
}

const windshield = (over = {}) => ({ id: 'w', name: 'Windshield', low: 300, high: 500, urgency: 'soon', how: 'save', saved: 0, category: 'Transport', ...over });

describe('plannedRange', () => {
  it('orders a range and handles one number', () => {
    expect(plannedRange({ low: 500, high: 300 })).toMatchObject({ low: 300, high: 500, range: true });
    expect(plannedRange({ low: 200 })).toMatchObject({ low: 200, high: 200, range: false });
    expect(plannedRange({ high: 80 })).toMatchObject({ low: 80, high: 80 });
  });
});

describe('planPlanned', () => {
  it('plans for the top of the range, spread over the paydays until it is needed', () => {
    const pay = nextPayday(base(), { today: TODAY });
    const p = planPlanned(windshield({ date: '2027-01-08' }), { today: TODAY, payday: pay });
    // Paydays Dec 11, 18, 25, Jan 1, Jan 8: five.
    expect(p.paychecks).toBe(5);
    expect(p.target).toBe(500);
    expect(p.perPaycheck).toBe(100);
    expect(p.readyOn).toBe('2027-01-08');
    expect(p.onTrack).toBe(true);
    expect(p.status).toBe('planned');
  });

  it('with no date, urgency sets when to be ready', () => {
    const pay = nextPayday(base(), { today: TODAY });
    const urgent = planPlanned(windshield({ urgency: 'urgent' }), { today: TODAY, payday: pay });
    const someday = planPlanned(windshield({ urgency: 'someday' }), { today: TODAY, payday: pay });
    expect(urgent.readyBy).toBe('2027-01-10');
    expect(someday.readyBy).toBe('2027-12-10');
    expect(urgent.perPaycheck).toBeGreaterThan(someday.perPaycheck);
  });

  it('your own amount a paycheck says when you would be ready', () => {
    const pay = nextPayday(base(), { today: TODAY });
    const p = planPlanned(windshield({ perPaycheck: 50, date: '2027-01-08', saved: 100 }), { today: TODAY, payday: pay });
    expect(p.gap).toBe(400);
    expect(p.perPaycheck).toBe(50);
    // 8 paychecks from Dec 11: Jan 29.
    expect(p.readyOn).toBe('2027-01-29');
    expect(p.onTrack).toBe(false);
  });

  it('paying when there is cash sets nothing aside; status follows the date and money', () => {
    const pay = nextPayday(base(), { today: TODAY });
    expect(planPlanned(windshield({ how: 'cash' }), { today: TODAY, payday: pay }).perPaycheck).toBe(0);
    expect(planPlanned(windshield({ date: '2026-12-01' }), { today: TODAY, payday: pay }).status).toBe('late');
    expect(planPlanned(windshield({ date: '2026-12-20' }), { today: TODAY, payday: pay }).status).toBe('due');
    expect(planPlanned(windshield({ saved: 500 }), { today: TODAY, payday: pay }).status).toBe('ready');
  });
});

describe('Safe to spend holds planned set-asides', () => {
  it('takes this paycheck’s share off, less what was already set aside since payday', () => {
    const without = safeToSpend(base(), { today: TODAY });
    const s = base({ plannedExpenses: [windshield({ date: '2027-01-08' })] });
    const withIt = safeToSpend(s, { today: TODAY });
    expect(withIt.planned.savingTotal).toBe(100);
    expect(without.fromMoney.total - withIt.fromMoney.total).toBeCloseTo(100, 2);
    expect(withIt.fromMoney.lines.some((l) => l.label === 'Set aside for planned expenses' && l.amount === -100)).toBe(true);

    // $60 already put aside this pay period: only $40 more is held.
    const after = { ...s, transactions: [{ id: 'a', type: 'expense', category: 'Savings', name: 'Set aside: Windshield', amount: 60, date: TODAY, plannedId: 'w', plannedKind: 'set-aside' }, ...s.transactions], plannedExpenses: [windshield({ date: '2027-01-08', saved: 60 })] };
    const h = plannedHolds(after, { today: TODAY, payday: nextPayday(after, { today: TODAY }) });
    expect(h.saving[0].amount).toBeCloseTo(28, 0); // (500 − 60) / 5 = 88 a paycheck, 60 of it done
  });

  it('holds the whole of anything dated before payday, and can move it after payday', () => {
    const s = base({ plannedExpenses: [windshield({ how: 'cash', date: TODAY })] });
    const safe = safeToSpend(s, { today: TODAY });
    expect(safe.planned.dueTotal).toBe(500);
    const deferred = { ...s, settings: { ...s.settings, shortPlan: toggleShortPlan(s, safe.period, 'defer:planned-w') } };
    const again = safeToSpend(deferred, { today: TODAY });
    expect(again.planned.dueTotal).toBe(0);
    expect(again.chosen.some((c) => c.key === 'defer:planned-w')).toBe(true);
  });

  it('when money is short, skipping planned saving is offered first', () => {
    const s = base({
      settings: { ...base().settings, onHand: { amount: 60, at: TODAY } },
      plannedExpenses: [windshield({ date: '2027-01-08' })],
    });
    const safe = safeToSpend(s, { today: TODAY });
    expect(safe.short).toBeTruthy();
    expect(safe.short.options[0].key).toBe('planned');
  });
});

describe('plannedExpenses', () => {
  it('says what spare money covers now, most urgent first', () => {
    const s = base({
      plannedExpenses: [
        windshield({ id: 'w', how: 'cash', urgency: 'urgent' }),
        { id: 'tv', name: 'TV', low: 900, urgency: 'someday', how: 'cash' },
        { id: 'dent', name: 'Dentist', low: 150, high: 200, urgency: 'soon', how: 'cash' },
      ],
    });
    const f = buildFreedom(s, { today: TODAY });
    const p = f.planned;
    // What you have after the plan's set-asides, less a day of the $15 essentials floor.
    expect(p.spare).toBeCloseTo(f.safe.fromMoney.total - 15, 2);
    expect(p.spare).toBeGreaterThan(700);
    expect(p.items.map((x) => x.id)).toEqual(['w', 'dent', 'tv']);
    expect(p.suggest).toEqual(['w', 'dent']);
    expect(p.items.find((x) => x.id === 'tv').canDoNow).toBe(false);
    expect(p.totalLow).toBe(1350);
    expect(p.totalHigh).toBe(1600);
  });

  it('without money on hand there is no spare figure', () => {
    const s = base({ settings: { incomeMode: 'cash' }, plannedExpenses: [windshield()] });
    const p = buildFreedom(s, { today: TODAY }).planned;
    expect(p.spare).toBe(null);
    expect(p.items[0].canDoNow).toBe(false);
  });
});

describe('cash-flow forecast', () => {
  it('takes a dated planned expense out on its date', () => {
    const s = base({ plannedExpenses: [windshield({ how: 'cash', date: '2026-12-15', saved: 100 })] });
    const f = cashForecast(s, { today: TODAY });
    const day = f.days.find((d) => d.date === '2026-12-15');
    expect(day.bills.find((b) => b.kind === 'planned').amount).toBe(400);
  });
});

describe('reducer', () => {
  const start = () => reducer(base(), { type: 'HYDRATE', payload: base() });

  it('adds, sets aside and pays without counting money twice', () => {
    let s = reducer(start(), { type: 'ADD_PLANNED', payload: { name: 'Windshield', low: 300, high: 500, urgency: 'soon', how: 'save', saved: 0, category: 'Transport' } });
    const id = s.plannedExpenses[0].id;
    s = reducer(s, { type: 'SET_ASIDE_PLANNED', id, amount: 200 });
    expect(s.plannedExpenses[0].saved).toBe(200);
    expect(s.transactions[0]).toMatchObject({ amount: 200, category: 'Savings', plannedId: id, plannedKind: 'set-aside' });

    s = reducer(s, { type: 'PAY_PLANNED', id, amount: 420, category: 'Transport', date: TODAY });
    const item = s.plannedExpenses[0];
    expect(item.doneAt).toBe(TODAY);
    expect(item.paid).toBe(420);
    expect(item.usedSaved).toBe(200);
    // You spent $420; only the $220 not set aside comes out of what you have now.
    expect(s.transactions[0]).toMatchObject({ name: 'Windshield', amount: 420, fromSaved: 200, category: 'Transport', plannedKind: 'paid' });

    s = reducer(s, { type: 'REOPEN_PLANNED', id });
    expect(s.plannedExpenses[0].doneAt).toBeUndefined();
  });

  it('paying less than was set aside leaves the rest over and takes nothing more out', () => {
    let s = reducer(start(), { type: 'ADD_PLANNED', payload: { name: 'Tyres', low: 400, how: 'save', saved: 0 } });
    const id = s.plannedExpenses[0].id;
    s = reducer(s, { type: 'SET_ASIDE_PLANNED', id, amount: 400 });
    const count = s.transactions.length;
    s = reducer(s, { type: 'PAY_PLANNED', id, amount: 350 });
    expect(s.plannedExpenses[0].leftOver).toBe(50);
    // Spent once, when paid; none of it comes out of what you have again.
    expect(s.transactions.length).toBe(count + 1);
    expect(s.transactions[0]).toMatchObject({ amount: 350, fromSaved: 350 });
  });

  it('deleting a set-aside entry takes it back off', () => {
    let s = reducer(start(), { type: 'ADD_PLANNED', payload: { name: 'Tyres', low: 400, how: 'save', saved: 0 } });
    const id = s.plannedExpenses[0].id;
    s = reducer(s, { type: 'SET_ASIDE_PLANNED', id, amount: 150 });
    s = reducer(s, { type: 'DELETE_TRANSACTION', id: s.transactions[0].id });
    expect(s.plannedExpenses[0].saved).toBe(0);
  });

  it('keeps a bad list from crashing on load', () => {
    const s = reducer(base(), { type: 'HYDRATE', payload: { ...base(), plannedExpenses: 'nope' } });
    expect(s.plannedExpenses).toEqual([]);
  });
});

describe('sync', () => {
  it('merges planned expenses by id and adds up set-asides from two devices', () => {
    const item = windshield({ saved: 100 });
    const b = { ...base(), plannedExpenses: [item], updatedAt: 1 };
    const local = { ...b, plannedExpenses: [{ ...item, saved: 150 }], updatedAt: 2 };
    const remote = { ...b, plannedExpenses: [{ ...item, saved: 180 }, { id: 'new', name: 'Dentist', low: 150 }], updatedAt: 3 };
    const m = mergeStates(b, local, remote);
    expect(m.plannedExpenses.find((x) => x.id === 'w').saved).toBe(230);
    expect(m.plannedExpenses.some((x) => x.id === 'new')).toBe(true);
  });
});
