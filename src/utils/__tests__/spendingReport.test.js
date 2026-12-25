import { describe, it, expect } from 'vitest';
import { spendingIn, withSpending, withSpendingCard } from '../spendingReport.js';
import { parseAsk } from '../brain.js';
import { prepareProposal } from '../assistant.js';

const TODAY = new Date(2026, 11, 25, 12);
const STATE = {
  transactions: [{ id: 'a', type: 'expense', name: 'Shell', amount: 31, date: '2026-12-25', category: 'Transport' }],
  debts: [{ id: 'd', name: 'Chase Visa', balance: 500, apr: 20, minPayment: 30 }],
  recurringItems: [{ id: 'r', name: 'Netflix', amount: 15.49, isActive: true }],
  plannedExpenses: [], savingsGoals: [], settings: {},
};
const read = (q) => spendingIn(q, STATE, { today: TODAY });

describe('spending mentioned along with a question', () => {
  it.each([
    ['I spent 23.50 at Chipotle, am I ok until payday?', 'Chipotle', 23.5, '2026-12-25', 'am I ok until payday?'],
    ['I just spent $40 on gas and can I still buy lunch?', 'Gas', 40, '2026-12-25', 'can I still buy lunch?'],
    ['spent 12 at Trader Joe’s yesterday. How’s this month going?', "Trader Joe's", 12, '2026-12-24', "How's this month going?"],
    ['Am I ok until payday? I spent $1,200.75 at Best Buy', 'Best Buy', 1200.75, '2026-12-25', 'Am I ok until payday?'],
    ['I paid 60 for groceries. Can I afford $200 shoes?', 'Groceries', 60, '2026-12-25', 'Can I afford $200 shoes?'],
    ['I bought new tires for $400, what should I do next?', 'Tires', 400, '2026-12-25', 'what should I do next?'],
    ['I’ve spent 15 bucks at CVS this morning, what can I spend today?', 'CVS', 15, '2026-12-25', 'what can I spend today?'],
    ['spent 12 at CVS', 'CVS', 12, '2026-12-25', ''],
  ])('%s', (q, name, amount, date, rest) => {
    const r = read(q);
    expect(r?.proposal).toMatchObject({ kind: 'add_transaction', type: 'expense', name, amount, date });
    expect(r.rest).toBe(rest);
    expect(prepareProposal(r.proposal, STATE, { today: TODAY }).actions[0].payload).toMatchObject({ name, amount, date });
  });

  it.each([
    'I spent 400 on food this month, is that ok?',
    'I spent 400 on food, is that too much?',
    'I spent 20 at Chipotle and 30 at Target, am I ok?',
    'I spent about 40 at Target, am I ok?',
    'I spent 40 at Target last week, am I ok?',
    'I spent 40 at Target on Monday, am I ok?',
    'I spent 40 at Target on my Chase card, am I ok?',
    'I spent 40 at Target with Klarna, am I ok?',
    'I spent 23.505 at Chipotle, am I ok?',
    'I spent 2 hours at Target, am I ok?',
    'I spent 40 at Target?',
    'If I spent 40 at Target would I be ok?',
    'Should I have spent 40 at Target?',
    'I never spent 40 at Target, why is it there?',
    'Why does it say I spent 40 at Target?',
    'I spent 40 at Target, delete it',
    'I spent 40 at Target twice, is that right?',
    'I paid 95 for Chase Visa, am I ok?',
    'I paid 15.49 for Netflix, am I ok?',
    'I paid 50 to John, am I ok?',
    'I paid $300 on my card, what next?',
    'My wife spent 40 at Target, am I ok?',
    'I spent 40 on it, am I ok?',
    'I spent €40 at Aldi, am I ok?',
    'I spent 5k at Ikea, am I ok?',
    'I spent 31 at Shell, am I ok?', // already logged today
    'I spent 40 at Target, then paid 20 for parking, am I ok?',
    'Can I spend $40 at Target?',
    'Where does most of my money go?',
  ])('leaves it to the AI: %s', (q) => expect(read(q)).toBeNull());

  it('uses the category they chose for that place before', () => {
    const history = ['1', '2', '3'].map((n) => ({ id: n, type: 'expense', name: 'Chipotle', amount: 9, date: `2026-11-0${n}`, category: 'Shopping', categoryConfirmed: true }));
    expect(spendingIn('I spent 23.50 at Chipotle, am I ok?', { ...STATE, transactions: history }, { today: TODAY }).proposal.category).toBe('Shopping');
  });

  it('is counted in the app’s own answer', () => {
    const r = read('I spent 23.50 at Chipotle, what can I spend today?');
    expect(withSpending(STATE, r).transactions[0]).toMatchObject({ name: 'Chipotle', amount: 23.5, date: '2026-12-25' });
    expect(STATE.transactions).toHaveLength(1);
  });

  it('adds the card only when the AI forgot it', () => {
    const r = read('I spent 23.50 at Chipotle, am I ok until payday?');
    const forgot = withSpendingCard({ reply: 'You’re fine.', proposals: [] }, r);
    expect(forgot.proposals).toEqual([r.proposal]);
    expect(forgot.reply).toBe('You’re fine.\n\nTap Add to log the $23.50 at Chipotle.');
    const had = { reply: 'Tap Add.', proposals: [{ kind: 'add_transaction', name: 'Chipotle Grill', amount: 23.5 }] };
    expect(withSpendingCard(had, r)).toBe(had);
    expect(withSpendingCard(had, null)).toBe(had);
  });

  it('the money brain no longer takes spent money for something to buy', () => {
    expect(parseAsk('I just paid 60 for groceries. can I afford $200 shoes?')).toBeNull();
    expect(parseAsk('can I afford $200 shoes?')).toMatchObject({ kind: 'afford', amount: 200 });
  });
});
