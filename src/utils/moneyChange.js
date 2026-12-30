/**
 * "I used up $1200 from my starter fund", "I have $300 left in cash", "put $50 in the rent pocket":
 * a change to money they already have. The AI had no way to make one, so it repeated the words back
 * and nothing changed (Dec 29 2026). The app reads these itself and offers a card with the old and
 * new amount. When it can't tell which money they mean, it asks one short question instead.
 *
 * moneyChange(text, state, { turns, pending }) → { reply, proposals?, pick? } | null (not ours)
 *   turns:   the chat so far ({ role, content }), to work out what "it" is
 *   pending: the `pick` of the question just asked, if there was one
 *   pick:    { op, amount, options: [{ what, id, name }] }: what the answer to the question picks from
 *
 * Moving a balance isn't spending, so nothing is logged. Nothing is saved without a tap.
 */
import { moneyTotal } from './freedom.js';

const num = (v) => { const n = parseFloat(v); return Number.isFinite(n) ? n : 0; };
const r2 = (n) => Math.round(n * 100) / 100;
const usd = (n) => `$${n.toLocaleString('en-US', { minimumFractionDigits: n % 1 ? 2 : 0, maximumFractionDigits: 2 })}`;
const words = (s) => String(s || '').toLowerCase().replace(/['’]/g, '').replace(/[^a-z0-9]+/g, ' ').trim();
const FILLER = new Set(['my', 'the', 'a', 'an', 'our', 'fund', 'goal', 'pocket', 'savings', 'money', 'for', 'of', 'in', 'card', 'loan', 'account', 'to', 'and']);

const AMOUNT = String.raw`\$?\s?(?<amount>\d{1,3}(?:,\d{3})+(?:\.\d{1,2})?|\d{1,7}(?:\.\d{1,2})?)(?![\d%k]|[.,]\d)(?:\s?(?:dollars|bucks))?`;
const WHAT = String.raw`(?<target>[a-z][a-z0-9'& -]*?)`;
const END = String.raw`(?=\s*(?:[,.;!?]|$)|\s+(?:to|for|on|and|so|but|because|today|yesterday|now|this|last|already)\b)`;
const FORMS = [
  ['out', new RegExp(String.raw`\b(?:used(?: up)?|spent|took(?: out)?|taken(?: out)?|pulled(?: out)?|withdrew|take(?: out)?|subtract|deduct|remove)\s+${AMOUNT}\s+(?:already\s+)?(?:out of|out from|from|of|off)\s+${WHAT}${END}`, 'i')],
  ['in', new RegExp(String.raw`\b(?:put|added|add|moved|move|deposited|saved)\s+${AMOUNT}\s+(?:more\s+)?(?:into|in|to)\s+${WHAT}${END}`, 'i')],
  ['set', new RegExp(String.raw`\b(?:change|set|update|make|correct|fix)\s+${WHAT}\s+(?:balance\s+|amount\s+)?to\s+${AMOUNT}`, 'i')],
  ['set', new RegExp(String.raw`\b(?:i(?:'ve)?|there(?:'s| is| are)?)\s+(?:only\s+)?(?:have\s+|got\s+)?(?:only\s+)?${AMOUNT}\s+(?:left\s+)?in\s+${WHAT}${END}`, 'i')],
  ['set', new RegExp(String.raw`^\s*(?:my\s+)?${WHAT}\s+(?:is|has)\s+(?:now\s+|only\s+)*(?:at\s+)?${AMOUNT}\s*(?:now|left)?\s*[.!]?\s*$`, 'i')],
];
const IT = /^(it|that|this|there|them|those|that one|this one)$/i;
/** A question, or money going to someone else, isn't a change to a balance. */
const NOT_OURS = /\?|^\s*(?:what|how|when|why|which|who|where|can i|could i|should i|if i|did|do|does|is|are|am|will)\b|\b(what if|if i)\b/i;

/** Everything they have (and owe) that a message can mean, with its amount in the app now. */
export function moneyPlaces(state) {
  let m;
  try { m = moneyTotal(state); } catch { return []; }
  const out = [];
  if (m.typed != null) out.push({ what: 'have', id: 'have', name: 'Cash and checking', now: r2(m.typed) });
  else if (m.cash != null) out.push({ what: 'cash', id: 'cash', name: 'Cash', now: r2(m.cash) });
  for (const p of m.pockets) out.push({ what: 'pocket', id: p.id, name: p.name, now: r2(p.balance) });
  for (const g of state?.savingsGoals || []) out.push({ what: 'goal', id: g.id, name: g.name, now: r2(num(g.currentAmount)), starter: Boolean(g.starter) });
  for (const d of state?.debts || []) if (num(d.balance) > 0) out.push({ what: 'debt', id: d.id, name: d.name, now: r2(num(d.balance)) });
  return out;
}

const names = (p, said) => {
  const text = ` ${words(said)} `;
  const full = words(p.name);
  if (full && text.includes(` ${full} `)) return true;
  if (p.what === 'have') return /\b(cash|on hand|what i have|money i have)\b/.test(text);
  if (p.what === 'cash') return /\bcash\b/.test(text);
  if (p.what === 'goal' && (p.starter || /\b(starter|emergency)\b/i.test(p.name)) && /\b(starter|emergency) (fund|savings)\b/.test(text)) return true;
  const own = full.split(' ').filter((w) => w.length > 2 && !FILLER.has(w));
  return own.length > 0 && own.every((w) => text.includes(` ${w} `));
};

/** The places a message names. A pocket called "Rent cash" beats loose cash; "savings" is every goal. */
function namedIn(said, places) {
  const hits = places.filter((p) => names(p, said));
  const own = hits.filter((p) => p.what !== 'have' && p.what !== 'cash');
  if (own.length) return own;
  if (hits.length) return hits;
  return /\bsavings\b/.test(words(said)) ? places.filter((p) => p.what === 'goal') : [];
}

const strip = ({ what, id, name }) => ({ what, id, name });
const label = (p) => (p.what === 'debt' ? `${p.name} (you owe ${usd(p.now)})` : `${p.name} (${usd(p.now)})`);

/** The card for one place, or the question that's still open. */
function offer(p, op, amount) {
  // Drawing on a card or credit line means owing more.
  const next = r2(op === 'set' ? amount : p.now + ((op === 'in') === (p.what !== 'debt') ? amount : -amount));
  if (next < 0) {
    return {
      reply: `The app shows ${usd(p.now)} in ${p.name}, so ${usd(amount)} can’t all come from it. How much is in it now?`,
      pick: { op: 'set', amount: null, options: [strip(p)] },
    };
  }
  if (next === p.now) return { reply: `${p.name} already shows ${usd(p.now)}. Nothing to change.` };
  return {
    reply: `Check it, then tap Save.${p.what === 'debt' || op === 'set' ? '' : ' This isn’t logged as spending.'}`,
    proposals: [p.what === 'debt'
      ? { kind: 'update_debt', debt: p.name, balance: next }
      : { kind: 'set_money', what: p.what, id: p.id, name: p.name, newAmount: next }],
  };
}

function whichOne(op, amount, options) {
  const did = op === 'out' ? `Where did the ${usd(amount)} come from?` : op === 'in' ? `Where did the ${usd(amount)} go?` : `Which one is ${usd(amount)} now?`;
  return { reply: did, pick: { op, amount, options: options.slice(0, 6).map(strip) } };
}

export function moneyChange(text, state, { turns = [], pending = null } = {}) {
  const said = String(text || '').replace(/[’‘]/g, "'").trim();
  if (!said || said.length > 200) return null;
  const places = moneyPlaces(state);

  // The answer to the question just asked: a name, or an amount.
  if (pending) {
    const options = pending.options.map((o) => places.find((p) => p.what === o.what && p.id === o.id)).filter(Boolean);
    const amounts = [...said.matchAll(new RegExp(AMOUNT, 'gi'))].map((m) => num(m.groups.amount.replace(/,/g, '')));
    if (pending.amount == null) {
      const none = /\b(nothing|none|zero|empty|all gone)\b/i.test(said);
      if (options.length === 1 && said.length <= 60 && (amounts.length === 1 || none)) return offer(options[0], 'set', none ? 0 : amounts[0]);
    } else if (!amounts.length && said.length <= 60) {
      const exact = options.filter((p) => words(p.name) === words(said));
      const hit = exact.length ? exact : namedIn(said, options);
      if (hit.length === 1) return offer(hit[0], pending.op, pending.amount);
    }
  }

  if (NOT_OURS.test(said) || (said.match(/\d[\d,.]*/g) || []).length !== 1) return null;
  // "Starter fund is wrong, it should be 100 less."
  const off = new RegExp(String.raw`\b(?:is|should be|has)\s+${AMOUNT}\s+(less|lower|more|higher|too (?:much|high|low|little))\b`, 'i').exec(said);
  if (off) {
    const about = namedIn(said, places).filter((p) => p.what !== 'debt');
    const down = /less|lower|too (?:much|high)/i.test(off[2]);
    return about.length === 1 ? offer(about[0], down ? 'out' : 'in', num(off.groups.amount.replace(/,/g, ''))) : null;
  }
  let op = null; let m = null;
  for (const [kind, re] of FORMS) { m = re.exec(said); if (m) { op = kind; break; } }
  if (!m) return null;
  const amount = num(m.groups.amount.replace(/,/g, ''));
  const target = m.groups.target.trim();
  if (!(amount > 0) && op !== 'set') return null;

  if (!IT.test(target)) {
    const hit = namedIn(target, places);
    // A debt by name is a payment, a purchase on the card or a new balance: the AI has those.
    if (!hit.length || hit.every((p) => p.what === 'debt')) return null;
    return hit.length === 1 ? offer(hit[0], op, amount) : whichOne(op, amount, hit);
  }

  // "it": what they themselves talked about last. What only our answer mentioned is a guess, so ask.
  const mine = [...turns].reverse().find((t) => t.role === 'user' && t.content);
  const theirs = [...turns].reverse().find((t) => t.role === 'assistant' && t.content);
  const about = namedIn(mine?.content || '', places);
  if (about.length === 1 && !(op === 'in' && about[0].what === 'debt')) return offer(about[0], op, amount);
  if (op !== 'out') return null; // "change it to 65" can be a bill
  const heard = [...about, ...namedIn(theirs?.content || '', places)];
  const options = [...new Set([...heard, ...places.filter((p) => p.what !== 'debt')])];
  if (!options.length) return { reply: `Which money did the ${usd(amount)} come from? Nothing like it is in the app yet. You can add cash and savings on the Savings page.` };
  return options.length === 1 ? offer(options[0], op, amount) : whichOne(op, amount, options);
}

export const placeLabel = (o, state) => { const p = moneyPlaces(state).find((x) => x.what === o.what && x.id === o.id); return p ? label(p) : o.name; };

/** An AI's new amount has to come from what they said: the number itself, or that much more or less. */
export function fitsWords(p, said, state) {
  if (p.kind !== 'set_money') return true;
  const place = findPlace(p, state);
  const amounts = (String(said).match(/\d[\d,]*(?:\.\d+)?/g) || []).map((x) => num(x.replace(/,/g, '')));
  if (!amounts.length) return num(p.newAmount) === 0; // "it's empty now"
  return Boolean(place) && amounts.some((a) => [a, place.now + a, place.now - a].some((x) => Math.abs(x - num(p.newAmount)) < 0.01));
}

/** The place an AI's `set_money` names, or null when it isn't exactly one. */
export function findPlace(p, state) {
  const places = moneyPlaces(state).filter((x) => x.what !== 'debt');
  if (p.what) return places.find((x) => x.what === p.what && x.id === p.id) ?? null;
  const hit = namedIn(p.name, places);
  return hit.length === 1 ? hit[0] : null;
}
