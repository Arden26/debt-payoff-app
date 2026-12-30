import { useMemo } from 'react';
import { useFinance, useSelectors } from '../context/FinanceContext.jsx';
import { monthISO, toISODate, addDays } from '../utils/formatters.js';
import { getCategoryConfig } from '../utils/categoryConfig.js';
import { getUpcomingReminders } from '../utils/reminders.js';
import { effectiveBudgetLimit, debtPaidStats } from '../utils/debtLink.js';
import { isSpending, spendCategory, spendingTotals, spendingNote, asksIfPast, SAVINGS_CATEGORY } from '../utils/spending.js';
import { findDuplicates } from '../utils/cleanup.js';
import { debtBudget } from '../utils/insights.js';
import { simulatePayoff, getPriorityOrder, aprOn, STRATEGIES } from '../utils/debtCalc.js';
import { debtProgress } from '../utils/debtProgress.js';
import { findSameMoney, incomeModeCheck } from '../utils/incomeSource.js';
import { findCategoryFixes } from '../utils/categorySuggest.js';
import { buildFreedom } from '../utils/freedom.js';
import { findMissedBills } from '../utils/missedBills.js';
import { recurringChecks } from '../utils/recurringLink.js';
import { upcomingPaydays, expectedToCheck } from '../utils/comingIn.js';
import { balanceCheckDue, recapDue, monthLabel } from '../utils/monthEnd.js';

/**
 * One set of numbers for the Aura pages. Everything here comes from the same helpers the
 * rest of the app uses (countedIncome, debtLink, incomePlan, debtCalc), so the Aura pages can never
 * disagree with the real pages.
 */

import { buildIncomePlan, SPEND_GROUP } from '../utils/incomePlan.js';

const num = (v) => parseFloat(v) || 0;

/** The five groups a paycheck is split into. */
export const GROUPS = [
  { id: 'bills', label: 'Bills' },
  { id: 'everyday', label: 'Day-to-day' },
  { id: 'shopping', label: 'Shopping' },
  { id: 'savings', label: 'Savings' },
  { id: 'debt', label: 'Debt' },
];
export const groupOf = (category, type) => (type === 'income' ? 'savings' : category === 'Debt Payment' ? 'debt' : SPEND_GROUP[category] ?? 'everyday');

/** $1,234 / −$1,234 with a real minus sign; cents only when asked. */
export function money(n, { cents = false, sign = false } = {}) {
  const v = Number(n) || 0;
  const abs = Math.abs(v).toLocaleString('en-US', {
    minimumFractionDigits: cents ? 2 : 0, maximumFractionDigits: cents ? 2 : 0,
  });
  const neg = v < 0 && Math.abs(v) >= (cents ? 0.005 : 0.5);
  return `${neg ? '−' : sign && v > 0 ? '+' : ''}$${abs}`;
}

/** 12,400 → "12.4k" for tight spots. */
export function compact(n, from = 10000) {
  const v = Math.abs(Number(n) || 0);
  const s = v >= from ? `${(v / 1000).toFixed(v >= 100000 ? 0 : 1).replace(/\.0$/, '')}k` : Math.round(v).toLocaleString('en-US');
  return `${n < 0 ? '−' : ''}$${s}`;
}

export function dueText(days) {
  if (days < 0) return `${-days} day${days === -1 ? '' : 's'} late`;
  if (days === 0) return 'Today';
  if (days === 1) return 'Tomorrow';
  return `In ${days} days`;
}

function monthsText(n) {
  if (!n || n <= 0) return 'now';
  const y = Math.floor(n / 12);
  const m = n % 12;
  if (y === 0) return `${m} month${m === 1 ? '' : 's'}`;
  if (m === 0) return `${y} year${y === 1 ? '' : 's'}`;
  return `${y} yr ${m} mo`;
}

/** A month's budget: every category with what was spent, its limit, and how the limits add up. */
export function budgetOf(state, ym, now = new Date()) {
  const outgoing = state.transactions.filter((t) => t.type === 'expense' && !t.pastRecord && t.date?.startsWith(ym));
  // Savings moves show under Savings, but aren't part of what was spent.
  const expenses = outgoing.filter(isSpending);
  const isThisMonth = ym === monthISO(now);
  const [y, m] = ym.split('-').map(Number);
  const daysInMonth = new Date(y, m, 0).getDate();
  const spentBy = {};
  // A payment linked to a debt (a Klarna instalment filed under Shopping, say) is a debt payment,
  // the same rule as What you can afford and Suggested limits.
  for (const t of outgoing) {
    const c = spendCategory(t);
    spentBy[c] = (spentBy[c] || 0) + (t.amount || 0);
  }
  const known = new Set(state.budgetCategories.map((c) => c.name));
  const cats = [
    ...state.budgetCategories.map((c) => {
      const { limit, auto } = effectiveBudgetLimit(c, state);
      return { name: c.name, icon: c.icon, color: c.color, limit, auto, own: c.limit || 0, editable: true };
    }),
    ...Object.keys(spentBy).filter((n) => !known.has(n)).map((n) => ({ ...getCategoryConfig(n), limit: 0, auto: false, own: 0, editable: false })),
  ].map((c) => {
    const spent = spentBy[c.name] || 0;
    const pct = c.limit > 0 ? (spent / c.limit) * 100 : null;
    return {
      ...c,
      group: groupOf(c.name),
      spent,
      pct,
      left: c.limit > 0 ? c.limit - spent : null,
      // Paying more than your debts' minimums + extra is good, not overspending.
      // Nor is putting away more than planned.
      over: c.limit > 0 && spent > c.limit + 0.005 && !c.auto && c.name !== SAVINGS_CATEGORY,
    };
  });
  const active = cats.filter((c) => c.spent > 0 || c.limit > 0)
    .sort((a, b) => Number(b.over) - Number(a.over) || (b.pct ?? -1) - (a.pct ?? -1) || b.spent - a.spent);
  const quiet = cats.filter((c) => c.spent === 0 && c.limit === 0);
  const limited = active.filter((c) => c.limit > 0 && c.name !== SAVINGS_CATEGORY);
  const totalLimit = limited.reduce((s, c) => s + c.limit, 0);
  const spentLimited = limited.reduce((s, c) => s + c.spent, 0);
  return {
    cats, active, quiet, totalLimit, spentLimited,
    spent: expenses.reduce((s, t) => s + (t.amount || 0), 0),
    noLimitSpent: active.filter((c) => c.limit === 0 && c.name !== SAVINGS_CATEGORY).reduce((s, c) => s + c.spent, 0),
    overCats: active.filter((c) => c.over),
    // Where an even month would be today (past months are complete).
    expectedPct: isThisMonth ? (now.getDate() / daysInMonth) * 100 : null,
    hasLimits: limited.length > 0,
    isThisMonth, daysInMonth,
  };
}

export function useAuraModel() {
  const { state } = useFinance();
  const { getMonthIncome, getMonthExpenses, getMonthTransactions } = useSelectors();

  return useMemo(() => {
    const now = new Date();
    const ym = monthISO(now);
    const todayIso = toISODate(now);
    const monthIn = getMonthIncome(ym);
    const monthOut = getMonthExpenses(ym);
    const totals = spendingTotals(getMonthTransactions(ym));
    // What's left is after spending and after what went to savings.
    const left = monthIn - monthOut - totals.saved;
    const daysInMonth = new Date(now.getFullYear(), now.getMonth() + 1, 0).getDate();
    const daysLeft = daysInMonth - now.getDate() + 1;
    const monthName = now.toLocaleDateString('en-US', { month: 'long' });
    const hour = now.getHours();
    const greeting = hour < 5 ? 'Still up' : hour < 12 ? 'Good morning' : hour < 18 ? 'Good afternoon' : 'Good evening';

    const monthTx = getMonthTransactions(ym);

    // ── Spending per day this month (for the month ribbon) ────────────────────
    const byDay = Array.from({ length: daysInMonth }, (_, i) => ({ day: i + 1, out: 0, in: 0, due: [], tx: [] }));
    for (const t of monthTx) {
      const d = Number(t.date?.slice(8, 10));
      if (!d || !byDay[d - 1]) continue;
      if (isSpending(t)) byDay[d - 1].out += t.amount || 0;
      else if (t.type === 'income') byDay[d - 1].in += t.amount || 0;
      // Kept for the ribbon's day pop-up (what went out / came in that day).
      if (isSpending(t) || t.type === 'income') byDay[d - 1].tx.push({ id: t.id, name: t.name, amount: t.amount || 0, type: t.type, category: t.category });
    }

    // ── Coming up ─────────────────────────────────────────────────────────────
    const upcoming = getUpcomingReminders(state, { withinDays: 14 }).map((r) => ({
      ...r,
      when: dueText(r.days),
      weekday: new Date(r.dueDate + 'T00:00:00').toLocaleDateString('en-US', { weekday: 'short' }),
      dateNum: Number(r.dueDate.slice(8, 10)),
      monthShort: new Date(r.dueDate + 'T00:00:00').toLocaleDateString('en-US', { month: 'short' }),
    }));
    for (const r of upcoming) {
      if (r.dueDate.startsWith(ym) && byDay[r.dateNum - 1]) byDay[r.dateNum - 1].due.push(r);
    }
    const dueSoonTotal = upcoming.filter((r) => r.kind !== 'promo' && r.kind !== 'savings').reduce((s, r) => s + (r.amount || 0), 0);

    const budget = budgetOf(state, ym, now);
    const { cats, active, overCats } = budget;

    // ── The five envelopes: what went into each against what the income plan gives it ──
    const income = buildIncomePlan(state, { today: now });
    const groups = GROUPS.map((g) => {
      const mine = cats.filter((c) => c.group === g.id);
      const spent = mine.reduce((sum, c) => sum + c.spent, 0);
      const part = income.ready ? income.month.parts.find((x) => x.id === g.id) : null;
      const planned = part ? part.amount : mine.reduce((sum, c) => sum + c.limit, 0);
      return {
        ...g, spent, planned,
        pct: planned > 0 ? (spent / planned) * 100 : null,
        over: planned > 0 && spent > planned + 0.005 && g.id !== 'debt' && g.id !== 'savings',
        left: planned - spent,
        top: mine.filter((c) => c.spent > 0).sort((a, b) => b.spent - a.spent).slice(0, 3),
      };
    });

    // ── Debt ──────────────────────────────────────────────────────────────────
    const activeDebts = state.debts.filter((d) => num(d.balance) > 0);
    const totalDebt = activeDebts.reduce((s, d) => s + num(d.balance), 0);
    const strategy = state.settings.debtStrategy || STRATEGIES.AVALANCHE;
    const debtPay = debtBudget(state.settings, state.debts);
    const sim = activeDebts.length ? simulatePayoff(activeDebts, debtPay, strategy) : null;
    const order = activeDebts.length ? getPriorityOrder(activeDebts.map((d) => ({
      ...d, balance: num(d.balance), apr: num(aprOn(d, now)), minPayment: num(d.minPayment),
    })), strategy) : [];
    const rank = new Map(order.map((d, i) => [d.id, i]));
    const progress = debtProgress(state, now);
    const startTotal = Math.max(progress?.startTotal || 0, totalDebt);
    const debts = activeDebts.map((d) => {
      const stats = debtPaidStats(d, state.transactions, now);
      const paidOff = sim?.debtPayoffOrder.find((p) => p.id === d.id);
      const balance = num(d.balance);
      const started = balance + stats.total;
      return {
        id: d.id, name: d.name, balance, apr: num(aprOn(d, now)), min: num(d.minPayment),
        dueDay: d.dueDay, paidMonth: stats.month, paidTotal: stats.total, minMet: stats.minMet,
        paidPct: started > 0 ? (stats.total / started) * 100 : 0,
        share: totalDebt > 0 ? (balance / totalDebt) * 100 : 0,
        freeDate: paidOff?.date ?? null, freeMonths: paidOff?.month ?? null,
        rank: rank.get(d.id) ?? 99,
        monthlyInterest: balance * (num(aprOn(d, now)) / 100 / 12),
      };
    }).sort((a, b) => a.rank - b.rank);
    const curve = sim && !sim.neverEnds
      ? [totalDebt, ...sim.months.map((m) => m.totalBalance)]
      : [];
    const debt = {
      has: activeDebts.length > 0,
      total: totalDebt,
      debts,
      budget: debtPay,
      extra: num(state.settings.extraDebtPayment),
      strategy,
      freeDate: sim && !sim.neverEnds ? sim.payoffDate : null,
      freeIn: sim && !sim.neverEnds ? monthsText(sim.payoffMonths) : null,
      months: sim?.payoffMonths ?? null,
      neverEnds: Boolean(sim?.neverEnds),
      interest: sim?.totalInterest ?? 0,
      monthlyInterest: debts.reduce((s, d) => s + d.monthlyInterest, 0),
      curve,
      paidPct: startTotal > 0 ? Math.max(0, ((startTotal - totalDebt) / startTotal) * 100) : 0,
      startTotal,
      progress,
      paidThisMonth: debts.reduce((s, d) => s + d.paidMonth, 0),
      focus: debts[0] ?? null,
    };

    // ── Recent activity ───────────────────────────────────────────────────────
    const recent = [...state.transactions]
      .sort((a, b) => (b.date || '').localeCompare(a.date || ''))
      .slice(0, 6)
      .map((t) => {
        const cfg = getCategoryConfig(t.category, t.type);
        const yesterday = addDays(todayIso, -1);
        return {
          id: t.id, name: t.name, amount: t.amount || 0, type: t.type, category: t.category, group: groupOf(t.category, t.type),
          icon: cfg.icon, color: cfg.color,
          when: t.date === todayIso ? 'Today' : t.date === yesterday ? 'Yesterday'
            : new Date(t.date + 'T00:00:00').toLocaleDateString('en-US', { month: 'short', day: 'numeric' }),
        };
      });

    // ── The one sentence that says how the month is going ─────────────────────
    const perDay = left > 0 ? left / daysLeft : 0;
    const biggest = active.filter((c) => c.spent > 0).sort((a, b) => b.spent - a.spent)[0];
    let status = 'ok';
    let headline;
    let detail;
    if (monthIn === 0 && monthOut === 0) {
      status = 'empty';
      headline = `Nothing logged in ${monthName} yet`;
      detail = 'Add what came in or went out and this fills in.';
    } else if (left < -0.5) {
      status = 'over';
      headline = `${money(-left)} more went out than came in`;
      detail = biggest ? `${biggest.name} is the biggest part, ${money(biggest.spent)}.` : '';
    } else {
      status = monthIn > 0 && (monthOut + totals.saved) / monthIn > 0.85 ? 'tight' : 'ok';
      headline = `${money(left)} left for ${daysLeft} day${daysLeft === 1 ? '' : 's'}`;
      detail = ''; // Safe to spend, right below, says what a day comes to
    }

    const sameMoney = findSameMoney(state.transactions, state.settings);
    const twice = findDuplicates(state.transactions, state.settings.keptDuplicates).length + state.transactions.filter(asksIfPast).length;
    const fixes = findCategoryFixes(state.transactions, { debts: state.debts, since: addDays(todayIso, -30) });
    const modeCheck = incomeModeCheck(state.transactions, state.settings, now);
    // Safe to spend, the forecast and the weekly check-in (utils/freedom.js), from the same plan.
    const freedom = buildFreedom(state, { today: todayIso, income });
    const warn = freedom.forecast.ready ? freedom.forecast.warning : null;
    const shortDay = (d) => new Date(`${d}T00:00:00`).toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' });
    const hasAnything = state.transactions.length > 0 || state.debts.length > 0;
    // Bills behind on payments (utils/missedBills.js): one "Catch up" each instead of "Overdue".
    const missed = findMissedBills(state, { today: todayIso });
    const missedIds = new Set(missed.map((m) => `recurring-${m.id}`));
    const needs = [
      ...(warn ? [{
        key: 'forecast', title: warn.bill ? `${warn.bill.name} could overdraw you` : 'Heading below $0',
        detail: `${shortDay(warn.date)}: ${money(warn.short)} short. Keep it back or move the bill after payday.`,
        tag: 'Heads up', tone: 'bad', go: 'plan',
      }] : []),
      ...(freedom.safe.short ? [{
        key: 'short', title: `${money(freedom.safe.short.gap)} short before payday`,
        detail: freedom.safe.short.fixable
          ? `Keeps ${money(freedom.safe.floor.perDay)} a day for essentials. ${freedom.safe.short.options.filter((o) => o.suggested).length} change${freedom.safe.short.options.filter((o) => o.suggested).length === 1 ? '' : 's'} would cover it.`
          : `Even with every change, ${money(freedom.safe.short.after)} short. See which bills to pay first.`,
        tag: 'Plan it', tone: freedom.safe.short.fixable ? 'warn' : 'bad', go: 'plan',
      }] : []),
      // Once a month (utils/monthEnd.js): last month's recap in the first 10 days, and balances
      // that don't match the bank (or have no bank and haven't been confirmed this month).
      ...(() => {
        const month = recapDue(state, { today: todayIso });
        return month ? [{
          key: 'recap', icon: '🗓️', title: `Your ${monthLabel(month, todayIso)} recap`,
          detail: 'What you paid off, interest, where spending went over, and next month’s plan.',
          tag: 'See it', tone: 'warn', go: 'recap',
        }] : [];
      })(),
      ...(() => {
        const check = balanceCheckDue(state, { today: todayIso });
        return check ? [{
          key: 'balances', icon: '🏦', title: check.asks === 1 ? 'A balance to check' : `${check.asks} balances to check`,
          detail: 'Compare with your bank so your payoff date stays honest.',
          tag: 'Check', tone: 'warn', go: 'recap',
        }] : [];
      })(),
      ...(freedom.checkIn.due && hasAnything ? [{
        key: 'checkin', title: 'Weekly check-in',
        detail: freedom.checkIn.last ? 'Five minutes: categories, payments, how the week went.' : 'Five minutes a week: check categories, confirm payments, see progress.',
        tag: '5 min', tone: 'warn', go: 'checkin',
      }] : []),
      ...(modeCheck ? [{
        key: 'income-mode', title: 'Most of your income isn’t counted',
        detail: `Main income is set to ${modeCheck.mode === 'cash' ? 'Cash' : 'Bank'}, so ${money(modeCheck.leftOut)} that came in ${modeCheck.mode === 'cash' ? 'to your bank' : 'as cash'} lately is left out. Switch to Both?`,
        tag: 'Check', tone: 'warn', go: 'settings',
      }] : []),
      // Paydays set to "Remind me" that came, and expected money that's due or looks like it
      // arrived (utils/comingIn.js).
      ...upcomingPaydays(state, { today: todayIso, within: 0 }).filter((p) => p.waiting).map((p) => ({
        key: `payday-${p.id}`, icon: '💵', title: p.days === 0 ? `Payday: ${p.name}` : `${p.name} came?`,
        detail: p.days === 0 ? 'Got it? Log what you got.' : `Payday was ${shortDay(p.date)}. Log what you got.`,
        tag: 'Log it', tone: 'warn', go: 'income',
      })),
      ...expectedToCheck(state, { today: todayIso }).slice(0, 2).map(({ e, match }) => ({
        key: `expected-${e.id}`, icon: '💸', title: match ? `${e.name} came in?` : `Did ${e.name} come in?`,
        detail: match ? `${money(match.amount)} on ${shortDay(match.date)} looks like it.` : `Expected ${shortDay(e.date)}.`,
        tag: 'Check', tone: 'warn', go: 'income',
      })),
      ...((state.bankInbox?.length || 0) > 0 ? [{
        key: 'bank', title: 'Bank deposits to check', detail: `${state.bankInbox.length} waiting: income or not?`, tag: 'Review', tone: 'warn', go: 'transactions',
      }] : []),
      ...(sameMoney.length > 0 ? [{
        key: 'same', title: 'Cash you deposited?', detail: `${sameMoney.length} bank deposit${sameMoney.length === 1 ? '' : 's'} might be cash you already logged`, tag: 'Review', tone: 'warn', go: 'transactions',
      }] : []),
      ...(twice > 0 ? [{
        key: 'twice', title: 'Spending to check', detail: `${twice} ${twice === 1 ? 'entry' : 'entries'} may be counted twice or be from earlier`, tag: 'Review', tone: 'warn', go: 'transactions',
      }] : []),
      ...(fixes.length > 0 ? [{
        key: 'fixes', title: 'Categories to check', detail: `${fixes.length} recent merchant${fixes.length === 1 ? ' looks' : 's look'} like the wrong category`, tag: 'Review', tone: 'warn', go: 'transactions',
      }] : []),
      // Bank payments for a bill at a different amount (utils/recurringLink.js).
      ...(() => {
        const checks = recurringChecks(state);
        return checks.length ? [{
          key: 'recurring-checks', icon: '📄',
          title: checks.length === 1 ? `${checks[0].item.name} was ${money(checks[0].txn.amount)}` : `${checks.length} bill payments to check`,
          detail: checks.length === 1 ? `The bill says ${money(checks[0].item.amount)}. Right, or update it?` : 'Their amounts don’t match the bills on Recurring',
          tag: 'Check', tone: 'warn', go: 'subscriptions',
        }] : [];
      })(),
      ...missed.map((m) => ({
        key: `missed-${m.id}`, icon: '📄', title: `${m.name}: ${m.count} payment${m.count === 1 ? '' : 's'} missed`,
        detail: m.paysDebt ? `${money(m.owed)} behind. Paid them?` : `${money(m.owed)} owed. Add it as a debt to pay back?`,
        tag: 'Catch up', tone: 'bad', go: 'subscriptions',
      })),
      ...upcoming.filter((r) => r.days <= 3 && !missedIds.has(r.id)).map((r) => ({
        key: r.id, icon: r.kind === 'debt' ? '💳' : r.kind === 'savings' ? '🎯' : '📄',
        title: r.name, detail: r.amount != null ? money(r.amount) : '', tag: r.when, tone: r.days < 0 ? 'bad' : 'warn', go: r.kind === 'debt' || r.kind === 'promo' ? 'debt' : r.kind === 'savings' ? 'savings' : 'subscriptions',
      })),
      // Planned expenses (utils/freedom.js): late or close ones, then what spare money covers now.
      ...freedom.planned.items.filter((p) => p.gap > 0.005 && (p.status === 'late' || (p.dated && p.daysLeft <= 7))).slice(0, 2).map((p) => ({
        key: `planned-${p.id}`, icon: '🗓️', title: p.name,
        detail: p.status === 'late' ? `Was planned for ${shortDay(p.readyBy)}. ${money(p.gap)} not covered yet.` : `${money(p.gap)} still to cover${p.saved > 0 ? `, ${money(p.saved)} set aside` : ''}.`,
        tag: p.status === 'late' ? 'Planned' : dueText(p.daysLeft), tone: p.status === 'late' ? 'bad' : 'warn', go: 'planned',
      })),
      // Only nudges for things that matter soon; "Nice to have" waits on the Planned page.
      ...(freedom.planned.suggest.length && !freedom.safe.short ? (() => {
        const fits = freedom.planned.items.filter((p) => freedom.planned.suggest.includes(p.id));
        const first = fits.find((p) => p.rank <= 1 || p.dated);
        if (!first) return [];
        const more = fits.length - 1;
        return [{
          key: 'planned-now', icon: '✨', title: `You could do ${first.name} now`,
          detail: `${money(first.gap)} fits in your spare money, with bills and essentials still covered${more ? `. ${more} more on your list fit${more === 1 ? 's' : ''} too` : ''}.`,
          tag: 'Spare money', tone: 'good', go: 'planned',
        }];
      })() : []),
      ...overCats.map((c) => ({
        key: `over-${c.name}`, icon: c.icon, title: c.name,
        detail: `${money(c.spent - c.limit)} over ${money(c.limit)}`, tag: `${Math.round(c.pct)}%`, tone: 'bad', go: 'budget',
      })),
    ];
    // Today shows the first few, so money that's short or late leads and upkeep comes last.
    const upkeep = new Set(['recap', 'balances', 'checkin', 'fixes', 'same']);
    const urgency = (n) => (upkeep.has(n.key) ? 2 : n.tone === 'bad' ? 0 : 1);
    needs.sort((a, b) => urgency(a) - urgency(b));

    // ── Six months of in and out ──────────────────────────────────────────────
    const sixMonths = Array.from({ length: 6 }, (_, i) => {
      const d = new Date(now.getFullYear(), now.getMonth() - (5 - i), 1);
      const key = monthISO(d);
      return { key, label: d.toLocaleDateString('en-US', { month: 'short' }), in: getMonthIncome(key), out: getMonthExpenses(key), now: i === 5 };
    });
    const goals = (state.savingsGoals || []).map((g) => ({
      id: g.id, name: g.name, saved: g.currentAmount || 0, target: g.targetAmount || 0,
      pct: g.targetAmount > 0 ? Math.min(100, ((g.currentAmount || 0) / g.targetAmount) * 100) : 0,
    }));

    return {
      sixMonths, goals,
      safe: freedom.safe,
      payments: freedom.payments,
      checkIn: freedom.checkIn,
      now, todayIso, monthName, daysLeft, daysInMonth, dayOfMonth: now.getDate(),
      dateLong: now.toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric' }),
      greeting,
      monthIn, monthOut, monthSaved: totals.saved, spendNote: spendingNote(totals), left, perDay, status, headline, detail,
      spentShare: monthIn > 0 ? monthOut / monthIn : monthOut > 0 ? Infinity : 0,
      byDay,
      upcoming: upcoming.slice(0, 6), dueSoonTotal,
      needs,
      budget,
      groups, planReady: income.ready, planLabel: income.ready ? income.plan.label : null,
      debt,
      recent,
      hasData: state.transactions.length > 0 || state.debts.length > 0,
    };
  }, [state, getMonthIncome, getMonthExpenses, getMonthTransactions]);
}
