/**
 * Prompt building and output validation for the AI endpoint.
 *
 * The client sends a compact *summary* (category totals, top merchants, debts), never raw
 * transactions or notes. Everything is re-validated here: the endpoint only ever runs these two
 * fixed tasks, so it can't be used as a general-purpose chatbot on our neuron budget.
 */

export const EXPENSE_CATEGORIES = [
  'Housing', 'Food', 'Transport', 'Entertainment', 'Healthcare', 'Shopping',
  'Utilities', 'Personal', 'Education', 'Subscriptions', 'Debt Payment', 'Other',
];
export const INCOME_CATEGORIES = ['Salary', 'Freelance', 'Investment', 'Gift', 'Refund', 'Other'];
const STRATEGIES = ['avalanche', 'snowball', 'hybrid'];
// 'custom' = the person chose the order themselves (debts are listed in that order).
const CURRENT_STRATEGIES = [...STRATEGIES, 'custom'];
const EFFORTS = ['easy', 'medium', 'hard'];

// ── Input sanitising ───────────────────────────────────────────────────────────

export function cleanText(v, max = 40) {
  return String(v ?? '')
    .replace(/[\u0000-\u001f\u007f]+/g, ' ')
    .replace(/[`{}<>]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, max);
}

export function cleanNum(v, max = 1e7) {
  const n = Number(v);
  if (!Number.isFinite(n)) return 0;
  return Math.round(Math.min(Math.max(n, 0), max) * 100) / 100;
}

function cleanMap(obj, maxKeys = 14) {
  const out = {};
  if (!obj || typeof obj !== 'object') return out;
  for (const [k, v] of Object.entries(obj).slice(0, maxKeys)) {
    const amt = cleanNum(v);
    if (amt > 0) out[cleanText(k, 24)] = amt;
  }
  return out;
}

function cleanList(list, max, mapFn) {
  return (Array.isArray(list) ? list : []).slice(0, max).map(mapFn).filter(Boolean);
}

export function sanitizeSnapshot(s = {}) {
  return {
    income: cleanNum(s.income),
    needs: cleanMap(s.needs),
    wants: cleanMap(s.wants),
    cashRemaining: Math.round(Number(s.cashRemaining) || 0),
    topMerchants: cleanList(s.topMerchants, 12, (m) => m && ({
      name: cleanText(m.name), category: cleanText(m.category, 24), monthly: cleanNum(m.monthly), count: cleanNum(m.count, 999),
    })),
    recurring: cleanList(s.recurring, 15, (m) => m && ({
      name: cleanText(m.name), monthly: cleanNum(m.monthly), tracked: Boolean(m.tracked),
    })),
    debts: cleanList(s.debts, 10, (d) => d && ({
      name: cleanText(d.name), balance: cleanNum(d.balance), apr: cleanNum(d.apr, 100), minPayment: cleanNum(d.minPayment),
    })),
    extraDebtPayment: cleanNum(s.extraDebtPayment),
    strategy: CURRENT_STRATEGIES.includes(s.strategy) ? s.strategy : 'avalanche',
    goals: cleanList(s.goals, 5, (g) => g && ({
      name: cleanText(g.name), target: cleanNum(g.target), saved: cleanNum(g.saved),
    })),
  };
}

// ── Coach ──────────────────────────────────────────────────────────────────────

export const COACH_SCHEMA = {
  type: 'object',
  properties: {
    headline: { type: 'string' },
    cuts: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          title: { type: 'string' },
          category: { type: 'string' },
          monthlySaving: { type: 'number' },
          why: { type: 'string' },
          effort: { type: 'string', enum: EFFORTS },
        },
        required: ['title', 'category', 'monthlySaving', 'why', 'effort'],
      },
    },
    debt: {
      type: 'object',
      properties: {
        strategy: { type: 'string', enum: STRATEGIES },
        why: { type: 'string' },
        steps: { type: 'array', items: { type: 'string' } },
      },
      required: ['strategy', 'why', 'steps'],
    },
    watchouts: { type: 'array', items: { type: 'string' } },
  },
  required: ['headline', 'cuts', 'debt', 'watchouts'],
};

export function coachMessages(snap) {
  const system = [
    'You are a frugal, practical personal-finance coach inside a budgeting app.',
    'You get a JSON summary of one person\'s last 3 months (monthly averages in their currency).',
    'Give specific, realistic suggestions based ONLY on the numbers provided. Never invent income, accounts or merchants.',
    'Rules:',
    '- cuts: 2 to 5 concrete actions, biggest realistic saving first. Prefer wants over needs; for needs suggest cheaper alternatives (e.g. meal prep, refinancing, switching plans).',
    '- "recurring" lists repeating bills and subscriptions; tracked=false means the person may have forgotten it. Name specific merchants or subscriptions when relevant, e.g. cancel or pause one.',
    '- monthlySaving must be a realistic monthly amount and never more than what is currently spent on that category or merchant.',
    '- category must be one of the categories in the data.',
    '- debt.strategy: avalanche (highest APR first) saves the most interest; snowball (smallest balance first) gives quick wins; hybrid balances both. Pick what fits these debts and explain in one sentence.',
    '- debt.steps: 2 to 4 short ordered steps naming the debts.',
    '- watchouts: 0 to 3 short risks (e.g. spending above income, no emergency savings, very high APR).',
    '- Plain language, no jargon, each text under 160 characters. You are not a licensed advisor; do not recommend specific investments.',
  ].join('\n');
  return [
    { role: 'system', content: system },
    { role: 'user', content: JSON.stringify(snap) },
  ];
}

/** Keep only well-formed, plausible advice. Savings are capped at what is actually spent. */
export function validateCoach(raw, snap) {
  const r = typeof raw === 'string' ? safeParse(raw) : raw;
  if (!r || typeof r !== 'object') return null;

  const spend = { ...snap.needs, ...snap.wants };
  for (const m of snap.topMerchants) spend[m.category] = Math.max(spend[m.category] || 0, m.monthly);
  const totalSpend = Object.values(spend).reduce((a, b) => a + b, 0);

  const cuts = (Array.isArray(r.cuts) ? r.cuts : []).slice(0, 5).map((c) => {
    const category = cleanText(c?.category, 24);
    const cap = spend[category] ?? totalSpend;
    const monthlySaving = Math.min(cleanNum(c?.monthlySaving), cap);
    if (!c?.title || monthlySaving <= 0) return null;
    return {
      title: cleanText(c.title, 90),
      category,
      monthlySaving: Math.round(monthlySaving),
      why: cleanText(c.why, 200),
      effort: EFFORTS.includes(c.effort) ? c.effort : 'medium',
    };
  }).filter(Boolean);

  const d = r.debt || {};
  return {
    headline: cleanText(r.headline, 160),
    cuts,
    debt: snap.debts.length ? {
      strategy: STRATEGIES.includes(d.strategy) ? d.strategy : snap.strategy,
      why: cleanText(d.why, 220),
      steps: (Array.isArray(d.steps) ? d.steps : []).slice(0, 4).map((s) => cleanText(s, 180)).filter(Boolean),
    } : null,
    watchouts: (Array.isArray(r.watchouts) ? r.watchouts : []).slice(0, 3).map((s) => cleanText(s, 180)).filter(Boolean),
  };
}

// ── Categorize ─────────────────────────────────────────────────────────────────

export const CATEGORIZE_SCHEMA = {
  type: 'object',
  properties: {
    results: {
      type: 'array',
      items: {
        type: 'object',
        properties: { i: { type: 'number' }, category: { type: 'string' } },
        required: ['i', 'category'],
      },
    },
  },
  required: ['results'],
};

export function sanitizeItems(items) {
  return cleanList(items, 40, (t, i) => t && ({
    i, name: cleanText(t.name, 50), type: t.type === 'income' ? 'income' : 'expense',
  })).filter((t) => t.name);
}

export function categorizeMessages(items) {
  const system = [
    'Classify bank transactions into budget categories.',
    `Expense categories: ${EXPENSE_CATEGORIES.join(', ')}.`,
    `Income categories: ${INCOME_CATEGORIES.join(', ')}.`,
    'Use the transaction type to pick from the right list. Streaming, software and memberships are Subscriptions;',
    'groceries, restaurants and coffee are Food; fuel, rideshare, parking and transit are Transport; rent, mortgage are Housing;',
    'phone, internet, power and water are Utilities. Use Other only when nothing fits.',
    'Return one result per input, using its index i.',
  ].join('\n');
  return [
    { role: 'system', content: system },
    { role: 'user', content: JSON.stringify(items.map(({ i, name, type }) => ({ i, name, type }))) },
  ];
}

export function validateCategories(raw, items) {
  const r = typeof raw === 'string' ? safeParse(raw) : raw;
  const byIndex = new Map(items.map((t) => [t.i, t]));
  const out = {};
  for (const res of Array.isArray(r?.results) ? r.results : []) {
    const t = byIndex.get(Number(res?.i));
    if (!t) continue;
    const allowed = t.type === 'income' ? INCOME_CATEGORIES : EXPENSE_CATEGORIES;
    const match = allowed.find((c) => c.toLowerCase() === String(res.category ?? '').trim().toLowerCase());
    if (match) out[t.i] = match;
  }
  return out;
}

function safeParse(s) {
  try { return JSON.parse(s); } catch { return null; }
}

// ── Assistant chat ─────────────────────────────────────────────────────────────
// A short conversation about the person's own money. The client sends "facts" (totals, debts,
// bills, budgets, goals: numbers the app already computed) and the last few messages. The model
// answers from those facts only and may *suggest* changes; nothing is saved until the person taps
// the suggestion in the app, which checks it again against their real data.

export const CHAT_KINDS = ['add_debt', 'update_debt', 'add_recurring', 'add_transaction', 'add_goal', 'set_budget', 'set_extra_debt'];
const FREQS = ['weekly', 'biweekly', 'monthly', 'quarterly', 'yearly'];
const CHAT_TYPES = ['expense', 'income', 'bill', 'subscription'];
const DEBT_KINDS = ['card', 'loan', 'bnpl'];
const MAX_FACTS = 9000; // characters of JSON
const MAX_TURNS = 10;

/** Any JSON-ish value, cut down: short strings, rounded numbers, short lists, shallow nesting. */
export function sanitizeValue(v, depth = 0) {
  if (v == null) return null;
  if (typeof v === 'boolean') return v;
  if (typeof v === 'number') return Number.isFinite(v) ? Math.round(v * 100) / 100 : null;
  if (typeof v === 'string') return cleanText(v, 60);
  if (depth >= 4) return null;
  if (Array.isArray(v)) return v.slice(0, 25).map((x) => sanitizeValue(x, depth + 1));
  if (typeof v === 'object') {
    const out = {};
    for (const [k, x] of Object.entries(v).slice(0, 30)) {
      const key = cleanText(k, 30);
      if (key) out[key] = sanitizeValue(x, depth + 1);
    }
    return out;
  }
  return null;
}

export function sanitizeFacts(facts) {
  const clean = sanitizeValue(facts && typeof facts === 'object' && !Array.isArray(facts) ? facts : {}) || {};
  // Too big: drop the longest lists' tails until it fits.
  let text = JSON.stringify(clean);
  for (let i = 0; i < 40 && text.length > MAX_FACTS; i++) {
    const lists = [];
    const walk = (o) => { for (const x of Object.values(o || {})) { if (Array.isArray(x)) lists.push(x); else if (x && typeof x === 'object') walk(x); } };
    walk(clean);
    const longest = lists.sort((a, b) => b.length - a.length)[0];
    if (!longest?.length) break;
    longest.splice(Math.ceil(longest.length * 0.6));
    text = JSON.stringify(clean);
  }
  return text.length > MAX_FACTS ? {} : clean;
}

export function sanitizeTurns(messages) {
  const list = (Array.isArray(messages) ? messages : [])
    .filter((m) => m && (m.role === 'user' || m.role === 'assistant') && typeof m.content === 'string')
    .slice(-MAX_TURNS)
    .map((m) => ({
      role: m.role,
      content: String(m.content).replace(/[\u0000-\u0008\u000b-\u001f\u007f]+/g, ' ').trim().slice(0, m.role === 'user' ? 500 : 900),
    }))
    .filter((m) => m.content);
  // The model needs to answer a person, so the conversation ends on their message.
  while (list.length && list[list.length - 1].role !== 'user') list.pop();
  return list;
}

export const CHAT_SCHEMA = {
  type: 'object',
  properties: {
    reply: { type: 'string' },
    proposals: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          kind: { type: 'string', enum: CHAT_KINDS },
          name: { type: 'string' },
          debt: { type: 'string' },
          amount: { type: 'number' },
          balance: { type: 'number' },
          apr: { type: 'number' },
          minPayment: { type: 'number' },
          dueDay: { type: 'number' },
          creditLimit: { type: 'number' },
          debtKind: { type: 'string', enum: DEBT_KINDS },
          frequency: { type: 'string', enum: FREQS },
          type: { type: 'string', enum: CHAT_TYPES },
          category: { type: 'string' },
          date: { type: 'string' },
        },
        required: ['kind'],
      },
    },
  },
  required: ['reply', 'proposals'],
};

export function chatMessages(facts, turns) {
  const system = [
    'You are the money assistant inside FinanceOS, a personal budgeting and debt-payoff app. You talk to one person about their own money.',
    'FACTS below is their data, already calculated by the app (USD). Answer ONLY from FACTS. Never invent numbers, debts, bills or accounts.',
    'If FACTS doesn\'t have what is needed, say so in one sentence and say where in the app to add it.',
    'Quote the app\'s numbers as they are (safeToSpend, debt.debtFree, debt.monthsToGo, income, budgets). Only do simple arithmetic on them (add, subtract, divide by days).',
    'Replies: plain, friendly, short (1 to 4 sentences, under 600 characters), no markdown tables, no headings. You are not a licensed advisor; don\'t recommend specific investments or lenders.',
    '',
    'Filling in data: when the person tells you about a debt, bill, subscription, paycheck, purchase, goal or budget, or asks you to add or change one, put it in "proposals". The app shows each proposal as a card and saves it only if they tap it, so never claim something is already saved; say "tap Add to save it" or similar.',
    'Proposal kinds and fields:',
    '- add_debt: name, balance, apr (percent, e.g. 24.99), minPayment (monthly), dueDay (1-31), debtKind (card|loan|bnpl), creditLimit.',
    '- update_debt: debt (exact name from FACTS), and only the fields that change: balance, apr, minPayment, dueDay.',
    '- add_recurring: name, amount (each time), frequency (weekly|biweekly|monthly|quarterly|yearly), date (next due, YYYY-MM-DD), type (bill|subscription|income), category; debt (a debt name) if it is that debt\'s payment.',
    '- add_transaction: name, amount, date (YYYY-MM-DD, not in the future), type (expense|income), category; debt (a debt name) if it paid a debt.',
    '- add_goal: name, amount (target), date (optional deadline).',
    '- set_budget: category (a budget name), amount (monthly limit).',
    '- set_extra_debt: amount (extra per month on top of minimums).',
    `Expense categories: ${EXPENSE_CATEGORIES.join(', ')}. Income categories: ${INCOME_CATEGORIES.join(', ')}.`,
    'Work out dates from FACTS.today ("the 15th" = the next 15th). If a required value is missing (a debt with no balance, a bill with no amount), ask for it instead of guessing, and return no proposal for it.',
    'Only propose what the person asked for or clearly told you. Otherwise return an empty proposals list.',
    '',
    `FACTS: ${JSON.stringify(facts)}`,
  ].join('\n');
  return [{ role: 'system', content: system }, ...turns];
}

const num = (v) => (v == null || v === '' || !Number.isFinite(Number(v)) ? null : Number(v));

/** Keep a reply and only well-formed proposals. The app checks proposals again against the data. */
export function validateChat(raw) {
  const r = typeof raw === 'string' ? safeParse(raw) : raw;
  if (!r || typeof r !== 'object') return null;
  const reply = String(r.reply ?? '').replace(/[\u0000-\u0009\u000b-\u001f\u007f]+/g, ' ').trim().slice(0, 900);
  const proposals = (Array.isArray(r.proposals) ? r.proposals : []).slice(0, 5).map((p) => {
    if (!p || !CHAT_KINDS.includes(p.kind)) return null;
    const out = { kind: p.kind };
    for (const k of ['name', 'debt', 'category']) if (p[k]) out[k] = cleanText(p[k], 40);
    for (const k of ['amount', 'balance', 'apr', 'minPayment', 'dueDay', 'creditLimit']) {
      const n = num(p[k]);
      if (n != null && n >= 0 && n <= 1e7) out[k] = Math.round(n * 100) / 100;
    }
    if (DEBT_KINDS.includes(p.debtKind)) out.debtKind = p.debtKind;
    if (FREQS.includes(p.frequency)) out.frequency = p.frequency;
    if (CHAT_TYPES.includes(p.type)) out.type = p.type;
    if (/^\d{4}-\d{2}-\d{2}$/.test(String(p.date ?? ''))) out.date = p.date;
    return out;
  }).filter(Boolean);
  if (!reply && !proposals.length) return null;
  return { reply: reply || 'Here’s what I can add for you:', proposals };
}
