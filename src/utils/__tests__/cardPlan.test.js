import { describe, it, expect } from 'vitest';
import { thinkLocally, planForAi } from '../brain.js';
import { findCardPlan } from '../cardPlan.js';

const today = '2026-12-24';
const PLAN = 'I’ve 300 for debt what should I tackle next I was thing payoff some of BofA credit card that stands at 500 something rn and then use it for school payment which will give me some cash back';
const FOLLOW = 'Should I do that or do I have more urgent debt to pay';

const sample = ({ card = {}, school = {}, ...over } = {}) => ({
  transactions: [], savingsGoals: [], plannedExpenses: [], budgetCategories: [],
  recurringItems: [{ id: 'r1', name: 'Phone', amount: 55, frequency: 'monthly', nextDate: '2027-01-05', category: 'Utilities', type: 'bill', isActive: true }],
  debts: [
    { id: 'a', name: 'BofA credit card', balance: 540, apr: 24.99, minPayment: 35, dueDay: 1, kind: 'card', creditLimit: 900, ...card },
    { id: 'b', name: 'School', balance: 1840, apr: 0, minPayment: 460, dueDay: 1, kind: 'loan', ...school },
    { id: 'c', name: 'Klarna', balance: 180, apr: 0, minPayment: 45, dueDay: 5, kind: 'bnpl' },
  ],
  settings: {}, ...over,
});
const ask = (q, s = sample(), earlier = []) => thinkLocally(q, s, { today, earlier });

describe('a plan in two steps: pay the card, then use it for a bill', () => {
  it('reads the plan out of a rambling message', () => {
    expect(findCardPlan(PLAN, sample())).toMatchObject({ pay: 300, charge: null, card: { id: 'a' }, target: { id: 'b' } });
    expect(findCardPlan('pay $300 on my bank of america card then charge school to it', sample())).toMatchObject({ pay: 300, target: { id: 'b' } });
    expect(findCardPlan('put 100 on BofA and use it for the phone bill', sample())).toMatchObject({ pay: 100, target: { id: 'r1' } });
  });

  it('says it works, with the dates, the room and the cost', () => {
    const r = ask(PLAN);
    expect(r).toMatchObject({ kind: 'cardPlan', verdict: 'yes' });
    expect(r.text).toMatch(/^Yes, that plan works\. School isn’t due until Fri, Jan 1, so you have 8 days/);
    expect(r.text).toContain('owing $700');
    expect(r.text).toContain('$9.58 a month');
    expect(r.steps.map((s) => s.amount)).toEqual([300, undefined, 460]);
    expect(r.steps[1].title).toContain('$660');
    expect(r.steps[2].title).toContain('Wed, Dec 30');
  });

  it('a follow-up still means the plan, and gets the same verdict', () => {
    const r = ask(FOLLOW, sample(), [PLAN]);
    expect(r.text).toMatch(/^Yes, that plan works/);
    expect(r.text).toContain('no missed bills');
    expect(r.steps).toEqual([]);
    expect(ask('so the first plan works?', sample(), [PLAN, FOLLOW]).verdict).toBe('yes');
    // Nothing to refer back to, or another debt brought in: not ours.
    expect(ask(FOLLOW)).toBe(null);
    expect(findCardPlan('should I do that or pay Klarna', sample(), { earlier: [PLAN] })).toBe(null);
  });

  it('says no when the bill doesn’t fit on the card, and what would make it fit', () => {
    const r = ask(PLAN, sample({ card: { creditLimit: 600 } }));
    expect(r.verdict).toBe('no');
    expect(r.text).toContain('$360 of room');
    expect(r.text).toContain('$100 more');
  });

  it('asks them to check the room when the limit isn’t known', () => {
    const r = ask(PLAN, sample({ card: { creditLimit: 0 } }));
    expect(r.verdict).toBe('tight');
    expect(r.steps[1].detail).toContain('needs $460 free');
  });

  it('says there isn’t time when the bill is due tomorrow', () => {
    expect(ask(PLAN, sample({ school: { dueDay: 25 } })).text).toContain('There isn’t time');
  });

  it('puts a missed bill first', () => {
    const s = sample();
    s.recurringItems.push({ id: 'r2', name: 'Rent', amount: 900, frequency: 'monthly', nextDate: '2026-12-10', category: 'Housing', type: 'bill', isActive: true });
    const r = ask(PLAN, s);
    expect(r.text).toContain('$900 behind on Rent');
    expect(r.verdict).toBe('tight');
  });

  it('leaves other messages alone', () => {
    for (const q of ['pay $300 on BofA', 'I paid 300 on BofA and used it for groceries', 'pay school $300 and use BofA for gas', 'use BofA for school', 'log $300 paid to BofA then use it for school', 'how much did I spend at Shell?']) {
      expect(ask(q)?.kind, q).not.toBe('cardPlan');
    }
  });

  it('leaves loosely worded questions about the plan to the chat AI', () => {
    expect(ask('Is the cash back worth the interest?', sample(), [PLAN])).toBe(null);
    expect(ask('which debt should I pay first?', sample(), [PLAN]).kind).toBe('whichDebt');
  });

  it('hands the worked-out plan to the chat AI', () => {
    expect(planForAi([PLAN, 'and what about interest?'], sample(), { today })).toMatchObject({ daysToDoBoth: 8, chargeFits: true, roomOnCardAfterStep1: 660, cardOwesAtEnd: 700 });
    expect(planForAi(['hello'], sample(), { today })).toBe(null);
  });
});
