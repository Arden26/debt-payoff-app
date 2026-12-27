import { describe, it, expect } from 'vitest';
import {
  answerChat, chatRequest, checkChat, knownCategories, categoryRequests, checkCategories, kindsFor, photoKinds, periodIn, datesIn, unknownAmounts, wantsChange, factLines, FACTS_CHARS,
} from '../appleAi.js';
import { buildAssistantFacts, prepareProposal } from '../assistant.js';
import { engineFor, choicesFor } from '../../hooks/useAiEngine.js';
import { reducer, INITIAL_STATE } from '../../context/financeState.js';
import { SCENARIOS, NOW } from '../../../e2e/fixtures.js';

const TODAY = '2026-12-07'; // a Monday
const load = (name) => reducer(INITIAL_STATE, { type: 'HYDRATE', payload: SCENARIOS[name]() });
const state = load('full');
const facts = buildAssistantFacts(state, { today: NOW });
const request = (content, opts) => chatRequest({ facts, messages: [{ role: 'user', content }] }, opts);
const check = (content, answer, opts) => {
  const req = request(content, opts);
  return checkChat(JSON.stringify(answer), req, { works: (p) => Boolean(prepareProposal(p, state, { today: NOW })) });
};

describe('what the on-phone model is given', () => {
  it('always fits, even for someone with a year of history', () => {
    const many = buildAssistantFacts(load('many'), { today: NOW });
    for (const q of ['Any tips?', 'How did I do last month?', 'What bills are due and what do I owe?', 'hello', 'My phone bill is 65 now']) {
      const req = chatRequest({ facts: many, messages: [{ role: 'user', content: q }] });
      expect(req.lines.join('\n').length).toBeLessThanOrEqual(FACTS_CHARS);
      expect((req.instructions + req.prompt + JSON.stringify(req.schema)).length).toBeLessThan(11000);
    }
  });

  it('gets the period added up by the app', () => {
    const want = state.transactions.filter((t) => t.type === 'expense' && t.category === 'Food' && t.date >= '2026-11-30' && t.date <= '2026-12-06').reduce((n, t) => n + t.amount, 0);
    expect(factLines('How much did I spend on food last week?', facts)[0].replace(/,/g, '')).toContain(`$${want.toFixed(2).replace(/\.00$/, '')}`);
  });

  it('gets what the question is about, not everything', () => {
    const lines = factLines('How much is left on my car loan?', facts).join('\n');
    expect(lines).toMatch(/^Debt Car loan: \$9,800 left/);
    expect(lines).not.toMatch(/Spotify/);
  });

  it('is only asked for changes when they want one', () => {
    for (const q of ['My phone bill is 65 now', 'I cancelled Spotify', 'Add Netflix for 15.49', 'Can you remove Spotify?', 'I spent 20 at Target', 'I need new tires, 400 to 600', 'spent 42.10 at Costco', 'put 75 extra toward debt every month']) expect(wantsChange(q), q).toBe(true);
    for (const q of ['How much did I spend?', 'What should I pay first?', 'Did I add Netflix?', 'When is rent due?']) expect(wantsChange(q), q).toBe(false);
    expect(Object.keys(request('When is rent due?').schema.properties)).toEqual(['reply']);
  });
});

describe('the model is offered only the changes a message could mean', () => {
  it.each([
    ['My phone bill is 65 now', ['update_recurring']], ['I cancelled Spotify, remove it', ['delete_recurring']], ['Add Netflix, 15.49 a month on the 20th', ['add_recurring']],
    ['Add my Amex, $1,850 at 21.99%, $40 minimum due on the 9th', ['add_debt']], ['My Chase Visa balance is 3050 now', ['update_debt']], ['Set my food budget to 400', ['set_budget']],
    ['I got paid 835 on Friday', ['add_transaction']], ['I need new tires, probably 400 to 600, pretty soon', ['add_planned']], ['Put 100 extra on my debt each month', ['set_extra_debt']],
    ['Add a goal, 2000 for a trip', ['add_goal']], ['I paid 95 on my Chase Visa', ['add_transaction']], ['Cancel Spotify and add Hulu for 9.99 a month', ['delete_recurring', 'add_recurring']],
  ])('%s', (text, kinds) => expect(kindsFor(text, facts)).toEqual(kinds));
  it('a photo by its words', () => {
    expect(photoKinds('CORNER SHOP TOTAL $4', facts)).toEqual(['add_transaction']);
    expect(photoKinds('CITY WATER AMOUNT DUE $40', facts)).toEqual(['add_recurring']);
    expect(photoKinds('CHASE VISA Minimum payment due $97', facts)).toEqual(['update_debt']);
    expect(photoKinds('AMEX Minimum payment due $40', facts)).toEqual(['add_debt']);
  });
});

describe('dates are worked out by the app', () => {
  it.each([
    ['last week', '2026-11-30', '2026-12-06'], ['this week', TODAY, TODAY], ['yesterday', '2026-12-06', '2026-12-06'], ['last month', '2026-11-01', '2026-11-30'],
    ['the last 7 days', '2026-12-01', TODAY], ['in October', '2026-10-01', '2026-10-31'], ['since 12/2', '2026-12-02', TODAY],
  ])('%s', (text, from, to) => expect(periodIn(`what did I spend ${text}`, TODAY)).toMatchObject({ from, to }));
  it('"may" the verb isn’t May', () => expect(periodIn('I may spend more', TODAY)).toBeNull());
  it.each([['on the 20th', '2026-11-20', '2026-12-20'], ['on Friday', '2026-12-04', '2026-12-11'], ['1/5', '2026-01-05', '2027-01-05']])('%s', (text, past, next) => expect(datesIn(text, TODAY)[0]).toMatchObject({ past, next }));
});

describe('its answer is checked', () => {
  it('an amount the app never gave it isn’t shown', () => {
    expect(check('How much is left on my car loan?', { reply: 'You owe $9,800 on it.' }).chat.reply).toBe('You owe $9,800 on it.');
    expect(check('How much is left on my car loan?', { reply: 'You owe $9,310 on it.' })).toEqual({ wrong: [9310] });
    expect(unknownAmounts('Your credit score is 711.0', 'Credit card')).toEqual([711]);
    expect(unknownAmounts('2 missed payments since Dec 1', 'nothing')).toEqual([]);
    expect(unknownAmounts('About $46 at 24.99%', '46.20 and 24.99')).toEqual([]);
  });

  it('a change carries only amounts they said', () => {
    const { chat } = check('Add my Amex, $1,850 at 21.99%', { changes: [{ kind: 'add_debt', name: 'Amex', balance: 1850, apr: 21.99, minPayment: 37, dueDay: 15 }], reply: 'Tap Add.' });
    expect(chat.proposals).toEqual([{ kind: 'add_debt', name: 'Amex', balance: 1850, apr: 21.99 }]);
  });

  it('leaves alone what they didn’t mention', () => {
    const { chat } = check('I cancelled Spotify and don’t need it', { changes: [{ kind: 'delete_recurring', name: 'Spotify' }, { kind: 'delete_recurring', name: 'Rent' }], reply: 'Tap Remove.' });
    expect(chat.proposals).toEqual([{ kind: 'delete_recurring', name: 'Spotify' }]);
    expect(Object.keys(request('I cancelled Spotify, remove it').schema.properties)).toEqual(['change']);
  });

  it('a payment on a debt goes to that debt', () => {
    const { chat } = check('I paid 60 on Klarna today', { change: { kind: 'add_transaction', name: 'Klarna', debt: '60', category: 'Transport', amount: 60, type: 'expense' } });
    expect(chat.proposals).toEqual([{ kind: 'add_transaction', name: 'Klarna', debt: 'Klarna', category: 'Debt Payment', amount: 60, type: 'expense', date: TODAY }]);
  });

  it('dates in a change come from their words', () => {
    const { chat } = check('Add Netflix, 15.49 a month on the 20th', { changes: [{ kind: 'add_recurring', name: 'Netflix', amount: 15.49, frequency: 'monthly' }], reply: 'Tap Add to save it.' });
    expect(chat.proposals[0].date).toBe('2026-12-20');
  });

  it('never says something was saved', () => {
    const { chat } = check('My phone bill is 65 now', { changes: [{ kind: 'update_recurring', name: 'Phone', newAmount: 65 }], reply: 'Done! I’ve updated it.' });
    expect(chat.reply).not.toMatch(/done|updated/i);
    expect(check('Can you fix my food budget?', { reply: 'I’ve updated your food budget.' }, { justTalk: true }).chat.reply).toMatch(/didn’t catch/);
  });

  it('says so when the change matches nothing in the app', () => {
    expect(check('Remove Hulu', { changes: [{ kind: 'delete_recurring', name: 'Hulu' }], reply: 'Tap Remove.' }).chat).toMatchObject({ proposals: [], reply: expect.stringMatching(/couldn’t match/) });
  });

  it('a receipt’s total must be printed on it', () => {
    const photoText = 'CORNER SHOP\n12/05/2026\nTOTAL $9.93';
    const change = (amount) => check('(photo)', { changes: [{ kind: 'add_transaction', name: 'Corner Shop', amount, type: 'expense', category: 'Food' }], reply: 'Tap Add.' }, { photoText }).chat;
    expect(change(9.93).proposals[0]).toMatchObject({ amount: 9.93, date: '2026-12-05' });
    expect(change(99.3).proposals[0].amount).toBe(9.93); // the app reads the total itself
  });
});

describe('what’s printed or said plainly is read by the app', () => {
  const works = (p) => Boolean(prepareProposal(p, state, { today: NOW }));
  const refused = async () => ({ error: 'refused' });
  const answer = (ask, content, photoText = '') => answerChat(ask, { facts, messages: [{ role: 'user', content }] }, { photoText, works });
  it('a receipt’s total, not its first price', async () => {
    const photo = 'TRADER JOE’S #552\n12/05/2026\nBANANAS 1.45\nSUBTOTAL 9.93\nTOTAL $9.93';
    const { chat } = await answer(async () => ({ json: '{"change":{"kind":"add_transaction","name":"Bananas","amount":1.45,"type":"expense","category":"Food","debt":"Visa"}}' }), '(photo)', photo);
    expect(chat.proposals).toEqual([{ kind: 'add_transaction', name: 'Trader Joe’s', category: 'Food', amount: 9.93, type: 'expense', date: '2026-12-05' }]);
  });
  it('a total whose price landed on the next line', async () => {
    const { chat } = await answer(async () => ({ json: '{"change":{"kind":"add_transaction","name":"Bananas","amount":1.45,"type":"expense","category":"Food"}}' }), '(photo)', 'CORNER SHOP\n12/05/2026\nBANANAS  1.45\nSUBTOTAL  9.93\nTAX\n0.00\nTOTAL\n$9.93');
    expect(chat.proposals[0]).toMatchObject({ name: 'Corner Shop', amount: 9.93 });
  });
  it('a bill’s due date, not its billing period', async () => {
    const photo = 'CITY WATER\nBilling period Nov 1 - Nov 30\nAMOUNT DUE $47.85\nDUE DATE 12/22/2026';
    const { chat } = await answer(async () => ({ json: '{"change":{"kind":"add_recurring","name":"City Water","amount":42.1,"type":"bill","frequency":"monthly","category":"Utilities"}}' }), 'add this bill', photo);
    expect(chat.proposals[0]).toMatchObject({ amount: 47.85, date: '2026-12-22' });
  });
  it('a card statement or a new balance, even when Apple’s AI refuses', async () => {
    const photo = 'CHASE VISA\nNew balance $3,118.42\nMinimum payment due $97.00\nPayment due date 12/15/2026\nPurchase APR 24.99%';
    expect((await answer(refused, 'here is my statement', photo)).chat.proposals).toEqual([{ kind: 'update_debt', debt: 'Chase Visa', balance: 3118.42, minPayment: 97, apr: 24.99 }]);
    expect((await answer(refused, 'My Chase Visa balance is 3050 now')).chat.proposals).toEqual([{ kind: 'update_debt', debt: 'Chase Visa', balance: 3050 }]);
    expect((await answer(refused, 'How much do I owe?')).error).toBe('refused');
  });
});

describe('a question that sounds like a change', () => {
  it('is answered as a question', async () => {
    const asked = [];
    const out = await answerChat(async (req) => { asked.push(req.change); return { json: req.change ? '{}' : '{"reply":"Spend less on food."}' }; }, { facts, messages: [{ role: 'user', content: 'Can you fix my food budget?' }] });
    expect([asked, out.chat.reply]).toEqual([[true, false], 'Spend less on food.']);
  });
});

describe('asking again', () => {
  const payload = { facts, messages: [{ role: 'user', content: 'How much is left on my car loan?' }] };
  const run = async (...answers) => {
    const asked = [];
    const out = await answerChat(async (req) => { asked.push(req); return answers[asked.length - 1]; }, payload);
    return { asked, ...out };
  };
  const good = { json: '{"reply":"$9,800 is left."}' };
  const bad = { json: '{"reply":"$1,234 is left."}' };
  it('with fewer facts when it doesn’t fit, rambles or refuses', async () => {
    for (const error of ['context', 'failed', 'refused']) {
      const { asked, chat } = await run({ error }, good);
      expect(chat.reply).toBe('$9,800 is left.');
      expect(asked[1].lines.join('').length).toBeLessThanOrEqual(asked[0].lines.join('').length);
    }
  });
  it('once after a wrong number, then the app’s own lines', async () => {
    expect((await run(bad, good)).chat.reply).toBe('$9,800 is left.');
    const { asked, chat } = await run(bad, bad);
    expect(asked).toHaveLength(2);
    expect(chat.reply).toMatch(/Car loan: \$9,800/);
  });
  it('shows the app’s own lines when it keeps failing, and says when it refuses', async () => {
    expect((await run({ error: 'failed' }, { error: 'failed' })).chat.reply).toMatch(/Car loan: \$9,800/);
    expect((await run({ error: 'refused' }, { error: 'refused' })).error).toBe('refused');
  });
});

describe('what could be cut', () => {
  it('gets the app’s own list, with real prices', () => {
    const { lines } = request('Which subscriptions should I cancel to save money?');
    expect(facts.cuts.canCancel.length).toBeGreaterThan(0);
    expect(lines.filter((l) => l.startsWith('Could cancel: ')).length).toBe(facts.cuts.canCancel.length);
    expect(lines.join('\n')).toMatch(/Could cancel: .+ \(\$[\d,.]+ a month\)\./);
  });
  it('never says to cancel a debt', () => {
    expect(check('How can I save money?', { reply: 'Look at your bills. Cancel Klarna to free up cash.' }).chat.reply).toBe('Look at your bills.');
    expect(check('How can I save money?', { reply: 'Cancel your Chase Visa.' })).toEqual({ wrong: [] });
  });
});

describe('categories', () => {
  it('sorts shops the app knows itself, and asks about the rest one at a time', () => {
    const items = [{ name: 'SHELL OIL 5521', type: 'expense' }, { name: 'SQ *BLUE FERN 0412', type: 'expense' }, { name: 'Blorp', type: 'income' }];
    expect(knownCategories(items)).toEqual({ 0: 'Transport' });
    const [fern, blorp] = categoryRequests(items);
    expect(fern.prompt).toBe('Bank statement line: Blue Fern');
    expect(checkCategories('{"category":"Shopping"}', fern)).toEqual({ 1: 'Shopping' });
    expect(checkCategories('{"category":"Transport"}', blorp)).toEqual({});
  });
});

describe('which AI answers', () => {
  const all = { server: true, cloud: true };
  const none = { server: false, cloud: false };
  it('Apple’s stays Apple’s, even where it can’t run', () => {
    for (const apple of ['ready', 'web', 'notEnabled']) expect(engineFor('apple', { choices: all, apple, chat: true })).toBe('apple');
  });
  it('the cloud needs permission', () => {
    expect(engineFor('cloud', { choices: all, apple: 'web' })).toBe('cloud');
    expect(engineFor('cloud', { choices: { server: true, cloud: false }, apple: 'web' })).toBe('server');
  });
  it('someone without the assistant can still use their own iPhone’s', () => {
    expect(engineFor('server', { choices: none, apple: 'ready', chat: true })).toBe('apple');
    expect(engineFor('server', { choices: none, apple: 'ready' })).toBe('server');
  });
  it('the cloud AI alone doesn’t open the assistant: the server would turn it away', () => {
    const cloudOnly = { server: false, cloud: true };
    expect(engineFor('cloud', { choices: cloudOnly, apple: 'ready', chat: true })).toBe('apple');
    expect(engineFor('cloud', { choices: cloudOnly, apple: 'web' })).toBe('cloud');
  });
  it('follows the server’s list', () => {
    expect(choicesFor({ ai: true, aiChoices: { server: true, cloud: false, apple: true } })).toEqual({ server: true, cloud: false });
    expect(choicesFor({ ai: true })).toEqual({ server: true, cloud: false });
  });
});
