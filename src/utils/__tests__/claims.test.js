import { describe, it, expect } from 'vitest';
import { claimsUnmadeChange, honestReply, UNCHANGED_NOTE } from '../claims.js';

const claims = (q, reply, before = []) => claimsUnmadeChange({ reply, proposals: [] }, [...before, { role: 'user', content: q }]);
const card = (kind) => [{ kind, name: 'Netflix' }];

describe('no card behind it', () => {
  it.each([
    ['my phone bill is 65 now', 'I updated your phone bill to $65.'],
    ['my phone bill is 65 now', 'Your phone bill is $65 now.'],
    ['Rent went up to 950', 'Got it. Your rent is now $950.'],
    ['add netflix', 'Netflix is set up at $15.49 a month.'],
    ['what is due this week?', 'I added Netflix to your bills.'],
  ])('%s: %s', (q, r) => expect(claims(q, r)).toBe(true));
  it.each([
    ['my rent is 950 now, can I afford it?', 'Yes. Rent would take most of your next paycheck.'],
    ['what is due this week?', 'I added up your bills: $300.'],
    ['how much is my rent now?', 'Your rent is $950 now.'],
  ])('fine: %s: %s', (q, r) => expect(claims(q, r)).toBe(false));
});

describe('honestReply', () => {
  it('with a card, says to check and tap, never that it’s done', () => {
    expect(honestReply({ reply: 'I added Netflix.', proposals: card('add_recurring') }, { question: 'add netflix' })).toBe('Check it, then tap Add.');
    expect(honestReply({ reply: 'Your phone bill is now $65. That is $10 more a month.', proposals: card('update_recurring') })).toBe('That is $10 more a month.\nCheck it, then tap Save.');
    expect(honestReply({ reply: 'Here it is. Tap Remove to take it off.', proposals: card('delete_recurring') })).toBe('Here it is. Tap Remove to take it off.');
    expect(honestReply({ reply: 'That fits your budget.', proposals: card('add_goal') })).toBe('That fits your budget.');
  });
  it('a card that doesn’t fit their data is gone, and so are the words about it', () => {
    expect(honestReply({ reply: 'I removed Hulu.' }, { question: 'remove hulu', dropped: true })).toBe(UNCHANGED_NOTE);
    expect(honestReply({ reply: 'Here’s Hulu. Tap Remove.' }, { question: 'hulu', dropped: true })).toBe(UNCHANGED_NOTE);
  });
  it('a plain question: only the untrue sentence goes, unless something was saved in this chat', () => {
    const r = 'Rent is due Friday. I added Netflix to your bills.';
    expect(honestReply({ reply: r }, { question: 'what is due?' })).toBe('Rent is due Friday.');
    expect(honestReply({ reply: r }, { question: 'what is due?', savedAny: true })).toBe(r);
  });
});
