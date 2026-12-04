import { monthlyEquivalent, toISODate, addDays } from './formatters.js';
import { simulatePayoff } from './debtCalc.js';
import { buildIncomePlan, categoryAverage, INCOME_WEEKS } from './incomePlan.js';

// ── Debt budget ────────────────────────────────────────────────────────────────

/**
 * What actually goes to debts each month: every minimum payment plus the extra payment.
 * (simulatePayoff expects the total monthly amount for ALL debt payments — not income.)
 */
export function debtBudget(settings, debts) {
  const mins = (debts || [])
    .filter((d) => parseFloat(d.balance) > 0)
    // A minimum is never more than what's left (a pay-in-4 plan with one payment to go).
    .reduce((s, d) => s + Math.min(parseFloat(d.minPayment) || 0, parseFloat(d.balance) || 0), 0);
  return mins + (parseFloat(settings?.extraDebtPayment) || 0);
}

// ── Merchant names ─────────────────────────────────────────────────────────────

const NOISE = /\b(pos|debit|credit|purchase|card|visa|mc|ach|online|payment|recurring|www|com|inc|llc|ltd)\b/g;

/** "SQ *BLUE BOTTLE #1234 SF" → "blue bottle". Used to match the same merchant across rows. */
export function normalizeMerchant(name) {
  return String(name || '')
    .toLowerCase()
    .replace(/^(sq|tst|sp|py|pp|paypal)\s*\*\s*/, '')
    .replace(/[*#].*$/, ' ')
    .replace(/\d+/g, ' ')
    .replace(/[^a-z&' ]+/g, ' ')
    .replace(NOISE, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .split(' ')
    .slice(0, 3)
    .join(' ');
}

/**
 * The category you most recently gave each merchant — so a repeat merchant is categorised
 * instantly, offline, without spending any AI budget.
 */
export function buildMerchantMemory(transactions) {
  const memory = new Map();
  const sorted = [...(transactions || [])].sort((a, b) => String(a.date).localeCompare(String(b.date)));
  for (const t of sorted) {
    const key = normalizeMerchant(t.name);
    if (key && t.category && t.category !== 'Other') memory.set(`${t.type}:${key}`, t.category);
  }
  return memory;
}

export function recallCategory(memory, name, type = 'expense') {
  const key = normalizeMerchant(name);
  return key ? memory.get(`${type}:${key}`) ?? null : null;
}

// ── Recurring-charge detection (no AI) ─────────────────────────────────────────

const VARIABLE_CATEGORIES = new Set(['Food', 'Shopping', 'Transport']);

const FREQS = [
  { frequency: 'weekly', min: 6, max: 8, days: 7 },
  { frequency: 'biweekly', min: 13, max: 16, days: 14 },
  { frequency: 'monthly', min: 26, max: 35, days: 30 },
  { frequency: 'quarterly', min: 85, max: 97, days: 91 },
  { frequency: 'yearly', min: 350, max: 380, days: 365 },
];

const median = (xs) => {
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};

const dayNum = (iso) => {
  const [y, m, d] = iso.split('-').map(Number);
  return Date.UTC(y, m - 1, d) / 86400000;
};

/**
 * Charges that repeat at a steady interval with a steady amount, and aren't tracked under
 * Recurring yet — usually forgotten subscriptions.
 */
export function detectRecurring(transactions, recurringItems = [], today = new Date()) {
  const tracked = new Set(recurringItems.map((r) => normalizeMerchant(r.name)).filter(Boolean));
  const cutoff = addDays(toISODate(today), -400);
  const groups = new Map();
  for (const t of transactions || []) {
    if (t.type !== 'expense' || !t.date || t.date < cutoff || !(t.amount > 0)) continue;
    // Debt payments are already tracked on Debt payoff (due day and reminders).
    if (t.category === 'Debt Payment' || t.debtId) continue;
    const key = normalizeMerchant(t.name);
    if (!key || tracked.has(key)) continue;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(t);
  }

  const found = [];
  for (const [key, txs] of groups) {
    txs.sort((a, b) => a.date.localeCompare(b.date));
    const gaps = txs.slice(1).map((t, i) => dayNum(t.date) - dayNum(txs[i].date)).filter((g) => g > 0);
    if (!gaps.length) continue;
    const gap = median(gaps);
    const freq = FREQS.find((f) => gap >= f.min && gap <= f.max);
    if (!freq) continue;
    // Weekly/biweekly/monthly need 3+ charges; quarterly/yearly can't, so 2 will do.
    if (txs.length < (freq.days >= 91 ? 2 : 3)) continue;

    const amounts = txs.map((t) => t.amount);
    const typical = median(amounts);
    // Everyday spending (groceries, shopping, fuel) repeats but isn't a bill: only count it if the
    // amount is essentially identical every time, like a membership. Bills may vary by 15%.
    const everyday = VARIABLE_CATEGORIES.has(txs[txs.length - 1].category);
    const tolerance = everyday ? 0.01 : 0.15;
    const steady = amounts.filter((a) => Math.abs(a - typical) <= Math.max(everyday ? 0.01 : 1, typical * tolerance)).length;
    if (steady / amounts.length < 0.75) continue;
    // Stale: last charge was more than ~1.5 intervals ago, so it was probably cancelled.
    const last = txs[txs.length - 1];
    const sinceLast = dayNum(toISODate(today)) - dayNum(last.date);
    if (sinceLast > freq.days * 1.5 + 3) continue;

    found.push({
      key,
      name: last.name,
      amount: Math.round(typical * 100) / 100,
      frequency: freq.frequency,
      monthly: Math.round(monthlyEquivalent(typical, freq.frequency) * 100) / 100,
      category: last.category || 'Subscriptions',
      lastDate: last.date,
      nextDate: addDays(last.date, freq.days),
      count: txs.length,
    });
  }
  return found.sort((a, b) => b.monthly - a.monthly);
}

// ── AI coach snapshot ──────────────────────────────────────────────────────────

/** Essentials, for the coach's needs vs wants. */
const NEEDS_CATS = new Set(['Housing', 'Food', 'Transport', 'Healthcare', 'Utilities']);

const round = (n) => Math.round(n || 0);
const roundMap = (obj) => Object.fromEntries(
  Object.entries(obj || {}).filter(([, v]) => v >= 1).map(([k, v]) => [k, round(v)])
);

/**
 * A compact, anonymous summary for the AI coach: monthly averages, top merchants and debts.
 * No raw transactions, dates, notes or the sync code leave the device.
 */
export function buildSnapshot(state, today = new Date()) {
  // The same numbers as the Plan page (one calculation): 13 weeks of counted income, spending per
  // category over the same weeks, and what's left after spending, savings and debt.
  const plan = buildIncomePlan(state, { today });
  const byCategory = plan.ready ? plan.byCategory : categoryAverage(state.transactions, INCOME_WEEKS, today);
  const needs = {};
  const wants = {};
  for (const [c, v] of Object.entries(byCategory)) {
    if (c === 'Savings') continue;
    (NEEDS_CATS.has(c) ? needs : wants)[c] = v;
  }
  const since = addDays(toISODate(today), -90);

  const merchants = new Map();
  for (const t of state.transactions || []) {
    if (t.type !== 'expense' || !t.date || t.date < since) continue;
    const key = normalizeMerchant(t.name) || t.category;
    const m = merchants.get(key) || { name: t.name, category: t.category || 'Other', total: 0, count: 0 };
    m.total += t.amount || 0;
    m.count += 1;
    merchants.set(key, m);
  }
  const topMerchants = [...merchants.values()]
    .sort((a, b) => b.total - a.total)
    .slice(0, 12)
    .map((m) => ({ name: m.name, category: m.category, monthly: round(m.total / 3), count: m.count }));

  const recurring = [
    ...(state.recurringItems || [])
      .filter((r) => r.isActive && r.type !== 'income')
      .map((r) => ({ name: r.name, monthly: round(monthlyEquivalent(r.amount, r.frequency)), tracked: true })),
    ...detectRecurring(state.transactions, state.recurringItems, today)
      .map((r) => ({ name: r.name, monthly: round(r.monthly), tracked: false })),
  ].slice(0, 15);

  return {
    income: round(plan.ready ? plan.overview.income : 0),
    needs: roundMap(needs),
    wants: roundMap(wants),
    cashRemaining: round(plan.ready ? plan.overview.left : 0),
    topMerchants,
    recurring,
    debts: (state.debts || [])
      .filter((d) => parseFloat(d.balance) > 0)
      .map((d) => ({ name: d.name, balance: round(parseFloat(d.balance)), apr: parseFloat(d.apr) || 0, minPayment: round(parseFloat(d.minPayment)) })),
    extraDebtPayment: round(parseFloat(state.settings?.extraDebtPayment)),
    strategy: state.settings?.debtStrategy || 'avalanche',
    goals: (state.savingsGoals || [])
      .filter((g) => (g.currentAmount || 0) < (g.targetAmount || 0))
      .map((g) => ({ name: g.name, target: round(g.targetAmount), saved: round(g.currentAmount) })),
  };
}

export function hasEnoughForCoach(snapshot) {
  return snapshot.income > 0 || Object.keys(snapshot.needs).length > 0
    || Object.keys(snapshot.wants).length > 0 || snapshot.debts.length > 0;
}

/**
 * Fingerprint of the snapshot with amounts bucketed, so small day-to-day changes don't
 * make cached advice look stale (and don't invite another AI call).
 */
export function snapshotKey(snapshot) {
  const bucket = (n) => Math.round(n / 25) * 25;
  const text = JSON.stringify(snapshot, (k, v) => (typeof v === 'number' && k !== 'apr' ? bucket(v) : v));
  let h = 5381;
  for (let i = 0; i < text.length; i++) h = ((h << 5) + h + text.charCodeAt(i)) | 0;
  return (h >>> 0).toString(36);
}

// ── Impact of the coach's suggestions (deterministic, never from the model) ────

/** Months and interest saved if `extra` more per month went to debt. */
export function payoffImpact(debts, budget, strategy, extra) {
  if (!extra || !debts?.length) return null;
  const base = simulatePayoff(debts, budget, strategy);
  const better = simulatePayoff(debts, budget + extra, strategy);
  if (!base || !better) return null;
  return {
    monthsSaved: Math.max(0, base.payoffMonths - better.payoffMonths),
    interestSaved: Math.max(0, Math.round(base.totalInterest - better.totalInterest)),
  };
}

export function strategyImpact(debts, budget, from, to) {
  if (!debts?.length || from === to) return null;
  const a = simulatePayoff(debts, budget, from);
  const b = simulatePayoff(debts, budget, to);
  if (!a || !b) return null;
  return {
    interestSaved: Math.round(a.totalInterest - b.totalInterest),
    monthsSaved: a.payoffMonths - b.payoffMonths,
  };
}
