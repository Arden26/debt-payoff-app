import { describe, it, expect } from 'vitest';
import { parseAsk, amountIn, thingIn, thinkLocally, allocate, nextMoves, movesForAi } from '../brain.js';
import { prepareProposal } from '../assistant.js';
import { buildFreedom } from '../freedom.js';

const TODAY = '2026-12-07';
const day = (n) => { const d = new Date(`${TODAY}T12:00:00`); d.setDate(d.getDate() + n); return d.toISOString().slice(0, 10); };

function sample(over = {}) {
  const transactions = [];
  for (let i = 0; i < 13; i++) transactions.push({ id: `inc${i}`, type: 'income', name: 'Paycheck', amount: 820, date: day(-7 * i - 3), category: 'Salary', incomeSource: 'cash' });
  for (let i = 0; i < 40; i++) transactions.push({ id: `exp${i}`, type: 'expense', name: i % 2 ? 'Chipotle' : 'Shell', amount: i % 2 ? 13.75 : 38.5, date: day(-i), category: i % 2 ? 'Food' : 'Transport' });
  return {
    transactions,
    recurringItems: [
      { id: 'r1', name: 'Rent', amount: 1200, frequency: 'monthly', nextDate: day(20), category: 'Housing', type: 'bill', isActive: true },
      { id: 'r2', name: 'Phone', amount: 55, frequency: 'monthly', nextDate: day(3), category: 'Utilities', type: 'bill', isActive: true },
      { id: 'r3', name: 'Paycheck', amount: 820, frequency: 'weekly', nextDate: day(4), category: 'Salary', type: 'income', isActive: true },
    ],
    savingsGoals: [{ id: 'g1', name: 'Starter fund', targetAmount: 1000, currentAmount: 200, starter: true }],
    debts: [
      { id: 'd1', name: 'Chase Visa', balance: 3200, apr: 24.99, minPayment: 95, dueDay: 15 },
      { id: 'd2', name: 'Car loan', balance: 9800, apr: 7.5, minPayment: 310, dueDay: 2 },
    ],
    plannedExpenses: [],
    budgetCategories: [{ name: 'Food', limit: 300 }],
    bankLinks: [],
    settings: { extraDebtPayment: 50, debtStrategy: 'avalanche', incomeMode: 'mixed', onHand: { amount: 640, at: day(-2) } },
    ...over,
  };
}

const ask = (q, s = sample()) => thinkLocally(q, s, { today: TODAY });

describe('understanding the question', () => {
  it('reads amounts', () => {
    expect(amountIn('can I afford $1,200?')).toBe(1200);
    expect(amountIn('got 300 dollars')).toBe(300);
    expect(amountIn('a $1.5k bonus')).toBe(1500);
    expect(amountIn('$49.99 game')).toBe(49.99);
    expect(amountIn('no money here')).toBe(null);
  });
  it('reads what they want to buy', () => {
    expect(thingIn('Can I afford $200 on shoes this week?')).toBe('shoes');
    expect(thingIn('can I afford a new laptop for $800')).toBe('new laptop');
    expect(thingIn('can I afford $50?')).toBe(null);
  });
  it('picks the decision', () => {
    expect(parseAsk('Can I afford $200 on shoes?').kind).toBe('afford');
    expect(parseAsk('Should I buy a $900 laptop?').kind).toBe('afford');
    expect(parseAsk('I got a $1,500 tax refund, where should it go?').kind).toBe('spare');
    expect(parseAsk('what should I do with $300').kind).toBe('spare');
    expect(parseAsk('Should I pay off my card or save?').kind).toBe('payOrSave');
    expect(parseAsk('save or pay down debt?').kind).toBe('payOrSave');
    expect(parseAsk('What if I paid $100 more a month?')).toMatchObject({ kind: 'extra', amount: 100, per: 1 });
    expect(parseAsk('what if I put an extra $25 a week on debt')).toMatchObject({ kind: 'extra', per: 52 / 12 });
    expect(parseAsk('which debt should I pay first?').kind).toBe('whichDebt');
    expect(parseAsk('snowball or avalanche?').kind).toBe('whichDebt');
    expect(parseAsk('What should I do next?').kind).toBe('next');
    expect(parseAsk('any advice?').kind).toBe('next');
  });
  it('leaves everything else to the chat AI', () => {
    expect(parseAsk('can I afford rent?')).toBe(null); // no amount
    expect(parseAsk('Add my Chase card, $2,400 at 24.99%')).toBe(null);
    expect(parseAsk('How did I do between my last two paychecks?')).toBe(null);
    expect(parseAsk('What’s due this week?')).toBe(null);
    expect(parseAsk('')).toBe(null);
  });
});

describe('can I afford it', () => {
  it('matches Safe to spend and shows the working', () => {
    const s = sample();
    const f = buildFreedom(s, { today: TODAY });
    const r = ask('can i afford $40 for dinner tonight', s);
    expect(r.verdict).toBe('yes');
    const spare = f.safe.fromMoney.total - f.safe.floor.perDay * f.safe.days;
    expect(r.lines.find(([k]) => k === 'Spare until payday')[1]).toBe(`$${Math.round(spare)}`);
    expect(r.text).toMatch(/^Yes\. After dinner \(\$40\)/);
  });
  it('is honest when it only fits by skipping savings', () => {
    const r = ask('Can I afford $200 on shoes this week?', { ...sample(), settings: { ...sample().settings, planChoice: 'reconstruction' } });
    expect(r.verdict).toBe('tight');
    expect(r.text).toMatch(/dipping into/);
  });
  it('says no, and offers to plan for it', () => {
    const s = sample();
    const r = ask('can I afford a new laptop for $900', s);
    expect(r.verdict).toBe('no');
    expect(r.text).toMatch(/short/);
    expect(r.proposals[0]).toMatchObject({ kind: 'add_planned', name: 'New laptop', amount: 900 });
    expect(prepareProposal(r.proposals[0], s, { today: TODAY })).toBeTruthy();
    expect(r.lines.some(([k]) => /Chase Visa/.test(k))).toBe(true);
  });
  it('asks for numbers when it has none', () => {
    const r = ask('can I afford $50?', { transactions: [], recurringItems: [], savingsGoals: [], debts: [], budgetCategories: [], settings: {} });
    expect(r.verdict).toBe('info');
    expect(r.text).toMatch(/money on hand/);
  });
});

describe('where spare money goes', () => {
  it('starter fund first, then the costliest debt', () => {
    const steps = ask('I got a $1,500 tax refund, where should it go?').steps;
    expect(steps.map((x) => x.id)).toEqual(['starter', 'debt:d1']);
    expect(steps[0].amount).toBe(800);
    expect(steps[1].amount).toBe(700);
    expect(steps[1].interestSaved).toBeGreaterThan(0);
  });
  it('bills behind come before everything', () => {
    const s = sample();
    s.recurringItems.push({ id: 'r9', name: 'Electric', amount: 90, frequency: 'monthly', nextDate: day(-40), category: 'Utilities', type: 'bill', isActive: true });
    const steps = ask('what should I do with $500', s).steps;
    expect(steps[0].id).toBe('behind:r9');
    expect(steps[0].amount).toBe(180);
  });
  it('does not count a missed bill twice (the forecast already has it as due today)', () => {
    const s = sample();
    s.recurringItems[0].nextDate = day(-6); // Rent, missed
    const warn = buildFreedom(s, { today: TODAY }).forecast.warning;
    expect(warn.short).toBeGreaterThan(0);
    const steps = allocate(s, 5000, { today: TODAY });
    expect(steps[0]).toMatchObject({ id: 'behind:r1', amount: 1200 });
    const gap = steps.find((x) => x.id === 'short')?.amount ?? 0;
    expect(gap).toBeCloseTo(Math.max(0, warn.short - 1200), 1);
    const r = ask('can I afford $40 for dinner?', s);
    expect(r.verdict).toBe('no');
    expect(r.proposals).toEqual([]);
  });
  it('never pays down debt cheaper than savings', () => {
    const s = sample({ savingsGoals: [{ id: 'g1', name: 'Starter fund', targetAmount: 1000, currentAmount: 1000, starter: true }] });
    s.debts = [{ id: 'd3', name: 'Student loan', balance: 5000, apr: 3, minPayment: 60, dueDay: 5 }];
    const steps = allocate(s, 400, { today: TODAY });
    expect(steps.map((x) => x.id)).toEqual(['save']);
  });
  it('with no amount, uses what is spare before payday', () => {
    const r = ask('what should I do with my extra money?');
    expect(r.text).toMatch(/spare until payday/);
    expect(r.steps.length).toBeGreaterThan(0);
  });
});

describe('other decisions', () => {
  it('pay off or save: fund first, then the debt, then savings when the debt is cheap', () => {
    expect(ask('Should I pay off my card or save?').text).toMatch(/^Save first/);
    const full = sample({ savingsGoals: [{ id: 'g1', name: 'Starter fund', targetAmount: 1000, currentAmount: 1000, starter: true }] });
    expect(ask('Should I pay off my card or save?', full).text).toMatch(/^Pay down Chase Visa/);
    full.debts = [{ id: 'd3', name: 'Student loan', balance: 5000, apr: 3, minPayment: 60, dueDay: 5 }];
    expect(ask('Should I pay off my card or save?', full).text).toMatch(/^Save\./);
  });
  it('extra each month: sooner and cheaper, with a card to save it', () => {
    const s = sample();
    const r = ask('What if I paid $100 more a month?', s);
    expect(r.text).toMatch(/months? sooner/);
    expect(r.proposals[0]).toEqual({ kind: 'set_extra_debt', amount: 150 });
    expect(prepareProposal(r.proposals[0], s)).toBeTruthy();
    expect(ask('what if I put an extra $25 a week on debt', s).text).toMatch(/^\$25 a week is about \$108 a month/);
  });
  it('which debt first', () => {
    expect(ask('which debt should I pay first?').text).toMatch(/^Chase Visa first/);
  });
  it('next moves, most important first, and short lines for the AI', () => {
    const moves = nextMoves(sample(), { today: TODAY });
    expect(moves[0].id).toBe('starter');
    expect(moves.length).toBeLessThanOrEqual(4);
    expect(movesForAi(sample(), { today: TODAY })[0]).toMatch(/starter fund/i);
  });
  it('never crashes on an empty account', () => {
    const empty = { transactions: [], recurringItems: [], savingsGoals: [], debts: [], budgetCategories: [], settings: {} };
    for (const q of ['what should I do next?', 'which debt first?', 'pay off debt or save?', 'what if I paid $50 more a month', 'I got $200 extra, where should it go?']) {
      expect(() => ask(q, empty)).not.toThrow();
    }
  });
});
