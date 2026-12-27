/** Made-up questions about e2e/fixtures.js `full` (today is Mon Dec 7 2026), each with what a right answer has. */
const says = (...parts) => (o) => !o.proposals.length && parts.every((p) => (p instanceof RegExp ? p.test(o.reply) : o.reply.replace(/,/g, '').includes(String(p))));
const makes = (want) => (o) => o.proposals.length === 1 && Object.entries(want).every(([k, v]) => (v instanceof RegExp ? v.test(o.proposals[0][k] ?? '') : o.proposals[0][k] === v));

export const CHAT = [
  { ask: 'My phone bill is 65 now', ok: makes({ kind: 'update_recurring', name: /phone/i, newAmount: 65 }) },
  { ask: 'I cancelled Spotify, remove it', ok: makes({ kind: 'delete_recurring', name: /spotify/i }) },
  { ask: 'Add Netflix, 15.49 a month on the 20th', ok: makes({ kind: 'add_recurring', name: /netflix/i, amount: 15.49, frequency: 'monthly', date: '2026-12-20' }) },
  { ask: 'Add my Amex, $1,850 at 21.99%, $40 minimum due on the 9th', ok: makes({ kind: 'add_debt', name: /amex/i, balance: 1850, apr: 21.99, minPayment: 40, dueDay: 9 }) },
  { ask: 'My Chase Visa balance is 3050 now', ok: makes({ kind: 'update_debt', balance: 3050 }) },
  { ask: 'Set my food budget to 400', ok: makes({ kind: 'set_budget', category: 'Food', amount: 400 }) },
  { ask: 'I got paid 835 on Friday', ok: makes({ kind: 'add_transaction', type: 'income', amount: 835, date: '2026-12-04' }) },
  { ask: 'I need new tires, probably 400 to 600, pretty soon', ok: makes({ kind: 'add_planned', name: /tire/i, amount: 400, maxAmount: 600 }) },
  { ask: 'How much did I spend on food last week?', ok: null },
  { ask: 'How did I do last month?', ok: null },
  { ask: 'What did I spend at Target this month?', ok: null },
  { ask: 'How much is left on my car loan?', ok: says('9800') },
  { ask: 'Which of my cards has the highest interest rate?', ok: says('Chase Visa', '24.99') },
  { ask: 'When will I be debt free?', ok: says(/20\d\d/) },
  { ask: 'Am I behind on anything?', ok: says(/rent/i, '1200') },
  { ask: 'How close am I to my starter fund goal?', ok: says('260', '1000') },
  { ask: 'Any tips to get out of debt faster?', ok: says(/visa|extra|rent/i) },
  { ask: 'What is my credit score?', ok: says(/doesn|don|isn|not|no /i) },
];

// Filled in from the data by the app's own maths would only test itself, so these are added up here.
import { SCENARIOS } from '../../e2e/fixtures.js';
const spent = (test) => Math.round(SCENARIOS.full().transactions.filter((t) => t.type === 'expense' && test(t)).reduce((n, t) => n + t.amount, 0) * 100) / 100;
const between = (a, b) => (t) => t.date >= a && t.date <= b;
CHAT.find((t) => /food last week/.test(t.ask)).ok = says(spent((t) => t.category === 'Food' && between('2026-11-30', '2026-12-06')(t)));
CHAT.find((t) => /last month/.test(t.ask)).ok = says(spent(between('2026-11-01', '2026-11-30')));
CHAT.find((t) => /at Target/.test(t.ask)).ok = says(spent((t) => t.name === 'Target' && between('2026-12-01', '2026-12-07')(t)));

// Written after the prompts were settled, and not to be tuned for: how it does on things it hasn't been fitted to.
CHAT.push(...[
  { ask: 'rent went up to 1275', ok: makes({ kind: 'update_recurring', name: /rent/i, newAmount: 1275 }) },
  { ask: 'spent 42.10 at Costco yesterday', ok: makes({ kind: 'add_transaction', name: /costco/i, amount: 42.1, type: 'expense', date: '2026-12-06' }) },
  { ask: 'Can you add my gym, 29 a month?', ok: makes({ kind: 'add_recurring', name: /gym/i, amount: 29, frequency: 'monthly' }) },
  { ask: 'I owe my brother 300', ok: makes({ kind: 'add_debt', name: /brother/i, balance: 300 }) },
  { ask: 'I want to save 2000 for a trip to Mexico', ok: makes({ kind: 'add_goal', name: /mexico|trip/i, amount: 2000 }) },
  { ask: 'put 75 extra toward debt every month', ok: makes({ kind: 'set_extra_debt', amount: 75 }) },
  { ask: 'I paid 60 on Klarna today', ok: makes({ kind: 'add_transaction', amount: 60, type: 'expense', debt: /klarna/i }) },
  { ask: 'how much do I owe in total', ok: says('13240') },
  { ask: 'when is my phone bill due and how much is it?', ok: says('55', /12/) },
  { ask: 'what is my minimum on the Chase card', ok: says('95') },
  { ask: 'when do I get paid next', ok: says(/11|4 days/) },
  { ask: 'how much can I still put on my Chase Visa?', ok: says('1800') },
].map((t) => ({ ...t, fresh: true })));

const RECEIPT = 'TRADER JOE\'S #552\n1095 HYDE ST SAN FRANCISCO\n12/05/2026  6:14 PM\nBANANAS  1.45\nOAT MILK  3.99\nSOURDOUGH  4.49\nSUBTOTAL  9.93\nTAX  0.00\nTOTAL  $9.93\nVISA ************1204\nTHANK YOU';
CHAT.push(
  { ask: '(photo)', photo: RECEIPT, ok: makes({ kind: 'add_transaction', name: /trader/i, amount: 9.93, category: 'Food', date: '2026-12-05' }) },
  { ask: 'add this bill', photo: 'CITY WATER DEPARTMENT\nAccount 00-1234\nService address 12 Elm St\nBilling period Nov 1 - Nov 30\nPrevious balance  42.10\nPayments  -42.10\nCurrent charges  47.85\nAMOUNT DUE  $47.85\nDUE DATE  12/22/2026', ok: makes({ kind: /add_recurring|add_transaction/, name: /water/i, amount: 47.85 }) },
  { ask: 'here is my card statement', photo: 'CHASE VISA\nStatement closing date 12/03/2026\nNew balance  $3,118.42\nMinimum payment due  $97.00\nPayment due date  12/15/2026\nPurchase APR  24.99%', ok: makes({ kind: 'update_debt', balance: 3118.42, minPayment: 97 }) },
);

export const SHOPS = [
  ['WHOLEFDS MKT 10234', 'Food'], ['SQ *BLUE BOTTLE COFFEE', 'Food'], ['CHEVRON 0093421', 'Transport'], ['LYFT *RIDE SUN 8PM', 'Transport'], ['HULU 877-8244858 CA', 'Subscriptions'],
  ['COMCAST XFINITY', 'Utilities'], ['WALGREENS #4421', ['Healthcare', 'Shopping']], ['AMZN MKTP US*2K4', 'Shopping'], ['PLANET FITNESS', ['Subscriptions', 'Healthcare', 'Personal']], ['AMC THEATRES 0412', 'Entertainment'],
  ['T-MOBILE AUTOPAY', 'Utilities'], ['GREAT CLIPS 3321', 'Personal'], ['CAPITAL ONE MOBILE PMT', 'Debt Payment'], ['CITY PARKING GARAGE', 'Transport'], ['OPENAI *CHATGPT SUBSCR', 'Subscriptions'],
  ['UDEMY ONLINE COURSES', 'Education'], ['DOMINOS 7721', 'Food'], ['HOME DEPOT 0655', ['Shopping', 'Housing']], ['AVALON APARTMENTS RENT', 'Housing'], ['KAISER PERMANENTE', 'Healthcare'],
  ['RUSTY SPOON 0221', 'Food'], ['PAWS & CLAWS VET', ['Healthcare', 'Personal', 'Other']], ['NORTHSIDE CYCLES', ['Shopping', 'Transport']], ['LITTLE OAK DAYCARE', ['Education', 'Personal', 'Other']], ['BOWLERO LANES', 'Entertainment'],
  ['GUSTO PAYROLL', 'Salary', 'income'], ['AMAZON REFUND', 'Refund', 'income'], ['ZELLE FROM MOM', ['Gift', 'Other'], 'income'], ['VANGUARD DIVIDEND', 'Investment', 'income'], ['UPWORK ESCROW', 'Freelance', 'income'],
];
