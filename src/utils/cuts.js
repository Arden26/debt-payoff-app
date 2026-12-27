/**
 * What could be cut, from the person's own bills and spending. Two rules (Dec 2026, after the old AI
 * coach got both wrong): never something that's owed, and never a saving nobody can back up.
 */
import { buildIncomePlan } from './incomePlan.js';
import { detectRecurring, debtBudget, payoffImpact } from './insights.js';
import { monthlyEquivalent } from './formatters.js';
import { isOwed } from './owed.js';

const num = (v) => { const n = parseFloat(v); return Number.isFinite(n) ? n : 0; };
const cents = (n) => Math.round(n * 100) / 100;
const safely = (fn, fallback = null) => { try { return fn(); } catch { return fallback; } };

const CAN_CANCEL = new Set(['Subscriptions', 'Entertainment']);
const CAN_ASK = /\b(internet|wifi|wi-fi|broadband|fiber|phone|mobile|wireless|cell|cable|insurance|comcast|xfinity|verizon|t-mobile|at&t|sonic|spectrum|geico|progressive)\b/i;

/** What could be cut: { subs: [{ id, name, monthly, tracked }], total, asks: [{ id, name, monthly }] }, dearest first. */
export function whatToCut(state, { today = new Date() } = {}) {
  const day = typeof today === 'string' ? new Date(`${today}T12:00:00`) : today;
  const debts = state?.debts || [];
  const mine = (state?.recurringItems || [])
    .filter((r) => r.isActive !== false && r.type !== 'income' && num(r.amount) > 0 && !isOwed(r, debts))
    .map((r) => ({ id: r.id, name: r.name, category: r.category, type: r.type, tracked: true, monthly: cents(monthlyEquivalent(num(r.amount), r.frequency)) }));
  const found = safely(() => detectRecurring(state.transactions, state.recurringItems, day), [])
    .filter((r) => !isOwed(r, debts))
    .map((r) => ({ id: r.key, name: r.name, category: r.category, tracked: false, monthly: r.monthly }));
  const asks = mine.filter((r) => CAN_ASK.test(r.name) && r.monthly >= 40);
  const asked = new Set(asks.map((r) => r.id));
  const dearest = (a, b) => b.monthly - a.monthly;
  const subs = [...mine, ...found].filter((r) => !asked.has(r.id) && r.monthly >= 1
    && (r.type === 'subscription' || CAN_CANCEL.has(r.category))).sort(dearest);
  const short = ({ id, name, monthly, tracked }) => ({ id, name, monthly, tracked });
  return { subs: subs.map(short), total: cents(subs.reduce((s, r) => s + r.monthly, 0)), asks: asks.sort(dearest).map(short) };
}

/**
 * How much more goes out than comes in each month (0 when it doesn't), and what putting everything
 * cut toward debt would do. Money that isn't there can't go to debt, so with a gap there's no such sum.
 */
export function cutWorth(state, total, { today = new Date() } = {}) {
  const day = typeof today === 'string' ? new Date(`${today}T12:00:00`) : today;
  const plan = safely(() => buildIncomePlan(state, { today: day }));
  const gap = plan?.ready ? Math.max(0, Math.round(-plan.overview.left)) : 0;
  const debts = (state?.debts || []).filter((d) => num(d.balance) > 0);
  const impact = !gap && debts.length && total >= 1
    ? safely(() => payoffImpact(debts, debtBudget(state.settings, state.debts), state.settings?.debtStrategy || 'avalanche', total)) : null;
  return { gap, impact };
}

/** The same list, short, for the chat AI's facts. */
export function cutsForAi(state, { today = new Date() } = {}) {
  const { subs, asks } = safely(() => whatToCut(state, { today }), { subs: [], asks: [] });
  return {
    canCancel: subs.slice(0, 8).map((s) => `${s.name}: ${s.monthly} a month`),
    askForLowerPrice: asks.slice(0, 3).map((a) => `${a.name}: ${a.monthly} a month`),
  };
}
