/**
 * A tiny home-made model for the money brain: it recognises a decision question asked in words the
 * patterns in brain.js don't cover. Naive Bayes over words and word pairs, trained on the phone
 * from the examples below (a few milliseconds, no download). Teach it by adding examples.
 *
 * `other` matters as much as the rest: it is what stays with the chat AI.
 */
const EXAMPLES = {
  afford: [
    'is # for shoes doable', 'would # on a jacket hurt me', 'do i have room for a # dinner', 'room in my money for # concert',
    'thinking about a # phone is that okay', 'thinking of buying a # tv', 'i want a # game', 'i want to buy headphones for #',
    'is # too much for a trip', 'would a # purchase wreck my week', 'is # doable right now', 'can my budget handle # for tires',
    'will # set me back', 'am i able to pay # for a ticket', 'thinking about spending # on clothes', 'okay to drop # on a gift',
    'can we swing # this weekend', 'is a # haircut fine', 'do i have enough for a # watch', 'would it hurt to spend #',
  ],
  spare: [
    'my paycheck was bigger than usual by # what now', 'i made # extra this week', 'i ended up with # more than i planned',
    'there is # sitting in my account', 'grandma sent me #', 'i sold my bike for # where does it go', 'i have # lying around',
    'i picked up an extra shift and made #', 'where do i stick this # i got', '# just landed what do i do with it',
    'i have # nothing is using', 'my refund came in # now what', 'i got paid # more than normal', 'someone paid me back #',
  ],
  payOrSave: [
    'is it smarter to stash money or kill the card', 'build savings first or clear debt first', 'emergency fund before debt',
    'should my money go to savings or the loan', 'do i keep cash or throw it at the card', 'savings versus paying the loan',
    'is saving better than paying debt', 'card balance or savings account first', 'keep it in the bank or pay the card',
  ],
  extra: [
    'how much faster if i add # monthly', 'putting # more toward debt each month what changes', 'bump my payment by # a month',
    'add # to my payments every week does it matter', 'if debt gets another # every paycheck when am i done',
    'how soon am i debt free with # more monthly', 'would # additional per month help much', 'raise my payments # weekly',
  ],
  whichDebt: [
    'what do i knock out first', 'where should extra payments go card or car', 'what order should i pay these off',
    'which balance matters most', 'highest interest or smallest balance first', 'which one is costing me the most',
    'what loan gets my attention', 'rank my debts', 'which card do i kill first',
  ],
  next: [
    'what now', 'help me get on track', 'where do i start', 'what would you do in my shoes', 'give me a game plan',
    'how am i doing and what should change', 'what needs my attention', 'what is the plan for me', 'coach me',
    'i feel behind what do i do', 'what is my priority this week', 'guide me on my money',
  ],
  other: [
    'what is due this week', 'what bills are coming up', 'how much did i spend on food', 'how much did i make last month',
    'how much do i owe', 'what is my balance', 'when is my next payday', 'when will i be debt free', 'show my subscriptions',
    'how did i do between my last two paychecks', 'what did i buy yesterday', 'how much is left in my food budget',
    'can i change the theme', 'how do i connect my bank', 'how do i import a csv', 'what does safe to spend mean',
    'who made you', 'thank you', 'hello there', 'i spent # on gas', 'i got paid #', 'i paid # on my card',
    'my rent is # due on the 1st', 'i owe my friend #', 'move my payday to friday', 'why is my number so low',
    'explain the avalanche method', 'what is apr', 'how much interest have i paid', 'list my debts', 'undo that',
    'i want to add a subscription', 'netflix is # a month', 'did my paycheck come in', 'is rent paid',
    'where did my money go', 'where did # go', 'what was that # charge', 'delete the # charge from today',
  ],
};

/** Words and pairs; every amount becomes "#". */
export function features(text) {
  const words = String(text || '').toLowerCase().replace(/[’']/g, '')
    .replace(/\$?\s?\d[\d,.]*\s*(k\b|dollars?\b|bucks\b)?/g, ' # ')
    .replace(/[^a-z#]+/g, ' ').trim().split(' ').filter(Boolean);
  return words.concat(words.slice(1).map((w, i) => `${words[i]}_${w}`));
}

let model = null;
function train() {
  const vocab = new Set();
  const classes = Object.entries(EXAMPLES).map(([kind, list]) => {
    const counts = new Map();
    let total = 0;
    for (const f of list.flatMap(features)) { counts.set(f, (counts.get(f) || 0) + 1); vocab.add(f); total++; }
    return { kind, counts, total };
  });
  return { classes, vocab };
}

/** { kind, confidence 0–1 }. Words the model never saw don't count. */
export function classify(text) {
  model ||= train();
  const fs = features(text).filter((f) => model.vocab.has(f));
  const scores = model.classes.map((c) => fs.reduce(
    (s, f) => s + Math.log(((c.counts.get(f) || 0) + 0.3) / (c.total + 0.3 * model.vocab.size)), 0));
  const top = Math.max(...scores);
  const probs = scores.map((s) => Math.exp(s - top));
  const sum = probs.reduce((a, b) => a + b, 0);
  const best = scores.indexOf(top);
  // Mostly unfamiliar wording is not something to answer on a guess.
  const known = fs.length / (features(text).length || 1);
  return { kind: model.classes[best].kind, confidence: known < 0.4 ? 0 : probs[best] / sum };
}
