import { describe, it, expect } from 'vitest';
import { moneyChange, fitsWords } from '../moneyChange.js';
import { prepareProposal } from '../assistant.js';
import { reducer } from '../../context/financeState.js';
import { cashOf, pocketList } from '../pockets.js';
import { validateChat, claimsUnmadeChange } from '../../../server/aiPrompts.js';

const TODAY = new Date();
const state = (extra = {}) => ({
  transactions: [], recurringItems: [], budgets: [], expectedIncome: [], plannedExpenses: [],
  debts: [{ id: 'd1', name: 'Chase Visa', balance: 900, apr: 24, minPayment: 30 }],
  savingsGoals: [{ id: 'g1', name: 'Starter fund', targetAmount: 2000, currentAmount: 1500, starter: true }],
  pockets: [{ id: 'p1', name: 'Rent', put: 400, icon: '🏠', billId: '' }, { id: 'cash', kind: 'cash', put: 80, at: '2026-12-20' }],
  settings: { incomeMode: 'cash' }, ...extra,
});
const user = (content) => ({ role: 'user', content });
const bot = (content) => ({ role: 'assistant', content });
const save = (r, s) => {
  const p = prepareProposal(r.proposals[0], s, { today: TODAY });
  return { p, next: p.actions.reduce((x, a) => reducer(x, a), s) };
};

describe('"Change it I used up $1200 from it" (Dec 29 2026)', () => {
  it('takes it off what they were just talking about, with the old and new amount', () => {
    const s = state();
    const r = moneyChange('Change it I used up $1200 from it', s, { turns: [user('Why does my starter fund say $1,500?'), bot('Your starter fund has $1,500.')] });
    const { p, next } = save(r, s);
    expect(p).toMatchObject({ title: 'Starter fund', lines: [['Was', '$1,500'], ['Now', '$300']] });
    expect(next.savingsGoals[0]).toMatchObject({ currentAmount: 300, targetAmount: 2000 });
    expect(next.transactions).toEqual([]);
  });

  it('asks which money when only our answer named it, and a name answers the question', () => {
    const s = state();
    const asked = moneyChange('I used up $60 from it', s, { turns: [user('how am I doing?'), bot('Build your starter fund.')] });
    expect(asked.proposals).toBeUndefined();
    expect(asked.pick.options.map((o) => o.name)).toEqual(['Starter fund', 'Cash', 'Rent']);
    expect(save(moneyChange('the rent one', s, { pending: asked.pick }), s).next.pockets.find((p) => p.id === 'p1').put).toBe(340);
    // Something else entirely isn't an answer to it.
    expect(moneyChange('what is due this week', s, { pending: asked.pick })).toBeNull();
  });

  it('more than it holds: asks how much is left, and an amount answers', () => {
    const s = state({ savingsGoals: [{ id: 'g1', name: 'Starter fund', targetAmount: 2000, currentAmount: 800 }] });
    const r = moneyChange('I used $1,200 from my starter fund', s);
    expect(r.reply).toMatch(/shows \$800/);
    expect(save(moneyChange('$50', s, { pending: r.pick }), s).next.savingsGoals[0].currentAmount).toBe(50);
    expect(save(moneyChange('nothing', s, { pending: r.pick }), s).next.savingsGoals[0].currentAmount).toBe(0);
  });
});

describe('other ways to say it', () => {
  const s = state();
  const now = (text) => moneyChange(text, s)?.proposals?.[0]?.newAmount;
  it.each([
    ['I took out $20 from my cash', 60], ['I have $35 left in cash', 35], ['put $100 in my rent pocket', 500],
    ['set my starter fund to 700', 700], ['My starter fund is $900 now', 900], ['Starter fund is wrong, it should be 100 less', 1400], ['my cash is $5 too low', 85], ['took $250.50 out of my emergency fund', 1249.5],
  ])('%s', (text, amount) => expect(now(text)).toBe(amount));

  it.each([
    'I spent $40 at Target', 'My rent bill is $1500 now? ', 'What if I took $200 from my starter fund?', 'I paid $100 to Chase Visa',
    'I got $50 from my mom', 'I took $20 and $30 from cash', 'Change it to 65', 'I spent $30 from my Chase Visa',
  ])('leaves alone: %s', (text) => expect(moneyChange(text, s, { turns: [user('my netflix bill')] })).toBeNull());

  it('saves cash, pockets and typed money', () => {
    expect(cashOf(save(moneyChange('I took $20 from cash', s), s).next).amount).toBe(60);
    expect(pocketList(save(moneyChange('put $100 in my rent pocket', s), s).next)[0].balance).toBe(500);
    const typed = state({ settings: { incomeMode: 'cash', onHand: { amount: 200, at: '2026-12-29' } } });
    expect(save(moneyChange('I took $50 from my cash', typed), typed).next.settings.onHand.amount).toBe(150);
  });
});

describe('the AI’s side', () => {
  it('set_money becomes a card only for money they have', () => {
    const s = state();
    const chat = validateChat({ reply: 'Tap Save.', proposals: [{ kind: 'set_money', name: 'starter fund', newAmount: 0 }] });
    expect(prepareProposal(chat.proposals[0], s).lines[1]).toEqual(['Now', '$0']);
    expect(prepareProposal({ kind: 'set_money', name: 'Holiday', newAmount: 5 }, s)).toBeNull();
    expect(prepareProposal({ kind: 'set_money', name: 'Rent' }, s)).toBeNull();
  });

  it('a new amount they never said is dropped', () => {
    const fits = (newAmount) => fitsWords({ kind: 'set_money', name: 'Starter fund', newAmount }, 'it should be 100 less', state());
    expect([fits(1400), fits(900)]).toEqual([true, false]);
  });

  it('saying it back isn’t doing it', () => {
    const claim = (q, reply) => claimsUnmadeChange({ reply, proposals: [] }, [user(q)]);
    expect(claim('Change it I used up $1200 from it', 'You used up $1,200 from your starter fund. You have $82.74 left.')).toBe(true);
    expect(claim('How much did I use?', 'You used $1,200 from your starter fund.')).toBe(false);
  });
});
