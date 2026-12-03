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
