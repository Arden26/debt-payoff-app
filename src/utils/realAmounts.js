/**
 * Is every dollar amount in an AI's answer real? The app works out the numbers and the AI is told to
 * copy them, but a small model sometimes makes one up. An amount passes when it's
 *  - in what the app gave the AI, or in what was said in the chat (rounding is fine), or
 *  - simple maths on those: a total of a list, two of them added or taken apart, so much a week or a
 *    year, what was spent on something over some days, a month's interest.
 * Loose on purpose: turning down a right answer costs more than missing a near miss.
 */
const num = (s) => Number(String(s).replace(/,/g, ''));
const NUMBER = /(?<![\d.])\d[\d,]*(?:\.\d+)?k?/gi;
const inText = (t) => (String(t).replace(/\d{4}-\d{2}-\d{2}/g, ' ').match(NUMBER) || []).map((x) => (/k$/i.test(x) ? num(x.slice(0, -1)) * 1000 : num(x))).filter(Number.isFinite);
const MONEY = /\$\s?(\d[\d,]*(?:\.\d+)?)(k\b)?/gi;
/** Numbers in the facts that aren't money. */
const NOT_MONEY = /day|month(?:s|sToGo)$|entries|missed|apr|util|percent|banks|^in(?:Days)$/i;
const words = (s) => ` ${String(s || '').toLowerCase().replace(/['’]/g, '').replace(/[^a-z0-9]+/g, ' ').trim()} `;
const sum = (list) => list.reduce((a, b) => a + b, 0);
const times = [2, 3, 4, 6, 12, 26, 52, 52 / 12, 26 / 12];

/** Everything countable in the facts: plain amounts, sums that need no question, and named things. */
function collect(facts) {
  const known = []; const named = [];
  const walk = (v, key = '') => {
    if (typeof v === 'number') { if (!NOT_MONEY.test(key)) known.push(Math.abs(v)); return; }
    if (typeof v === 'string') { known.push(...inText(v)); return; }
    if (Array.isArray(v)) {
      v.forEach((x) => walk(x, key));
      const rows = v.filter((x) => x && typeof x === 'object');
      for (const k of new Set(rows.flatMap(Object.keys))) {
        const col = rows.map((r) => r[k]).filter((x) => typeof x === 'number');
        if (NOT_MONEY.test(k) || col.length < 2) continue;
        // The whole list, or its newest few ("your last three paychecks"), as a total or an average.
        for (let n = 2; n <= col.length; n++) { const s = sum(col.slice(0, n)); known.push(Math.abs(s), Math.abs(s / n)); }
      }
      return;
    }
    if (!v || typeof v !== 'object') return;
    const own = Object.entries(v).filter(([k, x]) => typeof x === 'number' && !NOT_MONEY.test(k)).map(([, x]) => x);
    if (typeof v.name === 'string') named.push({ name: words(v.name), amounts: own });
    // What's left: a goal's target less what's saved, a limit less what's spent.
    if (own.length <= 8) own.forEach((a, i) => own.slice(i + 1).forEach((b) => known.push(Math.abs(a - b))));
    if (v.balance > 0 && v.apr > 0) known.push((v.balance * v.apr) / 1200, (v.balance * v.apr) / 100);
    for (const [k, x] of Object.entries(v)) walk(x, k);
  };
  walk(facts);
  return { known, named };
}

/** What came in or went out over some days, in all, per category, and per place they mention. */
function overDays(history, talk) {
  const rows = (history?.recent || []).map((l) => /^(\d{4}-\d{2}-\d{2}) ([+-])([\d.]+) (.*) \[(.*?)\]/.exec(l)).filter(Boolean)
    .map(([, date, sign, amount, name, category]) => ({ date, sign, amount: Number(amount), name: words(name), category }));
  const groups = [(r) => r.sign === '+', (r) => r.sign === '-'];
  for (const c of new Set(rows.map((r) => r.category))) groups.push((r) => r.category === c && r.sign === '-');
  for (const n of new Set(rows.map((r) => r.name))) if (n.split(' ').some((w) => w.length > 2 && talk.includes(` ${w} `))) groups.push((r) => r.name === n);
  const out = [];
  for (const g of groups) {
    const days = [];
    for (const r of rows.filter(g)) { if (days.at(-1)?.date === r.date) days.at(-1).sum += r.amount; else days.push({ date: r.date, sum: r.amount }); }
    for (let i = 0; i < days.length; i++) { let s = 0; for (let j = i; j < days.length; j++) { s += days[j].sum; out.push(s); } }
  }
  // Months and pay periods, category by category ("Food 120, Transport 99").
  for (const list of [history?.months, history?.payPeriods]) {
    const by = {};
    for (const m of Array.isArray(list) ? list : []) for (const [, c, a] of String(m?.topSpending || '').matchAll(/([A-Za-z &]+?) (\d[\d,.]*)(?:,|$)/g)) (by[c.trim()] ??= []).push(num(a));
    for (const col of Object.values(by)) for (let n = 2; n <= col.length; n++) { const s = sum(col.slice(0, n)); out.push(s, s / n); }
  }
  return out;
}

const near = (list, n, slack) => list.some((k) => Math.abs(k - n) <= slack);
const ABOUT = /\b(?:about|around|roughly|nearly|almost|over|under|close to|up to|more than|less than|at least)\s*$|~\s*$/i;
/** "Even $20 a paycheck helps": a suggestion, not a fact about their money. */
const IDEA = /\b(?:could|can|try|even|aim|maybe|consider|start with|say|would|like)\b/i;
const FACT = /\b(?:owe|owed|balance|have|left|total|spent|paid|earned|cost|costs|due|save|saves|short)\b/i;
const HISTORY = /\b(?:spen[dt]\w*|bought|paid|went|came in|earned|made|week|month|yesterday|between|since|average|total|purchases?|trips?)\b/i;

/** The sentences of a reply holding an amount nothing backs up. */
export function madeUpSentences(reply, facts, turns = []) {
  const said = turns.map((t) => t.content).join('\n');
  const asked = turns.filter((t) => t.role === 'user').at(-1)?.content || '';
  const { known, named } = collect(facts);
  const typed = turns.filter((t) => t.role === 'user').flatMap((t) => inText(t.content));
  known.push(...inText(said));
  const f = facts || {};
  const base = [f.onHand, f.money?.total, f.money?.cashAndChecking, f.money?.savings, f.payday?.amount, f.safeToSpend?.total, f.safeToSpend?.billsBeforePayday, f.month?.in, f.month?.out, f.debt?.total]
    .filter((x) => typeof x === 'number').map(Math.abs);
  const talk = words(`${asked} ${reply}`);
  const about = named.filter((x) => x.name.trim() && talk.includes(x.name)).flatMap((x) => x.amounts.map(Math.abs));
  const counts = inText(`${asked} ${reply}`.replace(MONEY, ' ')).filter((n) => n >= 2 && n <= 60);
  let days = null;

  const sentences = String(reply).split('\n').flatMap((l) => l.split(/(?<=[.!?])\s+/));
  const amounts = sentences.flatMap((s) => [...s.matchAll(MONEY)].map((m) => {
    const n = num(m[1]) * (m[2] ? 1000 : 1);
    const before = s.slice(0, m.index);
    return { s, n, slack: ABOUT.test(before) || m[2] ? Math.max(1, n * 0.05) : /\.\d/.test(m[1]) ? 0.02 : 1.01 };
  }));
  const good = new Set(amounts.filter((a) => a.n === 0 || near(known, a.n, a.slack)));
  // Maths can build on an amount that already checked out, so go round until nothing new passes.
  for (let round = 0; round < 3 && good.size < amounts.length; round++) {
    const stated = [...new Set([...good].map((a) => a.n))];
    const parts = [...new Set([...stated, ...typed, ...about, ...base])];
    const made = [];
    parts.forEach((a, i) => {
      for (const t of [...times, ...counts]) made.push(a * t, a / t);
      parts.slice(i + 1).forEach((b) => made.push(a + b, Math.abs(a - b)));
    });
    const both = [...new Set([...stated, ...typed])].slice(0, 10);
    for (let bits = 1; bits < 1 << both.length; bits++) made.push(sum(both.filter((_, i) => bits & (1 << i))));
    const size = good.size;
    for (const a of amounts) {
      if (good.has(a)) continue;
      const others = made;
      if (near(others, a.n, a.slack)
        || (IDEA.test(a.s) && !FACT.test(a.s) && a.n % 5 === 0 && a.n <= 500)
        || (HISTORY.test(`${a.s} ${asked}`) && !/\b(?:owe|owed|balance)\b/i.test(a.s) && near(days ??= overDays(f.history, talk), a.n, a.slack))) good.add(a);
    }
    if (good.size === size) break;
  }
  return [...new Set(amounts.filter((a) => !good.has(a)).map((a) => a.s))];
}

export const UNSURE_NOTE = 'I’m not sure of the numbers for that one, so I won’t guess. Try asking it another way.';

/** The reply without those sentences ('' when nothing is left). The same reply when it all checks out. */
export function withRealAmounts(chat, facts, turns) {
  const bad = new Set(madeUpSentences(chat.reply, facts, turns));
  if (!bad.size) return chat;
  const reply = chat.reply.split('\n').map((l) => l.split(/(?<=[.!?])\s+/).filter((s) => !bad.has(s)).join(' '))
    .filter((l) => !/^\s*[-•*]?\s*$/.test(l)).join('\n').trim();
  return { ...chat, reply };
}
