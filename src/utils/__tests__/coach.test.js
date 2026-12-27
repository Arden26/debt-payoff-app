import { describe, it, expect } from 'vitest';
import { isOwed } from '../owed.js';
import { whatToCut, cutsForAi } from '../cuts.js';
import { coachPlan } from '../coach.js';
import { parseAsk, thinkLocally } from '../brain.js';
import { billsBetween } from '../freedom.js';
import { withoutBadAdvice } from '../../../server/aiPrompts.js';

const TODAY = '2026-12-27';
const day = (n) => { const d = new Date(`${TODAY}T12:00:00`); d.setDate(d.getDate() + n); return d.toISOString().slice(0, 10); };
const item = (id, name, amount, over = {}) => ({ id, name, amount, frequency: 'monthly', nextDate: day(4), category: 'Subscriptions', type: 'subscription', isActive: true, ...over });

/** Like the screenshot behind this (made-up names and amounts): a Klarna plan saved as a subscription. */
function sample({ pay = 900, ...over } = {}) {
  const transactions = [];
  for (let i = 0; i < 13; i++) transactions.push({ id: `inc${i}`, type: 'income', name: 'Paycheck', amount: pay, date: day(-7 * i - 3), category: 'Salary' });
  for (let i = 0; i < 40; i++) transactions.push({ id: `exp${i}`, type: 'expense', name: 'Grocer', amount: 14, date: day(-i), category: 'Food' });
  for (let i = 0; i < 4; i++) transactions.push({ id: `old${i}`, type: 'expense', name: 'Dance App', amount: 12, date: day(-30 * i - 2), category: 'Entertainment' });
  return {
    transactions,
    recurringItems: [
      item('k', 'Klarna (50.25 x 24)', 50.25), item('m', 'Movie Club', 20), item('b', 'Big Tool', 100),
      item('n', 'Home internet', 90, { type: 'bill', category: 'Utilities' }), item('r', 'Rent', 1000, { type: 'bill', category: 'Housing' }),
      item('off', 'Old Club', 30, { isActive: false }), item('y', 'Photo Cloud', 120, { frequency: 'yearly' }),
    ],
    debts: [{ id: 'd1', name: 'Klarna', balance: 900, apr: 32.99, minPayment: 50 }, { id: 'd2', name: 'Star Card', balance: 2000, apr: 24, minPayment: 60 }],
    savingsGoals: [], plannedExpenses: [], budgetCategories: [], bankLinks: [],
    settings: { extraDebtPayment: 0, debtStrategy: 'avalanche', incomeMode: 'mixed' },
    ...over,
  };
}

describe('money owed is never a subscription to cancel', () => {
  it.each([
    [{ name: 'Klarna (50.25 x 24)' }], [{ name: 'Sofa plan', debtId: 'd1' }], [{ name: 'Car loan' }],
    [{ name: 'STAR payment' }], [{ name: 'Anything', category: 'Debt Payment' }], [{ name: 'Two plans', debtIds: ['d1', 'd2'] }],
  ])('%o', (r) => expect(isOwed(r, sample().debts)).toBe(true));
  it.each(['Spotify', 'Movie Club', 'Card Game Monthly', 'Apple Music'])('%s can be cancelled', (name) => {
    expect(isOwed({ name }, [...sample().debts, { name: 'Apple Card' }])).toBe(false);
  });
  it('and the shortfall options don’t offer to pause it', () => {
    const kinds = Object.fromEntries(billsBetween(sample(), TODAY, day(10)).map((b) => [b.name, b.kind]));
    expect(kinds['Klarna (50.25 x 24)']).toBe('bill');
    expect(kinds['Movie Club']).toBe('subscription');
  });
});

describe('what could be cut', () => {
  it('lists real subscriptions at their real monthly price, dearest first', () => {
    const c = whatToCut(sample(), { today: TODAY });
    expect(c.subs.map((s) => [s.name, s.monthly, s.tracked])).toEqual([['Big Tool', 100, true], ['Movie Club', 20, true], ['Dance App', 12, false], ['Photo Cloud', 10, true]]);
    expect(c.total).toBe(142);
  });
  it('asks for a lower price without making one up', () => {
    expect(whatToCut(sample(), { today: TODAY }).asks).toEqual([{ id: 'n', name: 'Home internet', monthly: 90, tracked: true }]);
  });
  it('works with an empty app', () => {
    expect(coachPlan({ transactions: [], recurringItems: [], debts: [], settings: {} }, { today: TODAY })).toMatchObject({ subs: [], asks: [], total: 0, gap: 0, impact: null });
  });
});

describe('the coach', () => {
  it('never offers debt a saving while more goes out than comes in', () => {
    const short = coachPlan(sample({ pay: 60 }), { today: TODAY });
    expect(short.gap).toBeGreaterThan(0);
    expect(short.impact).toBe(null);
    const fine = coachPlan(sample({ pay: 1500 }), { today: TODAY });
    expect(fine.gap).toBe(0);
    expect(fine.impact.monthsSaved).toBeGreaterThan(0);
  });
  it('keeps to three moves', () => expect(coachPlan(sample({ pay: 60 }), { today: TODAY }).moves.length).toBeLessThanOrEqual(3));
});

describe('asking the assistant where to cut', () => {
  it.each(['Where can I cut costs?', 'how can I save money', 'which subscriptions should I cancel?', 'What can I cut back on?', 'ways to spend less', 'I am short every month. What would you get rid of?'])('%s', (q) => {
    expect(parseAsk(q)?.kind).toBe('cut');
  });
  it.each(['how do I save money for a house', 'cancel Movie Club', 'I spent $20 at Target'])('%s is something else', (q) => {
    expect(parseAsk(q)?.kind).not.toBe('cut');
  });
  it('answers from the same list, without the debt', () => {
    const a = thinkLocally('Where can I cut costs?', sample(), { today: TODAY });
    expect(a.text).toContain('$142 a month');
    expect(a.steps[0].title).toBe('Big Tool: $100 a month');
    expect(JSON.stringify(a)).not.toContain('Klarna');
  });
  it('says no to cancelling a debt, and what to do instead', () => {
    const a = thinkLocally('Should I cancel Klarna to free up some money?', sample(), { today: TODAY });
    expect(a.verdict).toBe('no');
    expect(a.text).toContain('$900 left');
  });
  it('gives the real price of a subscription', () => {
    expect(thinkLocally('should I cancel movie club?', sample(), { today: TODAY }).text).toContain('$20 a month');
  });
  it('never makes up a cheaper price', () => {
    expect(thinkLocally('Could I get cheaper internet, and how much would I save?', sample(), { today: TODAY }).text.match(/\$\d+/g)).toEqual(['$90']);
  });
  it('leaves what it can’t judge to the AI', () => {
    for (const q of ['Should I cancel my gym?', 'should I cancel rent', 'where are cheaper groceries?', 'Can I drop it?']) expect(thinkLocally(q, sample(), { today: TODAY })).toBe(null);
  });
  it('gives the AI the same list', () => {
    const c = cutsForAi(sample(), { today: TODAY });
    expect(c.canCancel).toContain('Big Tool: 100 a month');
    expect(JSON.stringify(c)).not.toContain('Klarna');
  });
});

describe('an AI answer that tells them to cancel a debt', () => {
  const facts = { debt: { debts: [{ name: 'Star Card (gold)' }] } };
  const clean = (reply, proposals = []) => withoutBadAdvice({ reply, proposals }, facts);
  it('loses that sentence', () => {
    expect(clean('Cancel Klarna to save $222 a month. Cancel Movie Club too, that frees $20.').reply).toBe('Cancel Movie Club too, that frees $20.');
    expect(clean('Two ideas:\n- Pause your Star Card.\n- Cancel Movie Club.').reply).toBe('Two ideas:\n- Cancel Movie Club.');
  });
  it('goes to another model when nothing is left', () => expect(clean('Canceling Klarna saves $222 a month.')).toBe(null));
  it('loses a real answer’s bad sentences (qwen3:4b, Dec 27 2026)', () => {
    expect(clean('You can cancel Klarna to free up $50 per month, but it will cost you $494 in interest if you don’t pay it off by Feb 2029. You have $14 today.').reply).toBe('You have $14 today.');
    expect(clean('You could save $20.88 a month by switching to a cheaper internet plan. Call them first.').reply).toBe('Call them first.');
  });
  it('keeps sums with a price they gave', () => {
    const t = 'Switching saves $30 a month.';
    expect(withoutBadAdvice({ reply: t, proposals: [] }, facts, [{ role: 'user', content: 'What if I switch to a $60 plan?' }]).reply).toBe(t);
  });
  it('keeps the truth', () => {
    for (const t of ['You can’t cancel Klarna, it’s money you owe.', 'Pay Klarna first.', 'Cancel Movie Club.\n\nThen put it on Klarna.']) expect(clean(t).reply).toBe(t);
  });
});
