import { describe, it, expect } from 'vitest';
import { tidyAnswer, layOut, amountsIn } from '../readable.js';
import { withoutBadAdvice } from '../../../server/aiPrompts.js';

const MOVES = ['Backup is growing: Interest adds $11.37 a month, and no payment is set. Pay more than the interest, or ask for a lower rate.', 'Build your starter fund ($200 to go): Even $20 a paycheck gets it going.'];

describe('tidyAnswer', () => {
  it('drops what the last answer said and advice nobody asked for', () => {
    const previous = 'You have $82.74 left after bills today. You’re $8.61 short around Wed, Dec 30.';
    const text = 'Your phone bill is $45. You have $82.74 left after covering bills for today. Backup is growing: Interest adds $11.37 a month, and no payment is set. Build your starter fund ($200 to go).';
    expect(tidyAnswer(text, { previous, moves: MOVES, question: 'how much is my phone bill' })).toBe('Your phone bill is $45.');
  });
  it('keeps advice when it is asked for, and a repeat when they ask again', () => {
    expect(tidyAnswer(MOVES[1], { moves: MOVES, question: 'what should I do next?' })).toBe(MOVES[1]);
    expect(tidyAnswer('Rent is $900, due Jan 1.', { previous: 'Rent is $900, due Jan 1.', question: 'when is rent due' })).toBe('Rent is $900, due Jan 1.');
  });
  it('a different amount is not a repeat', () => {
    expect(tidyAnswer('You spent $60 on gas.', { previous: 'You spent $40 on food.', question: 'and gas?' })).toBe('You spent $60 on gas.');
  });
});

describe('layOut', () => {
  it('puts the answer first and one fact per line', () => {
    expect(layOut('You’re $8.61 short on Dec. 30. Rent comes out then. You have $82.74 left. Payday is Jan 2.')).toEqual([
      { type: 'p', text: 'You’re $8.61 short on Dec. 30.' },
      { type: 'list', items: ['Rent comes out then.', 'You have $82.74 left.', 'Payday is Jan 2.'] },
    ]);
  });
  it('keeps bullets, drops markdown signs', () => {
    expect(layOut('**Two bills:**\n- Rent $900\n- Phone $45')).toEqual([{ type: 'p', text: 'Two bills:' }, { type: 'list', items: ['Rent $900', 'Phone $45'] }]);
  });
  it('splits bullets run together on one line', () => {
    expect(layOut('You have $292 left. - PG&E is $257. - Rent is late.')).toEqual([{ type: 'p', text: 'You have $292 left.' }, { type: 'list', items: ['PG&E is $257.', 'Rent is late.'] }]);
  });
  it('finds amounts', () => {
    expect(amountsIn('You have $1,200.50 left.')).toEqual([{ text: 'You have ', strong: false }, { text: '$1,200.50', strong: true }, { text: ' left.', strong: false }]);
  });
});

it('their question said back plus the last answer again is no answer', () => {
  const turns = [{ role: 'assistant', content: 'Your starter fund has $260 of $1,000.' }, { role: 'user', content: 'Why am I always broke before payday?' }];
  const say = (reply) => withoutBadAdvice({ reply, proposals: [] }, {}, turns);
  expect(say('Your starter fund has $260 of $1,000. Why am I always broke before payday?')).toBeNull();
  expect(say('Why am I always broke before payday? Bills take most of each paycheck.').reply).toBe('Bills take most of each paycheck.');
});

it('paying a loan off early never covers a shortfall', () => {
  const out = withoutBadAdvice({ reply: 'You’re $8.61 short. The Plan page shows trades that cover it, like paying off the car loan early.', proposals: [] }, {}, []);
  expect(out.reply).toBe('You’re $8.61 short.');
});
