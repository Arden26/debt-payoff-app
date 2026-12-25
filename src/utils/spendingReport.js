/**
 * "I spent 23.50 at Chipotle, am I ok until payday?": spending mentioned on the way to a question.
 * Small AI models answer the question and forget to offer to log it, and the money brain would take
 * the amount for something they plan to buy. So the app reads the plain cases itself.
 *
 * Strict on purpose: a miss is better than a wrong card. Anything unusual (a total for a month, two
 * amounts, a bill or debt, a credit card, a date other than today or yesterday) is left to the AI,
 * and nothing is ever saved without a tap.
 */
import { buildCategoryHistory, suggestCategory } from './categorySuggest.js';
import { DEBT_CATEGORY } from './debtLink.js';

const AMOUNT = String.raw`\$?\s?(?<amount>\d{1,3}(?:,\d{3})+(?:\.\d{1,2})?|\d{1,6}(?:\.\d{1,2})?)(?![\d%k]|[.,]\d)(?:\s?(?:dollars|bucks))?`;
const LEAD = String.raw`^\s*(?:(?:hey|hi|ok|okay|so|oh|and|also)[\s,]+)*(?:i(?:'ve| have)?\s+)?(?:(?:just|also)\s+)*`;
const NAME = String.raw`(?<name>[a-z][a-z0-9'&. -]*?)`;
const WHEN = String.raw`(?:\s+(?<when>today|just now|earlier today|this morning|this afternoon|this evening|tonight|yesterday|last night))?`;
// The report ends the sentence, or a question follows it.
const END = String.raw`(?:\s*[,.;!]+(?=\s|$)|\s*$|\s+(?=(?:and|so|but|then)\s+(?:am|are|can|could|is|do|does|how|what|which|should|will|where|when)\b))`;
const FORMS = [
  new RegExp(`${LEAD}(?:spent|dropped)\\s+${AMOUNT}\\s+(?<how>at|on|for)\\s+${NAME}${WHEN}${END}`, 'i'),
  new RegExp(`${LEAD}paid\\s+${AMOUNT}\\s+(?<how>at|for)\\s+${NAME}${WHEN}${END}`, 'i'),
  new RegExp(`${LEAD}bought\\s+${NAME}\\s+for\\s+${AMOUNT}${WHEN}${END}`, 'i'),
];
// Words that make it a total, a guess, someone else's, on credit, or more than one thing.
const NOT_A_NAME = /\b(and|or|with|using|via|from|on|in|to|for|by|since|until|before|after|during|over|of|about|around|total|altogether|so far|too|already|again|each|every|per|week|weekend|month|year|ago|last|this|next|monday|tuesday|wednesday|thursday|friday|saturday|sunday|january|february|march|april|may|june|july|august|september|october|november|december|card|credit|loan|debt|klarna|afterpay|affirm|zelle|venmo|refund(?:ed)?|return(?:ed)?|split|half|euros?|pounds?|pesos?)\b/i;
const VAGUE = /^(it|that|them|him|her|me|us|you|everything|anything|something|nothing|stuff|things?|one|some|lots?|more|less|no|not)\b/i;
/** Asking us to change or look at an entry they already have isn't new spending. */
const ABOUT_AN_ENTRY = /\b(delete|remove|undo|fix|correct|duplicate|twice|logged|wrong|refund(?:ed)?|returned|didn't|did not|did i|should i have|too much|a lot|normal|average|usual(?:ly)?)\b|[€£¥]/i;

const iso = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const plain = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
const alike = (a, b) => {
  const [x, y] = [` ${plain(a)} `, ` ${plain(b)} `];
  return x.trim() && y.trim() ? x.includes(y) || y.includes(x) : false;
};

/**
 * The spending a message reports, or null when it isn't completely clear.
 * Returns { proposal (for prepareProposal), rest (what's left of the message), said }.
 */
export function spendingIn(text, state, { today = new Date() } = {}) {
  const t = String(text || '').replace(/[’‘]/g, "'").trim();
  if (!t || t.length > 300 || ABOUT_AN_ENTRY.test(t)) return null;
  if ((t.match(/\b(spent|paid|bought|dropped)\b/gi) || []).length !== 1) return null;

  // The report opens the message, or a later sentence of it.
  const starts = [0, ...[...t.matchAll(/[.!?;]\s+/g)].map((m) => m.index + m[0].length)];
  let hit = null;
  for (const at of starts) {
    const m = FORMS.map((re) => re.exec(t.slice(at))).find(Boolean);
    if (m) { hit = { m, at }; break; }
  }
  if (!hit) return null;
  const { m, at } = hit;

  const amount = Number(m.groups.amount.replace(/,/g, ''));
  const name = m.groups.name.trim().replace(/^(?:the|a|an|my|our|some|new)\s+/i, '').replace(/\s+/g, ' ').replace(/[.\s-]+$/, '');
  if (!(amount > 0) || name.length < 2 || name.length > 40 || name.split(' ').length > 4) return null;
  if (NOT_A_NAME.test(name) || VAGUE.test(name)) return null;

  // A bill or a debt has its own way of being paid, with links the AI knows about.
  const known = [...(state?.recurringItems || []), ...(state?.debts || []), ...(state?.plannedExpenses || [])];
  if (known.some((x) => alike(x.name, name))) return null;

  const day = new Date(today);
  if (/yesterday|last night/i.test(m.groups.when || '')) day.setDate(day.getDate() - 1);
  const date = iso(day);
  // Already in the app (the bank or an Apple Pay tap got there first).
  const recent = iso(new Date(day.getFullYear(), day.getMonth(), day.getDate() - 1));
  if ((state?.transactions || []).some((x) => x.type === 'expense' && Math.abs(Number(x.amount) - amount) < 0.005 && x.date >= recent)) return null;

  const shown = name[0].toUpperCase() + name.slice(1);
  const guess = suggestCategory({ type: 'expense', name: shown, amount, date }, { history: buildCategoryHistory(state?.transactions || []) });
  if (guess?.category === DEBT_CATEGORY) return null;
  const rest = `${t.slice(0, at)} ${t.slice(at + m[0].length)}`.trim().replace(/^(?:and|so|but|then)\s+/i, '');
  return {
    proposal: { kind: 'add_transaction', type: 'expense', name: shown, amount, date, ...(guess ? { category: guess.category } : {}) },
    rest,
    said: `$${amount.toLocaleString('en-US', { minimumFractionDigits: amount % 1 ? 2 : 0, maximumFractionDigits: 2 })} ${m.groups.how?.toLowerCase() ?? 'for'} ${name}`,
  };
}

/** The app's numbers as if the spending were already logged, to answer the question that came with it. */
export const withSpending = (state, { proposal }) => ({
  ...state,
  transactions: [{ id: 'just-said', type: 'expense', name: proposal.name, amount: proposal.amount, date: proposal.date, category: proposal.category || 'Other' }, ...(state.transactions || [])],
});

/** The AI's suggestions, plus the spending if it forgot it. */
export function withSpendingCard(chat, spent) {
  if (!spent || chat.proposals.some((p) => p.kind === 'add_transaction' || Math.abs(Number(p.amount) - spent.proposal.amount) < 0.005)) return chat;
  return { reply: `${chat.reply}\n\nTap Add to log the ${spent.said}.`, proposals: [...chat.proposals, spent.proposal] };
}
