import { describe, it, expect } from 'vitest';
import { madeUpSentences, withRealAmounts } from '../realAmounts.js';

const facts = {
  onHand: 477.45,
  money: { total: 857.45, cashAndChecking: 477.45, savings: 380 },
  month: { name: 'December', in: 820, out: 527.09, left: 292.91, daysLeft: 2 },
  payday: { date: '2027-01-01', inDays: 2, amount: 820 },
  debt: { total: 13240, minimums: 465, monthsToGo: 30, debts: [
    { name: 'Chase Visa', balance: 3200, apr: 24.99, minPayment: 95, dueDay: 15, creditLimit: 5000 },
    { name: 'Car loan', balance: 9800, apr: 7.5, minPayment: 310, dueDay: 2 },
    { name: 'Klarna', balance: 240, apr: 0, minPayment: 60, dueDay: 20 },
  ] },
  recurring: [{ name: 'Rent', amount: 1200, monthly: 1200 }, { name: 'Phone', amount: 55, monthly: 55 }, { name: 'Spotify', amount: 11.99, monthly: 11.99 }],
  goals: [{ name: 'Starter fund', target: 1000, saved: 260 }],
  moves: ['Backup is growing: Interest adds $11.37 a month.'],
  history: {
    months: [{ month: 'Dec 2026', in: 820, out: 527.09, topSpending: 'Shopping 128, Food 120' }, { month: 'Nov 2026', in: 3340, out: 2326.73, topSpending: 'Utilities 675, Food 406' }],
    paydays: [{ date: '2026-12-04', amount: 820 }, { date: '2026-11-27', amount: 835 }, { date: '2026-11-20', amount: 850 }],
    recent: ['2026-12-20 -23.50 Chipotle [Food]', '2026-12-18 -61.20 Shell [Transport]', '2026-12-15 -14.25 Chipotle [Food]', '2026-12-10 -82.10 Trader Joe\'s [Food]'],
  },
};
const bad = (question, reply) => madeUpSentences(reply, facts, [{ role: 'user', content: question }]);

describe('right answers pass', () => {
  it.each([
    ['what do I owe?', 'You owe $13,240 in all.\n- Chase Visa: $3,200\n- Car loan: $9,800'],
    ['how much do I have', 'You have $857 in all: $477.45 to spend and $380 in savings.'],
    ['what do my card and car loan cost', 'Chase Visa and Car loan take $405 a month.'], // two minimums added
    ['how far is my starter fund', 'You have $740 to go.'],
    ['chipotle lately?', 'You spent $37.75 at Chipotle in the last two weeks.'],
    ['food this month', 'You spent $119.85 on Food so far.'],
    ['what is rent a year', 'Rent is $14,400 a year.'],
    ['average paycheck?', 'Your last 3 paychecks averaged $835.'],
    ['what does my visa cost in interest', 'Chase Visa adds about $67 in interest each month.'],
    ['if I spend $200 what is left', 'You’d have $277.45 left.'],
    ['room on my card?', 'You have $1,800 of room on Chase Visa.'],
    ['rent and phone together?', 'Rent and Phone come to $1,255 a month.'],
    ['can I cover rent', 'Rent is $1,200 and you have $477.45. You’re $722.55 short.'],
    ['a tip?', 'You could start with $20 a paycheck.'],
    ['I got 1.5k from my aunt', 'With that $1,500 you’d have $1,977.45.'],
    ['when is rent due', 'Rent is due Jan 1.'],
  ])('%s: %s', (q, reply) => expect(bad(q, reply)).toEqual([]));
});

describe('made-up amounts don’t', () => {
  it.each([
    ['what do I owe?', 'You owe $99,999 in total.'],
    ['what do I owe on my visa?', 'You owe $4,150 on Chase Visa.'],
    ['how much do I have', 'You have $6,312.40 in checking.'],
    ['how much is my rent', 'Your rent is $1,350.'],
    ['what did I spend at chipotle', 'You spent $412.60 at Chipotle.'],
  ])('%s: %s', (q, reply) => expect(bad(q, reply)).toEqual([reply]));

  it('only the sentence with it is taken out', () => {
    const out = withRealAmounts({ reply: 'Your rent is $1,200. You owe $99,999 in total.', proposals: [] }, facts, []);
    expect(out.reply).toBe('Your rent is $1,200.');
  });
});
