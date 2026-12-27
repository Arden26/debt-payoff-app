import { addDays, toISODate, monthlyEquivalent } from './formatters.js';
import { buildIncomePlan, SPEND_GROUP, INCOME_WEEKS } from './incomePlan.js';
import { isDebtPayment, effectiveBudgetLimit, DEBT_CATEGORY, debtPaymentSummary } from './debtLink.js';
import { debtBudget, detectRecurring, normalizeMerchant, payoffImpact } from './insights.js';
import { getPriorityOrder } from './debtCalc.js';

/**
 * Suggested monthly budget limits, worked out from what you actually spend, so limits don't go
 * stale. Each suggestion comes with its reason, and the person confirms which ones to use.
 *
 *  1. Spending: each category's monthly average over the last 13 weeks (the same window as
 *     "What you can afford"), leaving out a single one-off purchase that would skew it.
 *  2. Bills (housing, utilities…) are hard to change month to month, so the limit covers them.
 *  3. Shopping and day-to-day: when they add up to more than your plan's share for them, each
 *     category is trimmed toward it, but by no more than MAX_CUT at a time so it's reachable.
 *     When they fit, the limit is what you spend.
 *  4. Debt Payment: your plan's Debt row (minimums + its share), never below what you owe or
 *     already pay. Savings: your plan's Savings row.
 *  5. Tips: where the money could come from, and what it does to your debt.
 */

export const MAX_CUT = 0.25;      // trim a category by at most 25% in one go
export const NO_PLAN_CUT = 0.10;  // without income logged: a gentle 10% trim on shopping
const STEP = 5;
const WEEKS_PER_MONTH = 52 / 12;
const DAY = 86400000;

const roundUp = (n) => Math.ceil(n / STEP - 1e-9) * STEP;
const roundNear = (n) => Math.round(n / STEP) * STEP;
const usd = (n) => new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 }).format(n);
const pct = (n) => `${Math.round(n * 100)}%`;
const daysBetween = (a, b) => Math.round((new Date(b + 'T00:00:00') - new Date(a + 'T00:00:00')) / DAY);

/** Which group a category counts toward (Bills, Shopping, Day-to-day, Debt, Savings). */
export const groupOf = (name) => (name === DEBT_CATEGORY ? 'debt' : SPEND_GROUP[name] ?? 'everyday');

const GROUP_LABEL = { bills: 'Bills', shopping: 'Shopping', everyday: 'Day-to-day', debt: 'Debt', savings: 'Savings' };

/** Up to 13 weeks of expense history, ending today. */
function spendWindow(transactions, end) {
  const expenses = (transactions || []).filter((t) => t.type === 'expense' && t.date && t.date <= end && (t.amount || 0) > 0);
  if (!expenses.length) return { weeks: 0, expenses: [] };
  const first = expenses.reduce((min, t) => (t.date < min ? t.date : min), end);
  const weeks = Math.min(INCOME_WEEKS, Math.floor(daysBetween(first, end) / 7) + 1);
  const start = addDays(end, -(weeks * 7 - 1));
  return { weeks, start, expenses: expenses.filter((t) => t.date >= start) };
}

/**
 * Monthly spending per category over the window. A single purchase over $100 that's 4× the usual
 * purchase in that category and a quarter of its total is treated as a one-off and left out of the typical month,
 * so one laptop doesn't raise the Shopping limit for good. Needs 4+ weeks to judge.
 */
export function categorySpending(transactions, today = new Date()) {
  const end = toISODate(today);
  const { weeks, start, expenses } = spendWindow(transactions, end);
  const byCat = new Map();
  for (const t of expenses) {
    const name = isDebtPayment(t) ? DEBT_CATEGORY : t.category || 'Other';
    if (!byCat.has(name)) byCat.set(name, []);
    byCat.get(name).push(t);
  }
  const out = {};
  for (const [name, txs] of byCat) {
    const total = txs.reduce((s, t) => s + t.amount, 0);
    const biggest = txs.reduce((b, t) => (t.amount > (b?.amount ?? 0) ? t : b), null);
    const sorted = txs.map((t) => t.amount).sort((a, b) => a - b);
    const median = sorted[Math.floor((sorted.length - 1) / 2)];
    const oneOff = weeks >= 4 && txs.length >= 3 && groupOf(name) !== 'debt' && groupOf(name) !== 'bills'
      && biggest.amount > 100 && biggest.amount > median * 4 && biggest.amount > total * 0.25
      ? biggest : null;
    const typicalTotal = total - (oneOff ? oneOff.amount : 0);
    out[name] = {
      monthly: (total / weeks) * WEEKS_PER_MONTH,
      typical: (typicalTotal / weeks) * WEEKS_PER_MONTH,
      count: txs.length,
      oneOff: oneOff ? { name: oneOff.name, amount: oneOff.amount, date: oneOff.date } : null,
    };
  }
  return { weeks, start, end, byCategory: out };
}

/**
 * Everything the "Suggested limits" card and the cost-cutting tips show.
 * Returns { ready, weeks, planLabel, rows, changed, freed, tips }.
 */
export function suggestLimits(state, { today = new Date() } = {}) {
  const spending = categorySpending(state?.transactions, today);
  if (!spending.weeks) return { ready: false, rows: [], changed: [], tips: [], freed: 0 };

  const plan = buildIncomePlan(state, { today });
  const planReady = plan.ready && plan.hasSpending;
  const bucket = planReady
    ? Object.fromEntries(plan.month.parts.map((p) => [p.id, p.amount]))
    : null;

  const cats = state.budgetCategories || [];
  const spendOf = (name) => spending.byCategory[name] ?? { monthly: 0, typical: 0, count: 0, oneOff: null };

  // How far to trim each flexible group toward the plan.
  const groupSpend = { shopping: 0, everyday: 0, bills: 0 };
  for (const c of cats) {
    const g = groupOf(c.name);
    if (g in groupSpend) groupSpend[g] += spendOf(c.name).typical;
  }
  const members = { shopping: [], everyday: [] };
  for (const c of cats) {
    const g = groupOf(c.name);
    if (g in members && spendOf(c.name).typical >= 1) members[g].push(c.name.toLowerCase());
  }
  const listText = (xs) => (xs.length > 1 ? `${xs.slice(0, -1).join(', ')} and ${xs[xs.length - 1]}` : xs[0] ?? '');
  const groupText = (g) => {
    const text = listText(members[g]);
    return text.charAt(0).toUpperCase() + text.slice(1);
  };
  const trim = {};
  for (const g of ['shopping', 'everyday']) {
    if (!groupSpend[g]) { trim[g] = { factor: 1 }; continue; }
    if (!bucket) {
      trim[g] = { factor: g === 'shopping' ? 1 - NO_PLAN_CUT : 1, noPlan: true };
      continue;
    }
    const target = bucket[g] ?? 0;
    if (groupSpend[g] <= target) { trim[g] = { factor: 1, target }; continue; }
    const want = target / groupSpend[g];
    trim[g] = { factor: Math.max(1 - MAX_CUT, want), target, capped: want < 1 - MAX_CUT };
  }

  const paid = debtPaymentSummary(state, { weeks: spending.weeks, today });
  const rows = [];
  for (const cat of cats) {
    const g = groupOf(cat.name);
    const s = spendOf(cat.name);
    const now = effectiveBudgetLimit(cat, state); // what the Budget page shows today
    let suggested = 0;
    let reason = '';

    if (g === 'debt') {
      const active = (state.debts || []).filter((d) => parseFloat(d.balance) > 0);
      if (!active.length && !s.monthly) continue;
      const planRow = bucket ? bucket.debt : 0;
      const target = Math.max(planRow, paid.minimums, paid.planned);
      suggested = roundUp(target);
      reason = bucket && planRow >= Math.max(paid.minimums, paid.planned)
        ? plan.plan.flexible
          ? `Your ${plan.plan.label} plan's Debt row: ${plan.plan.notes.debt}.`
          : `Your ${plan.plan.label} plan's Debt row: minimums ${usd(paid.minimums)} plus its ${plan.plan.shares.debt}% for extra payments.`
        : `Your minimums${paid.planned > paid.minimums ? ' + extra' : ''}, ${usd(Math.max(paid.minimums, paid.planned))} a month.`;
      if (paid.logged) reason += ` You’ve paid about ${usd(paid.actual)} a month lately.`;
    } else if (g === 'savings') {
      if (!bucket || !bucket.savings) continue;
      suggested = bucket.savings;
      reason = `Your ${plan.plan.label} plan sets aside ${Math.round(plan.plan.shares.savings)}% of planned income.`;
    } else {
      if (s.typical < 1) continue;
      const base = s.typical;
      const oneOffText = s.oneOff ? ` Leaves out a one-off ${usd(s.oneOff.amount)} (${s.oneOff.name}).` : '';
      if (g === 'bills') {
        suggested = roundUp(base);
        reason = `You spend about ${usd(base)} a month. It’s a bill, so the limit covers it.${oneOffText}`;
      } else {
        const t = trim[g];
        if (t.factor < 0.999) {
          suggested = Math.max(STEP, roundNear(base * t.factor));
          const cut = 1 - suggested / base;
          reason = t.noPlan
            ? `You spend about ${usd(base)} a month. This trims ${pct(cut)}; log your income for a limit based on your plan.`
            : `You spend about ${usd(base)} a month. ${members[g].length > 1 ? `${groupText(g)} come to ${usd(groupSpend[g])} together, but your` : 'Your'} plan has ${usd(t.target)} for ${GROUP_LABEL[g].toLowerCase()}, so this trims ${pct(cut)}${t.capped ? ' for now. It suggests more once you get there' : ''}.`;
        } else {
          suggested = roundUp(base);
          reason = t.target != null
            ? `You spend about ${usd(base)} a month, within your plan’s ${usd(t.target)} for ${GROUP_LABEL[g].toLowerCase()}.`
            : `You spend about ${usd(base)} a month.`;
        }
        reason += oneOffText;
      }
    }

    if (!(suggested > 0)) continue;
    const diff = suggested - now.limit;
    const changed = Math.abs(diff) >= Math.max(STEP, now.limit * 0.05);
    rows.push({
      name: cat.name,
      icon: cat.icon,
      color: cat.color,
      group: g,
      current: now.limit,
      currentAuto: now.auto,
      spent: s.monthly,
      typical: s.typical,
      suggested,
      reason,
      changed,
    });
  }

  rows.sort((a, b) => Number(b.changed) - Number(a.changed) || b.suggested - a.suggested);
  const changed = rows.filter((r) => r.changed);

  // Money freed by spending down to the suggested limits on flexible categories.
  const freed = rows
    .filter((r) => r.group === 'shopping' || r.group === 'everyday')
    .reduce((s, r) => s + Math.max(0, r.typical - r.suggested), 0);

  const tips = costTips(state, { today, spending, rows, plan: planReady ? plan : null, groupSpend, bucket, freed });

  return {
    ready: true,
    weeks: spending.weeks,
    planLabel: planReady ? plan.plan.label : null,
    rows,
    changed,
    freed,
    tips,
  };
}

/**
 * Ways to cut costs and pay debt faster, each with the numbers behind it.
 * Returns [{ id, title, body, amount? }], most useful first.
 */
export function costTips(state, { today = new Date(), spending, rows, plan, groupSpend, bucket, freed }) {
  const tips = [];
  const weeks = spending.weeks;
  const perMonth = (total) => (total / weeks) * WEEKS_PER_MONTH;

  // 1. Freed money → debt.
  const debts = (state.debts || []).filter((d) => parseFloat(d.balance) > 0 && parseFloat(d.minPayment) > 0);
  if (freed >= STEP && debts.length) {
    const strategy = state.settings?.debtStrategy || 'avalanche';
    const budget = debtBudget(state.settings, state.debts);
    const impact = payoffImpact(debts, budget, strategy, freed);
    const first = getPriorityOrder(debts.map((d) => ({ ...d, balance: parseFloat(d.balance), apr: parseFloat(d.apr) || 0 })), strategy)[0];
    const target = first ? ` toward ${first.name}${parseFloat(first.apr) ? ` (${parseFloat(first.apr)}% APR)` : ''}` : '';
    const gain = impact && (impact.monthsSaved > 0 || impact.interestSaved > 0)
      ? ` You’d be debt-free ${impact.monthsSaved} month${impact.monthsSaved === 1 ? '' : 's'} sooner and pay ${usd(impact.interestSaved)} less interest.`
      : '';
    tips.push({
      id: 'freed-to-debt',
      title: `Put the ${usd(freed)} a month these limits free up${target}`,
      body: `Add it to your extra payment on Debt payoff.${gain}`,
      amount: freed,
    });
  } else if (freed >= STEP) {
    tips.push({
      id: 'freed-to-savings',
      title: `These limits free up ${usd(freed)} a month`,
      body: 'With no debts to pay, move it to a savings goal.',
      amount: freed,
    });
  }

  // 2. Subscriptions: tracked and spotted.
  const subs = [
    ...(state.recurringItems || [])
      .filter((r) => r.isActive !== false && r.type === 'subscription')
      .map((r) => ({ name: r.name, monthly: monthlyEquivalent(r.amount, r.frequency) })),
    ...detectRecurring(state.transactions, state.recurringItems, today)
      .filter((r) => r.category === 'Subscriptions')
      .map((r) => ({ name: r.name, monthly: r.monthly })),
  ].sort((a, b) => b.monthly - a.monthly);
  const subsTotal = subs.reduce((s, r) => s + r.monthly, 0);
  if (subs.length >= 2 && subsTotal >= 20) {
    const top = subs.slice(0, 3).map((r) => `${r.name} ${usd(r.monthly)}`).join(', ');
    tips.push({
      id: 'subscriptions',
      title: `${subs.length} subscriptions cost ${usd(subsTotal)} a month`,
      body: `The biggest: ${top}. Cancelling one you rarely use saves that every month, with no effort after.`,
      amount: subsTotal,
    });
  }

  // 3. A merchant you go back to a lot (takeout, coffee, shopping).
  const merchants = new Map();
  for (const t of state.transactions || []) {
    if (t.type !== 'expense' || !t.date || t.date < spending.start || t.date > spending.end) continue;
    const g = groupOf(isDebtPayment(t) ? DEBT_CATEGORY : t.category);
    if (g !== 'shopping' && g !== 'everyday') continue;
    const key = normalizeMerchant(t.name);
    if (!key) continue;
    const m = merchants.get(key) || { name: t.name, category: t.category, total: 0, count: 0 };
    m.total += t.amount || 0;
    m.count += 1;
    merchants.set(key, m);
  }
  const frequent = [...merchants.values()]
    .filter((m) => m.count >= Math.max(4, Math.round(weeks / 2)) && perMonth(m.total) >= 40)
    .sort((a, b) => b.total - a.total)[0];
  if (frequent) {
    const monthly = perMonth(frequent.total);
    tips.push({
      id: 'frequent-merchant',
      title: `${frequent.name}: ${frequent.count} times, about ${usd(monthly)} a month`,
      body: `Going half as often saves about ${usd(monthly / 2)} a month.`,
      amount: monthly / 2,
    });
  }

  // 4. A category that's climbing: the last 4 weeks vs the rest of the window.
  if (weeks >= 8) {
    const recentStart = addDays(spending.end, -27);
    let best = null;
    for (const r of rows) {
      if (r.group !== 'shopping' && r.group !== 'everyday') continue;
      let recent = 0;
      let earlier = 0;
      for (const t of state.transactions || []) {
        if (t.type !== 'expense' || isDebtPayment(t) || (t.category || 'Other') !== r.name || !t.date) continue;
        const oneOff = spending.byCategory[r.name]?.oneOff;
        if (oneOff && t.date === oneOff.date && t.amount === oneOff.amount && t.name === oneOff.name) continue;
        if (t.date >= recentStart && t.date <= spending.end) recent += t.amount || 0;
        else if (t.date >= spending.start && t.date < recentStart) earlier += t.amount || 0;
      }
      const recentMonthly = (recent / 4) * WEEKS_PER_MONTH;
      const earlierMonthly = (earlier / (weeks - 4)) * WEEKS_PER_MONTH;
      const rise = recentMonthly - earlierMonthly;
      if (earlierMonthly > 0 && rise >= 50 && recentMonthly > earlierMonthly * 1.3 && (!best || rise > best.rise)) {
        best = { name: r.name, rise, recentMonthly, earlierMonthly };
      }
    }
    if (best) {
      tips.push({
        id: 'rising',
        title: `${best.name} is up ${usd(best.rise)} a month`,
        body: `About ${usd(best.recentMonthly)} a month over the last 4 weeks, up from ${usd(best.earlierMonthly)} before. Worth a look before it becomes the new normal.`,
        amount: best.rise,
      });
    }
  }

  // 5. Bills above the plan's share: they need a different kind of fix.
  if (plan && bucket && groupSpend.bills > bucket.bills + STEP) {
    const biggest = rows.filter((r) => r.group === 'bills').sort((a, b) => b.typical - a.typical).slice(0, 2).map((r) => r.name.toLowerCase()).join(' and ');
    tips.push({
      id: 'bills',
      title: `Bills are ${usd(groupSpend.bills - bucket.bills)} over your plan`,
      body: `Bills come to about ${usd(groupSpend.bills)} a month against ${usd(bucket.bills)} in your ${plan.plan.label} plan. Limits won’t shrink them, but calling to lower a rate or switching providers${biggest ? ` (your biggest: ${biggest})` : ''} does.`,
      amount: groupSpend.bills - bucket.bills,
    });
  }

  return tips;
}
