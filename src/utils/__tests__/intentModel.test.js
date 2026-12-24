import { describe, it, expect } from 'vitest';
import { classify } from '../intentModel.js';
import { parseAsk } from '../brain.js';

// Wordings that are not in the training examples.
describe('the small question model', () => {
  it('recognises decisions the patterns miss', () => {
    const cases = {
      'is $80 on sneakers doable': 'afford',
      'would $300 for a flight hurt me': 'afford',
      '$350 just landed what do i do with it': 'spare',
      'i made $220 extra this week': 'spare',
      'clear debt first or build savings first': 'payOrSave',
      'how much faster if i add $75 monthly': 'extra',
      'what order should i pay these off': 'whichDebt',
      'help me get back on track': 'next',
    };
    for (const [q, kind] of Object.entries(cases)) expect(parseAsk(q)?.kind, q).toBe(kind);
  });

  it('leaves facts, chores and changes to the chat AI', () => {
    for (const q of [
      'how much did i spend on gas last week', 'what is due tomorrow', 'i spent $40 on food',
      'i paid $100 on my card', 'when is rent due', 'where did $200 go', 'spotify is $12 a month',
      'i owe my sister $50', 'what was the $80 charge', 'how much have i saved', 'can i export my data',
      'what happens if i miss a payment', 'thanks so much',
      'I cancelled Spotify, my phone is $65 now, Shell today was 41.20 and delete today’s Trader Joe’s',
      'my phone is $65 now and shell was $41', 'i cancelled spotify',
    ]) expect(parseAsk(q), q).toBeNull();
  });

  it('will not guess from unfamiliar words', () => {
    expect(classify('zorblat quux frimble').confidence).toBe(0);
    expect(classify('').confidence).toBe(0);
  });
});
