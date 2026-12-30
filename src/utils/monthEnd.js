/**
 * Once a month: check the app's balances against the bank's, and look back at how the month went.
 * Pure functions, no network, no React.
 *
 * Balance check (balanceCheck): each debt is compared with what its bank says, so the payoff
 * date is built on real numbers.
 *  - Linked to a bank account: the bank's balance already wins on every sync. We still say how the
 *    month moved it (payments, new charges, interest) and flag a bank that stopped updating.
 *  - Not linked, but a connected card or loan account looks like the same one: offer the bank's
 *    number (and link it so it stays right).
 *  - No bank at all: the only time we ask. "Still $X?" once a month.
 *  - Pay-in-4 Klarna plans follow their own charges, so they're never asked about.
 * Money on hand gets the same treatment: a typed amount is compared with the bank's checking.
 *
 * Month recap (monthRecap): what got paid off, what went to debt, interest, where spending went
 * over, and how next month's plan moved (debt-free date, what to focus on, freed-up minimums).
 */
import { simulatePayoff, getPriorityOrder, aprOn } from './debtCalc.js';
import { debtBudget, normalizeMerchant } from './insights.js';
import { isDebtPayment } from './debtLink.js';
import { spendingTotals } from './spending.js';
import { addMonths } from './debtProgress.js';
import { moneyOnHand } from './freedom.js';
import { countedIncome } from './incomeSource.js';

const DAY = 86400000;
const round2 = (n) => Math.round((Number(n) || 0) * 100) / 100;
const num = (v) => parseFloat(v) || 0;
const pad = (n) => String(n).padStart(2, '0');
const isoOf = (d) => (typeof d === 'string' ? d.slice(0, 10) : `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`);
const monthOfIso = (iso) => iso.slice(0, 7);
const lastDayOf = (ym) => {
  const [y, m] = ym.split('-').map(Number);
  return `${ym}-${pad(new Date(y, m, 0).getDate())}`;
};
const daysIn = (ym) => Number(lastDayOf(ym).slice(8, 10));

/** How far apart two numbers can be and still count as the same (a few dollars, or 1%). */
export const tolerance = (amount) => Math.max(5, Math.abs(num(amount)) * 0.01);

/** A bank that hasn't synced for this many days isn't trusted as "right now". */
export const STALE_DAYS = 3;

// ── Interest ────────────────────────────────────────────────────────────────────

const INTEREST_RE = /\b(interest|finance charge|purchase charge|int charge)\b/i;

/** A transaction that is interest charged on a debt (as the bank names it). */
export function isInterestCharge(t) {
  return Boolean(t) && t.type === 'expense' && INTEREST_RE.test(String(t.name || ''));
}

/** The transactions that belong to a debt: linked to it, or on its bank account. */
function onDebt(t, debt) {
  return t.debtId === debt.id || (debt.bankAccountId && t.accountId === debt.bankAccountId);
}

// ── Balance check ───────────────────────────────────────────────────────────────

/** Every connected account, with the bank it's at and when that bank last synced. */
function allAccounts(state) {
  return (state?.bankLinks || []).flatMap((l) => (l.accounts || []).map((a) => ({
    ...a,
    itemId: l.itemId,
    institution: l.institution || '',
    lastSync: l.lastSync || null,
    linkStatus: l.status || 'ok',
    ignored: (l.ignoredAccounts || []).includes(a.id),
  })));
}

const words = (s) => new Set(normalizeMerchant(String(s || '')).split(' ').filter((w) => w.length > 2 && !/^\d+$/.test(w)));

/** How alike a debt and a bank account look by name (0 = not at all). */
function nameScore(debt, acct) {
  const dw = words(debt.name);
  if (!dw.size) return 0;
  const aw = words(`${acct.name || ''} ${acct.shortName || ''} ${acct.officialName || ''} ${acct.institution || ''}`);
  let hits = 0;
  for (const w of dw) if (aw.has(w)) hits++;
  // The card's last 4 digits in the debt's name ("Visa 4821") is as good as a name.
  if (acct.mask && String(debt.name || '').includes(String(acct.mask))) hits += 2;
  return hits;
}

const kindFits = (debt, acct) => {
  if (acct.type !== 'credit' && acct.type !== 'loan') return false;
  if (debt.kind === 'card') return acct.type === 'credit';
  if (debt.kind === 'loan' || debt.kind === 'student' || debt.kind === 'auto' || debt.kind === 'mortgage') return acct.type === 'loan';
  return true;
};

/**
 * The connected card or loan account that looks like this (unlinked) debt, or null.
 * A clear name match wins; otherwise the only account of the right kind whose balance is close.
 */
export function findBankMatch(debt, state, accounts = allAccounts(state)) {
  const tracked = new Set((state?.debts || []).map((d) => d.bankAccountId).filter(Boolean));
  const notSame = state?.settings?.balanceNotSame?.[debt.id] || [];
  const open = accounts.filter((a) => kindFits(debt, a) && !tracked.has(a.id) && !notSame.includes(a.id) && Number.isFinite(a.balance));
  if (!open.length) return null;
  const scored = open.map((a) => ({ a, s: nameScore(debt, a) })).filter((x) => x.s > 0).sort((x, y) => y.s - x.s);
  if (scored.length && (scored.length === 1 || scored[0].s > scored[1].s)) return scored[0].a;
  if (scored.length) return null; // two equally good names: don't guess
  const bal = num(debt.balance);
  const close = open.filter((a) => Math.abs(Math.abs(a.balance) - bal) <= Math.max(50, bal * 0.2));
  return close.length === 1 ? close[0] : null;
}

/** Start-of-month balance for a debt from debtHistory (the previous month's last value). */
function startBalance(state, debtId, month) {
  const prev = (state?.debtHistory || []).find((h) => h.month === addMonths(month, -1));
  const v = prev?.byDebt?.[debtId];
  return Number.isFinite(v) ? v : null;
}

/**
 * How this month moved a debt: start → payments, new charges, interest → now, and whatever is
 * left over that we can't account for (fees, refunds, things not in Activity).
 */
export function explainMonth(state, debt, { today = new Date() } = {}) {
  const todayIso = isoOf(today);
  const month = monthOfIso(todayIso);
  const start = startBalance(state, debt.id, month);
  const txns = (state?.transactions || []).filter((t) => t.date?.startsWith(month) && t.date <= todayIso && onDebt(t, debt));
  const payments = round2(txns.filter((t) => isDebtPayment(t) && !isInterestCharge(t)).reduce((s, t) => s + num(t.amount), 0));
  // New spending on the card itself (only known when the card's account is connected).
  const charges = round2(txns.filter((t) => t.type === 'expense' && !isDebtPayment(t) && !isInterestCharge(t) && debt.bankAccountId && t.accountId === debt.bankAccountId)
    .reduce((s, t) => s + num(t.amount), 0));
  const refunds = round2(txns.filter((t) => t.type === 'income' && debt.bankAccountId && t.accountId === debt.bankAccountId).reduce((s, t) => s + num(t.amount), 0));
  const chargedInterest = txns.filter(isInterestCharge);
  const now = num(debt.balance);
  let interest;
  let interestKnown = false;
  if (chargedInterest.length) {
    interest = round2(chargedInterest.reduce((s, t) => s + num(t.amount), 0));
    interestKnown = true;
  } else {
    const base = start ?? now;
    const part = Number(todayIso.slice(8, 10)) / daysIn(month);
    interest = round2(base * (aprOn(debt, todayIso) / 100 / 12) * part);
  }
  if (start == null) return { start: null, payments, charges, refunds, interest, interestKnown, now, unexplained: null };
  const expected = round2(start - payments + charges - refunds + interest);
  const unexplained = round2(now - expected);
  return { start, payments, charges, refunds, interest, interestKnown, now, expected, unexplained: Math.abs(unexplained) <= tolerance(now) ? 0 : unexplained };
}

/**
 * The monthly balance check.
 * Returns { month, items, cash, asks, done, skipped } where each item is
 *  { debt, status, bank?, diff?, explain?, hint? } and status is one of
 *  'synced'  linked and the bank is current: nothing to do
 *  'stale'   linked, but the bank hasn't updated in a while: reconnect
 *  'drift'   a bank account looks like this debt and its balance is different: use the bank's?
 *  'match'   a bank account looks like this debt and agrees: link it so it stays right?
 *  'ask'     no bank: is the balance still right? (once a month)
 *  'confirmed' no bank, and you said it's right this month
 *  'tracked' follows its own charges (pay-in-4): nothing to ask
 * `asks` counts the items that need you (drift, match, stale, ask, and a cash difference).
 */
export function balanceCheck(state, { today = new Date() } = {}) {
  const todayIso = isoOf(today);
  const month = monthOfIso(todayIso);
  const s = state?.settings || {};
  const confirmed = s.balanceConfirmed || {};
  const accounts = allAccounts(state);
  const byId = new Map(accounts.map((a) => [a.id, a]));
  const items = [];

  for (const debt of state?.debts || []) {
    const balance = num(debt.balance);
    if (debt.klarnaKey) {
      if (balance > 0) items.push({ debt, status: 'tracked' });
      continue;
    }
    const linked = debt.bankAccountId ? byId.get(debt.bankAccountId) : null;
    if (linked) {
      const age = linked.lastSync ? Math.floor((Date.parse(`${todayIso}T12:00:00`) - linked.lastSync) / DAY) : null;
      const stale = linked.linkStatus === 'relink' || linked.linkStatus === 'stale' || age == null || age > STALE_DAYS;
      const bankBal = Number.isFinite(linked.balance) ? round2(Math.abs(linked.balance)) : null;
      const diff = bankBal == null ? 0 : round2(balance - bankBal);
      const bank = { ...linked, balance: bankBal, days: age };
      if (stale) items.push({ debt, status: 'stale', bank, explain: explainMonth(state, debt, { today }) });
      else if (Math.abs(diff) > tolerance(bankBal)) items.push({ debt, status: 'drift', bank, diff, linked: true });
      else items.push({ debt, status: 'synced', bank, explain: explainMonth(state, debt, { today }) });
      continue;
    }
    if (balance <= 0.005) continue;
    const match = findBankMatch(debt, state, accounts);
    if (match) {
      const bankBal = round2(Math.abs(match.balance));
      const diff = round2(balance - bankBal);
      items.push({ debt, status: Math.abs(diff) > tolerance(bankBal) ? 'drift' : 'match', bank: { ...match, balance: bankBal }, diff });
      continue;
    }
    if (confirmed[debt.id] && confirmed[debt.id] >= `${month}-01`) {
      items.push({ debt, status: 'confirmed', at: confirmed[debt.id] });
      continue;
    }
    // Cards grow with interest that the app doesn't add on its own, so say roughly how much.
    const monthly = round2(balance * (aprOn(debt, todayIso) / 100 / 12));
    items.push({ debt, status: 'ask', hint: monthly >= 1 ? { interest: monthly, likely: round2(balance + monthly) } : null });
  }

  const cash = cashCheck(state, { today, accounts, month });
  const NEEDS = new Set(['drift', 'match', 'stale', 'ask']);
  const asks = items.filter((i) => NEEDS.has(i.status)).length + (cash && cash.status !== 'ok' ? 1 : 0);
  const order = { stale: 0, drift: 1, ask: 2, match: 3, synced: 4, confirmed: 5, tracked: 6 };
  items.sort((a, b) => order[a.status] - order[b.status]);
  return { month, items, cash, asks, done: asks === 0, skipped: s.balanceCheckSkipped === month };
}

/**
 * Money on hand against the bank: a typed amount that's moved away from the checking balance,
 * or a typed amount with no bank that's over a month old. null when there's nothing to compare.
 */
function cashCheck(state, { today, accounts, month }) {
  const todayIso = isoOf(today);
  const have = moneyOnHand(state, { today: todayIso });
  if (!have || have.source !== 'typed') return null;
  const kept = state?.settings?.cashCheckKept === month;
  const checking = accounts.filter((a) => a.type === 'depository' && a.subtype !== 'savings' && a.subtype !== 'cd' && a.subtype !== 'money market'
    && (Number.isFinite(a.available) || Number.isFinite(a.balance)));
  if (checking.length) {
    const bank = round2(checking.reduce((s, a) => s + (Number.isFinite(a.available) ? a.available : a.balance), 0));
    const diff = round2(have.amount - bank);
    return { status: !kept && Math.abs(diff) > Math.max(20, Math.abs(bank) * 0.05) ? 'drift' : 'ok', app: have.amount, bank, diff, accounts: checking.length };
  }
  const confirmedAt = state?.settings?.onHand?.at || '';
  return { status: confirmedAt >= `${month}-01` || confirmedAt >= addDaysIso(todayIso, -30) ? 'ok' : 'ask', app: have.amount, since: have.at };
}

function addDaysIso(iso, n) {
  const d = new Date(`${iso}T12:00:00`);
  d.setDate(d.getDate() + n);
  return isoOf(d);
}

/** Settings to save when you say a debt's balance is right (or typed the right one) this month. */
export function confirmBalance(state, debtId, { today = new Date() } = {}) {
  return { balanceConfirmed: { ...(state?.settings?.balanceConfirmed || {}), [debtId]: isoOf(today) } };
}

/** Settings to save when a bank account is NOT the same as a debt (so it's never offered again). */
export function notSameAccount(state, debtId, accountId) {
  const all = state?.settings?.balanceNotSame || {};
  return { balanceNotSame: { ...all, [debtId]: [...new Set([...(all[debtId] || []), accountId])] } };
}

/** Is the balance check worth a line on Today? From the 1st, while something needs you. */
export function balanceCheckDue(state, { today = new Date() } = {}) {
  if (!(state?.debts || []).some((d) => num(d.balance) > 0)) return null;
  const check = balanceCheck(state, { today });
  return check.asks > 0 && !check.skipped ? check : null;
}

// ── Month recap ─────────────────────────────────────────────────────────────────

/** The month a recap is about by default: last month in the first 10 days, then this month so far. */
export function defaultRecapMonth(today = new Date()) {
  const iso = isoOf(today);
  return Number(iso.slice(8, 10)) <= 10 ? addMonths(monthOfIso(iso), -1) : monthOfIso(iso);
}

/** Months that have anything to look back on, newest first (up to this month). */
export function recapMonths(state, today = new Date()) {
  const now = monthOfIso(isoOf(today));
  const set = new Set([now]);
  for (const t of state?.transactions || []) if (t.date && t.date.slice(0, 7) <= now) set.add(t.date.slice(0, 7));
  for (const h of state?.debtHistory || []) if (h.month <= now) set.add(h.month);
  return [...set].sort().reverse().slice(0, 24);
}

/** "November" or "November 2025" when it's not this year. */
export function monthLabel(ym, today = new Date()) {
  const [y, m] = ym.split('-').map(Number);
  const name = new Date(y, m - 1, 1).toLocaleDateString('en-US', { month: 'long' });
  return y === Number(isoOf(today).slice(0, 4)) ? name : `${name} ${y}`;
}

/** First month whose total is ~0 in a payoff simulation that starts with `firstMonth`, or null. */
function debtFreeMonth(debts, budget, strategy, firstMonth) {
  const sim = simulatePayoff(debts, budget, strategy);
  if (!sim || sim.neverEnds || !sim.months?.length) return null;
  return addMonths(firstMonth, sim.months.length - 1);
}

/**
 * Everything the recap shows for one month (YYYY-MM).
 * Spending over budget isn't worked out here (it lives with the Budget page's own math):
 * pass `budget` from budgetOf(state, month) to have it included.
 */
export function monthRecap(state, month, { today = new Date(), budget = null } = {}) {
  const todayIso = isoOf(today);
  const thisMonth = monthOfIso(todayIso);
  const isNow = month === thisMonth;
  const lastDay = isNow ? todayIso : lastDayOf(month);
  const debts = state?.debts || [];
  const byId = new Map(debts.map((d) => [d.id, d]));
  const history = new Map((state?.debtHistory || []).map((h) => [h.month, h]));
  const startEntry = history.get(addMonths(month, -1));
  const endEntry = isNow ? null : history.get(month);
  const endBal = (id) => (isNow ? num(byId.get(id)?.balance) : endEntry?.byDebt?.[id]);

  const txns = (state?.transactions || []).filter((t) => t.date?.startsWith(month) && t.date <= lastDay);
  // Income counts the same way as everywhere else (cash / bank / both setting, same-money pairs).
  const income = round2(countedIncome(state?.transactions || [], state?.settings).filter((t) => t.date?.startsWith(month) && t.date <= lastDay).reduce((s, t) => s + num(t.amount), 0));
  const { spent, saved } = spendingTotals(txns);
  const toDebt = round2(txns.filter((t) => isDebtPayment(t) && !t.pastRecord && !isInterestCharge(t)).reduce((s, t) => s + num(t.amount), 0));

  // Balances at the start and end of the month, for the debts we know both of.
  const ids = new Set([...Object.keys(startEntry?.byDebt || {}), ...(isNow ? debts.map((d) => d.id) : Object.keys(endEntry?.byDebt || {}))]);
  const perDebt = [];
  for (const id of ids) {
    const debt = byId.get(id);
    const start = startEntry?.byDebt?.[id];
    const end = endBal(id);
    if (!debt && !Number.isFinite(end)) continue;
    perDebt.push({ id, name: debt?.name ?? 'A debt you removed', debt, start: Number.isFinite(start) ? start : null, end: Number.isFinite(end) ? end : null });
  }
  const known = perDebt.filter((d) => d.start != null && d.end != null);
  const startTotal = known.length ? round2(known.reduce((s, d) => s + d.start, 0)) : null;
  const endTotal = known.length ? round2(known.reduce((s, d) => s + d.end, 0)) : null;
  const paidOff = perDebt.filter((d) => d.debt && d.start != null && d.start > 0.5 && d.end != null && d.end <= 0.005)
    .map((d) => ({ id: d.id, name: d.name, was: d.start, minPayment: num(d.debt.minPayment) }));

  // Interest: what the bank charged when it's in Activity, otherwise an estimate from the rate.
  let interest = 0;
  let interestEstimated = false;
  const days = isNow ? Number(todayIso.slice(8, 10)) : daysIn(month);
  for (const debt of debts) {
    const charged = txns.filter((t) => isInterestCharge(t) && onDebt(t, debt));
    if (charged.length) { interest += charged.reduce((s, t) => s + num(t.amount), 0); continue; }
    const row = perDebt.find((d) => d.id === debt.id);
    const a = row?.start ?? row?.end ?? num(debt.balance);
    const b = row?.end ?? a;
    const avg = (a + b) / 2;
    if (avg <= 0) continue;
    const est = avg * (aprOn(debt, lastDay) / 100 / 12) * (days / daysIn(month));
    if (est > 0.005) { interest += est; interestEstimated = true; }
  }
  // Interest charges not tied to any debt still count.
  interest += txns.filter((t) => isInterestCharge(t) && !debts.some((d) => onDebt(t, d))).reduce((s, t) => s + num(t.amount), 0);
  interest = round2(interest);

  // Where spending went over (from the Budget page's numbers).
  const over = budget ? budget.overCats.map((c) => ({ name: c.name, icon: c.icon, spent: round2(c.spent), limit: round2(c.limit), by: round2(c.spent - c.limit) }))
    .sort((x, y) => y.by - x.by) : [];

  // Next month's plan: the same monthly amount and strategy, from where the month ended vs began.
  const strategy = state?.settings?.debtStrategy;
  const live = debts.filter((d) => num(d.balance) > 0);
  const budgetNow = debtBudget(state?.settings, live);
  const withBal = (pick) => debts.map((d) => ({ ...d, balance: pick(d) })).filter((d) => num(d.balance) > 0);
  const nextMonth = addMonths(month, 1);
  const startDebts = startEntry ? withBal((d) => startEntry.byDebt?.[d.id] ?? 0) : null;
  const endDebts = withBal((d) => endBal(d.id) ?? 0);
  const freeBefore = startDebts?.length && budgetNow > 0 ? debtFreeMonth(startDebts, budgetNow, strategy, month) : null;
  const freeAfter = endDebts.length && budgetNow > 0 ? debtFreeMonth(endDebts, budgetNow, strategy, nextMonth) : (endDebts.length ? null : month);
  const moved = freeBefore && freeAfter ? monthsBetween(freeAfter, freeBefore) : null; // positive = sooner
  const order = getPriorityOrder(endDebts.map((d) => ({ ...d, balance: num(d.balance), apr: num(d.apr) })), strategy);
  const focus = order[0] ? { id: order[0].id, name: order[0].name, balance: round2(order[0].balance) } : null;
  const freed = round2(paidOff.reduce((s, d) => s + d.minPayment, 0));

  const hasAnything = txns.length > 0 || known.length > 0;
  return {
    month, isNow, hasAnything,
    income, spent, saved, left: round2(income - spent - saved),
    toDebt,
    startTotal, endTotal, debtDown: startTotal != null ? round2(startTotal - endTotal) : null,
    paidOff,
    interest, interestEstimated,
    over,
    plan: {
      budget: round2(budgetNow),
      freeBefore, freeAfter, moved,
      focus,
      freed,
      debtFree: live.length === 0 && debts.length > 0,
    },
  };
}

function monthsBetween(a, b) {
  const [ya, ma] = a.split('-').map(Number);
  const [yb, mb] = b.split('-').map(Number);
  return (yb - ya) * 12 + (mb - ma);
}

/** Is there a fresh recap to point to on Today? The first 10 days of a month, until it's opened. */
export function recapDue(state, { today = new Date() } = {}) {
  const iso = isoOf(today);
  if (Number(iso.slice(8, 10)) > 10) return null;
  const month = addMonths(monthOfIso(iso), -1);
  if (state?.settings?.recapSeen >= month) return null;
  const any = (state?.transactions || []).some((t) => t.date?.startsWith(month))
    || (state?.debtHistory || []).some((h) => h.month === month);
  return any ? month : null;
}
