import { describe, it, expect } from 'vitest';
import { debtPayments, billsBetween, buildFreedom } from '../freedom.js';
import { debtSchedule, debtDueDates, perMonthFrom, perPaymentFrom, usualMonthlyOut } from '../debtSchedule.js';
import { getUpcomingReminders } from '../reminders.js';
import { addDays } from '../formatters.js';

const TODAY = '2026-12-10'; // a Thursday; weekly pay lands Fridays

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
    settings: { incomeMode: 'cash', extraDebtPayment: 0, debtStrategy: 'avalanche', planChoice: 'ideal' },
    ...over,
  };
}

const card = { id: 'card', name: 'Visa', balance: 3000, apr: 24.99, minPayment: 90, dueDay: 28 };
const loan = { id: 'loan', name: 'Car loan', balance: 6000, apr: 6, minPayment: 250, dueDay: 12 };

describe('debtSchedule', () => {
  it('monthly due day: this month, or next once the minimum is paid', () => {
    expect(debtSchedule(card, base(), TODAY)).toMatchObject({ frequency: 'monthly', next: '2026-12-28', amount: 90, source: 'dueDay' });
    const paid = base({ transactions: [...weeklyPay(), { id: 'p', type: 'expense', category: 'Debt Payment', amount: 90, date: '2026-12-05', debtId: 'card' }] });
    expect(debtSchedule(card, paid, TODAY).next).toBe('2027-01-28');
  });

  it('a weekly debt pays each week from its next date', () => {
    const d = { id: 'w', name: 'Furniture plan', balance: 400, apr: 0, minPayment: perMonthFrom(25, 'weekly'), payFrequency: 'weekly', payAmount: 25, nextDue: '2026-12-01' };
    const s = debtSchedule(d, base(), TODAY);
    // Dec 1 and Dec 8 went by without a linked payment: the Dec 8 one is late.
    expect(s).toMatchObject({ frequency: 'weekly', amount: 25, late: true, dueDate: '2026-12-08', next: TODAY });
    const dates = debtDueDates(d, base(), TODAY, '2026-12-31').map((x) => x.date);
    expect(dates).toEqual([TODAY, '2026-12-15', '2026-12-22', '2026-12-29']);
  });

  it('a yearly debt shows up once, on its date', () => {
    const d = { id: 'y', name: 'Tax plan', balance: 1200, apr: 0, minPayment: 50, payFrequency: 'yearly', payAmount: 600, nextDue: '2026-12-20' };
    expect(debtDueDates(d, base(), TODAY, '2027-06-30')).toEqual([{ date: '2026-12-20', amount: 600, frequency: 'yearly' }]);
  });

  it('Klarna pay-in-4: the real instalment every two weeks, not a monthly amount', () => {
    const tx = [...weeklyPay(), { id: 'k1', type: 'expense', name: 'Klarna', category: 'Shopping', amount: 40, date: '2026-11-20' }, { id: 'k2', type: 'expense', name: 'Klarna', category: 'Shopping', amount: 40, date: '2026-12-04' }];
    const d = { id: 'k', name: 'Klarna (4 × $40)', balance: 80, apr: 0, minPayment: 80, dueDay: 20, klarnaKey: 'klarna:40:2026-11-20', klarnaCadence: 'biweekly' };
    const s = debtSchedule(d, base({ transactions: tx }), TODAY);
    expect(s).toMatchObject({ frequency: 'biweekly', amount: 40, next: '2026-12-18', left: 2, source: 'klarna' });
    expect(debtDueDates(d, base({ transactions: tx }), TODAY, '2027-02-01').map((x) => x.date)).toEqual(['2026-12-18', '2027-01-01']);
  });

  it('a recurring payment linked to the debt is the schedule', () => {
    const st = base({ recurringItems: [{ id: 'r', isActive: true, type: 'bill', name: 'Car loan', amount: 125, frequency: 'biweekly', nextDate: '2026-12-16', debtId: 'loan' }], debts: [loan] });
    expect(debtSchedule(loan, st, TODAY)).toMatchObject({ frequency: 'biweekly', amount: 125, next: '2026-12-16', source: 'recurring' });
    // billsBetween lists it once, from the recurring item.
    expect(billsBetween(st, TODAY, '2026-12-31').filter((b) => b.debtId === 'loan').map((b) => b.date)).toEqual(['2026-12-16', '2026-12-30']);
  });

  it('converts between monthly and per-payment amounts', () => {
    expect(perMonthFrom(100, 'weekly')).toBeCloseTo(433.33, 2);
    expect(perPaymentFrom(1200, 'yearly')).toBe(14400);
    expect(perPaymentFrom(130, 'biweekly')).toBe(60);
  });

  it('reminders use the schedule too', () => {
    const d = { id: 'w', name: 'Furniture plan', balance: 400, apr: 0, minPayment: 108, payFrequency: 'weekly', payAmount: 25, nextDue: addDays(new Date().toISOString().slice(0, 10), 3) };
    const r = getUpcomingReminders(base({ debts: [d] }), { withinDays: 14 }).find((x) => x.id === 'debt-w');
    expect(r.amount).toBe(25);
  });
});

describe('debtPayments', () => {
  it('puts each payment on the paycheck before it, due-soon first, then the extra on the focus debt', () => {
    const st = base({ debts: [card, loan], recurringItems: [{ id: 'net', isActive: true, type: 'subscription', name: 'Netflix', amount: 15, frequency: 'monthly', nextDate: '2026-12-13' }] });
    const p = debtPayments(st, { today: TODAY });
    expect(p.ready).toBe(true);
    expect(p.cadence.days).toBe(7);
    const [now, pay1, pay2] = p.windows;
    // Payday Fri Dec 11: before it nothing's due.
    expect(now.due).toEqual([]);
    // Dec 11 paycheck covers Dec 11–17: Car loan (Dec 12) and Netflix (Dec 13), soonest first.
    expect(pay1.payday).toBe('2026-12-11');
    expect(pay1.due.map((d) => d.name)).toEqual(['Car loan', 'Netflix']);
    expect(pay1.debtDue.map((d) => d.name)).toEqual(['Car loan']);
    expect(pay1.otherTotal).toBe(15);
    expect(pay2.payday).toBe('2026-12-18');
    // The extra goes on the highest-rate debt (avalanche), whose payment isn't due yet.
    expect(p.focus.name).toBe('Visa');
    expect(p.focus.nextDue).toBe('2026-12-28');
    expect(p.planExtra).toBeGreaterThan(0);
    // Car loan week: what's due uses this paycheck's debt money, so no extra; next week makes it up.
    expect(pay1.extraTotal).toBe(0);
    expect(pay1.note).toMatch(/Car loan/);
    expect(pay2.extras[0]).toMatchObject({ debtId: 'card' });
    expect(pay2.extraTotal).toBeCloseTo(p.planExtra, 1);
  });

  it('a big yearly bill on one paycheck holds the extra back', () => {
    const st = base({
      debts: [card],
      recurringItems: [{ id: 'ins', isActive: true, type: 'bill', name: 'Car insurance', amount: 900, frequency: 'yearly', nextDate: '2026-12-15' }],
    });
    const p = debtPayments(st, { today: TODAY });
    const pay1 = p.windows[1];
    expect(pay1.due[0].name).toBe('Car insurance');
    expect(pay1.bump).toBeTruthy();
    expect(pay1.extraTotal).toBe(0);
    expect(pay1.note).toMatch(/Car insurance \(yearly\)/);
    // Not set aside for again later: it's already on this paycheck.
    expect(p.later).toEqual([]);
  });

  it('sets aside for a yearly payment coming in a few months', () => {
    const st = base({ debts: [card], recurringItems: [{ id: 'reg', isActive: true, type: 'bill', name: 'Car registration', amount: 300, frequency: 'yearly', nextDate: '2027-02-20' }] });
    const p = debtPayments(st, { today: TODAY });
    expect(p.later).toHaveLength(1);
    expect(p.later[0]).toMatchObject({ name: 'Car registration', often: 'yearly' });
    expect(p.later[0].perPaycheck).toBeCloseTo(300 / p.later[0].paychecks, 2);
  });

  it('irregular pay: the week after payday is covered by the paycheck before it', () => {
    // Pay swings between $200 and $1,200.
    const tx = weeklyPay().map((t, i) => ({ ...t, amount: i % 2 ? 200 : 1200 }));
    const st = base({ transactions: tx, debts: [loan] });
    const p = debtPayments(st, { today: TODAY });
    expect(p.irregular).toBe(true);
    // Car loan due Dec 12 is a day after the Dec 11 payday: covered from now, marked early.
    expect(p.windows[0].due.map((d) => d.name)).toEqual(['Car loan']);
    expect(p.windows[0].due[0].early).toBe(true);
  });

  it('late payments come first', () => {
    const d = { id: 'w', name: 'Furniture plan', balance: 400, apr: 0, minPayment: 108, payFrequency: 'weekly', payAmount: 25, nextDue: '2026-12-01' };
    const st = base({ debts: [card, d], recurringItems: [{ id: 'net', isActive: true, type: 'subscription', name: 'Netflix', amount: 15, frequency: 'monthly', nextDate: TODAY }] });
    const now = debtPayments(st, { today: TODAY }).windows[0];
    expect(now.due[0]).toMatchObject({ name: 'Furniture plan', late: true });
  });

  it('is not ready without debts, and buildFreedom carries it', () => {
    expect(debtPayments(base(), { today: TODAY }).ready).toBe(false);
    expect(buildFreedom(base({ debts: [card] }), { today: TODAY }).payments.ready).toBe(true);
  });

  it('usualMonthlyOut counts a yearly bill as a twelfth', () => {
    const st = base({ debts: [card], recurringItems: [{ id: 'ins', isActive: true, type: 'bill', name: 'Ins', amount: 1200, frequency: 'yearly', nextDate: '2027-03-01' }] });
    expect(usualMonthlyOut(st, new Date(2026, 11, 10))).toBe(190);
  });
});
