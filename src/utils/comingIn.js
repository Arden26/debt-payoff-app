/**
 * Money coming in: paydays (recurring income) and expected money (a one-off you know is coming,
 * with or without a date).
 *
 * Paydays. A recurring income item has a `payMode`:
 *   'log'   Log it for me: on payday the pay is added as income on its own. Needs a set amount.
 *   'ask'   Remind me (the default, and how older items behave): on payday Today asks you to log
 *           it, and you type what you got if the amount changes.
 *   'info'  Just show it: the date and a rough amount, for planning. Nothing is logged and
 *           nothing asks. You log the money yourself when you have it (cash it, deposit it).
 * `amountVaries` marks pay that changes each time: the amount is a "usually about" worked out
 * from the income you've logged (or what you typed as the usual amount).
 *
 * Expected money. `state.expectedIncome` items:
 *   { id, name, amount, date ('' = no date yet), target ('' | 'debt:<id>' | 'planned:<id>' |
 *     'savings:<id>' | 'cushion'), notes, createdAt, receivedAt?, received?, txnId?, notIds? }
 * It is never counted as money you have until it comes in. Until then the app shows what it
 * would change (Safe to spend with it) and where it would do the most good (whereToPut).
 */
import { addDays, nextOccurrence, toISODate } from './formatters.js';
import { incomeAverage } from './incomePlan.js';
import { windfallWhatIf } from './freedom.js';

const num = (v) => parseFloat(v) || 0;
const round2 = (n) => Math.round((Number(n) || 0) * 100) / 100;
const iso = (d) => (typeof d === 'string' ? d.slice(0, 10) : toISODate(d));
const asDate = (d) => (typeof d === 'string' ? new Date(`${d.slice(0, 10)}T12:00:00`) : d);

export const PAY_MODES = [
  { id: 'log', label: 'Log it for me', short: 'Logged for you', hint: 'On payday it’s added as income on its own. For pay that’s the same every time.' },
  { id: 'ask', label: 'Remind me', short: 'Reminds you', hint: 'On payday Today asks you to log it, and you type what you got.' },
  { id: 'info', label: 'Just show it', short: 'Info only', hint: 'Shows the date and a rough amount for planning. You log the money when you have it.' },
];

/** Days in one pay period. */
export const PERIOD_DAYS = { weekly: 7, biweekly: 14, monthly: 365 / 12, quarterly: 365 / 4, yearly: 365 };

export const isPayday = (r) => Boolean(r && r.type === 'income' && r.isActive !== false && r.nextDate);
export const amountVaries = (r) => Boolean(r?.amountVaries) || !(num(r?.amount) > 0);
/** 'log' only when the amount is set: there's nothing to log for pay that changes. */
export function payMode(r) {
  const m = r?.payMode;
  if (m === 'log') return amountVaries(r) ? 'ask' : 'log';
  return m === 'info' ? 'info' : 'ask';
}

/**
 * About how much one payday of `item` is. Set pay: its amount. Pay that varies: what you typed as
 * usual, else your logged income per week (less what set-amount paydays bring) shared between the
 * paydays that vary, times the days in a period. null when there's nothing to go on.
 */
export function usualPay(state, item, { today = new Date(), avg } = {}) {
  if (!amountVaries(item)) return num(item.amount);
  if (num(item.amount) > 0) return num(item.amount);
  const a = avg ?? incomeAverage(state?.transactions, asDate(today), state?.settings);
  if (!(a?.weekly > 0)) return null;
  const pays = (state?.recurringItems || []).filter(isPayday);
  const fixedWeekly = pays.filter((r) => !amountVaries(r)).reduce((s, r) => s + num(r.amount) / ((PERIOD_DAYS[r.frequency] ?? 30) / 7), 0);
  const varying = Math.max(1, pays.filter((r) => amountVaries(r)).length);
  const weekly = Math.max(0, a.weekly - fixedWeekly) / varying;
  if (!(weekly > 0)) return null;
  return Math.round((weekly * (PERIOD_DAYS[item.frequency] ?? 30)) / 7);
}

/** A payday item's next date on or after `from`. */
function nextOnOrAfter(item, from) {
  let d = item.nextDate;
  for (let i = 0; i < 400 && d < from; i++) d = nextOccurrence({ ...item, nextDate: d });
  return d;
}

/**
 * Paydays from today to `within` days on, soonest first:
 * { id, itemId, name, date, days, amount (about), varies, mode, frequency, waiting }.
 * `waiting`: a Remind me payday that came and hasn't been logged (it stays until you do).
 */
export function upcomingPaydays(state, { today = new Date(), within = 31, avg } = {}) {
  const todayIso = iso(today);
  const end = addDays(todayIso, within);
  const a = avg ?? incomeAverage(state?.transactions, asDate(today), state?.settings);
  const out = [];
  for (const r of (state?.recurringItems || []).filter(isPayday)) {
    const mode = payMode(r);
    const amount = usualPay(state, r, { today, avg: a });
    const base = { itemId: r.id, name: r.name, amount, varies: amountVaries(r), mode, frequency: r.frequency };
    let d = r.nextDate;
    if (d < todayIso) {
      if (mode === 'ask') out.push({ ...base, id: `${r.id}-${d}`, date: d, days: daysFrom(todayIso, d), waiting: true });
      d = nextOnOrAfter(r, mode === 'ask' ? addDays(todayIso, 1) : todayIso);
    }
    for (let i = 0; i < 60 && d <= end; i++) {
      out.push({ ...base, id: `${r.id}-${d}`, date: d, days: daysFrom(todayIso, d), waiting: mode === 'ask' && d === todayIso });
      d = nextOccurrence({ ...r, nextDate: d });
    }
  }
  return out.sort((x, y) => x.date.localeCompare(y.date));
}

const daysFrom = (a, b) => Math.round((new Date(`${b}T00:00:00`) - new Date(`${a}T00:00:00`)) / 86400000);

/** The id of a payday logged for you, so two devices logging the same payday make one entry. */
export const loggedPayId = (itemId, date) => `payday-${itemId}-${date}`;

/** At most this many missed paydays are logged at once (the app wasn't opened for a while). */
export const LOG_BACK = 6;

/**
 * Run on every change (refreshDerived). Log it for me paydays that have come are logged as income
 * (only from when you turned it on, each date once, even if you delete one); Just show it paydays
 * move on to the next date so the date shown is always the next one. Remind me paydays wait for
 * you. Returns the same state when nothing changes.
 */
export function rollPaydays(state, today = new Date()) {
  const todayIso = iso(today);
  const items = state?.recurringItems || [];
  if (!items.some(isPayday)) return state;
  const have = new Set((state.transactions || []).map((t) => t.id));
  const added = [];
  let changed = false;
  const recurringItems = items.map((r) => {
    if (!isPayday(r)) return r;
    const mode = payMode(r);
    if (mode === 'info') {
      if (r.nextDate >= todayIso) return r;
      changed = true;
      return { ...r, nextDate: nextOnOrAfter(r, todayIso) };
    }
    if (mode !== 'log' || r.nextDate > todayIso) return r;
    const from = r.logFrom || todayIso;
    const due = [];
    let d = r.nextDate;
    for (let i = 0; i < 400 && d <= todayIso; i++) { due.push(d); d = nextOccurrence({ ...r, nextDate: d }); }
    for (const date of due.slice(-LOG_BACK)) {
      if (date < from || (r.loggedThrough && date <= r.loggedThrough)) continue;
      const id = loggedPayId(r.id, date);
      if (have.has(id)) continue;
      have.add(id);
      added.push({
        id, type: 'income', name: r.name, amount: num(r.amount), date, category: r.category || 'Salary',
        notes: 'Logged on payday', recurringId: r.id, recurringDue: date, autoLogged: true,
        ...(r.incomeSource ? { incomeSource: r.incomeSource } : {}),
      });
    }
    changed = true;
    return { ...r, nextDate: d, loggedThrough: due[due.length - 1] };
  });
  if (!changed) return state;
  return { ...state, recurringItems, transactions: added.length ? [...added.reverse(), ...state.transactions] : state.transactions };
}

// ── Expected money ──────────────────────────────────────────────────────────────

export const openExpected = (state) => (state?.expectedIncome || []).filter((e) => e && !e.receivedAt);

/**
 * An income entry that looks like expected item `e` arrived: not linked to anything, logged since
 * a week before you added it, the amount within a quarter of what you expected (or the name
 * matches when there's no amount). null when nothing fits or you said it wasn't one.
 */
export function expectedMatch(state, e) {
  if (!e || e.receivedAt) return null;
  const used = new Set((state?.expectedIncome || []).map((x) => x.txnId).filter(Boolean));
  const since = addDays(e.createdAt || '2000-01-01', -7);
  const words = (s) => String(s || '').toLowerCase().split(/[^a-z0-9]+/).filter((w) => w.length > 2);
  const mine = new Set(words(e.name));
  const fits = (state?.transactions || []).filter((t) => t && t.type === 'income' && num(t.amount) > 0 && t.date >= since
    && !t.recurringId && !t.autoLogged && !used.has(t.id) && !(e.notIds || []).includes(t.id))
    .map((t) => {
      const named = words(t.name).some((w) => mine.has(w));
      const close = num(e.amount) > 0 && Math.abs(num(t.amount) - num(e.amount)) <= num(e.amount) * 0.25;
      return { t, score: (named ? 2 : 0) + (close ? 1 : 0) + (close && Math.abs(num(t.amount) - num(e.amount)) < 1 ? 1 : 0) };
    })
    .filter((x) => x.score >= (num(e.amount) > 0 ? 1 : 2) && (x.score >= 2 || !e.date || x.t.date >= addDays(e.date, -7)))
    .sort((x, y) => y.score - x.score || y.t.date.localeCompare(x.t.date));
  return fits[0]?.t ?? null;
}

/** Expected items whose date has passed (or that look like they came in) and need a word from you. */
export function expectedToCheck(state, { today = new Date() } = {}) {
  const todayIso = iso(today);
  return openExpected(state)
    .map((e) => ({ e, match: expectedMatch(state, e) }))
    .filter(({ e, match }) => match || (e.date && e.date <= todayIso));
}

/** What a target id points at: { kind, id, name } or null when it's gone. */
export function targetOf(state, target) {
  if (!target) return null;
  if (target === 'cushion') return { kind: 'cushion', id: 'cushion', name: 'Keep it as a cushion' };
  const [kind, id] = target.split(':');
  const list = kind === 'debt' ? state?.debts : kind === 'planned' ? state?.plannedExpenses : kind === 'savings' ? state?.savingsGoals : null;
  const item = (list || []).find((x) => x.id === id);
  if (!item || (kind === 'debt' && !(num(item.balance) > 0)) || (kind === 'planned' && item.doneAt)) return null;
  return { kind, id, name: item.name };
}

/**
 * Where `amount` does the most good, in order, each step with its part:
 *  1. Short before payday: enough to cover bills and essentials until then.
 *  2. The starter fund, if it isn't full (a buffer so the next surprise doesn't go on a card).
 *  3. Planned expenses that are urgent or dated in the next two months.
 *  4. The rest on debt, in your plan's order (how much sooner, interest saved).
 * A target you picked goes first and takes as much as it can use. Nothing happens until you tap.
 * Returns { steps, debt }. Each step: { key, kind ('cushion'|'savings'|'planned'|'debt'|'keep'), id, name, amount, why }.
 * `debt`: { amount, monthsSooner, interestSaved, debtFree } for the debt part, or null.
 * `freedom` is buildFreedom's result (Safe to spend, starter fund, planned).
 */
export function whereToPut(state, amount, { freedom, target, today = new Date() } = {}) {
  let left = round2(Math.max(0, num(amount)));
  const steps = [];
  const take = (step, want) => {
    const put = round2(Math.min(left, Math.max(0, want)));
    if (put < 1) return;
    left = round2(left - put);
    steps.push({ ...step, amount: put });
  };
  const picked = targetOf(state, target);
  const debts = (state?.debts || []).filter((d) => num(d.balance) > 0);
  const room = (kind, id) => {
    if (kind === 'debt') return num(debts.find((d) => d.id === id)?.balance);
    if (kind === 'planned') return num(freedom?.planned?.items?.find((p) => p.id === id)?.gap ?? Infinity);
    if (kind === 'savings') {
      const g = (state?.savingsGoals || []).find((x) => x.id === id);
      return g ? Math.max(0, num(g.targetAmount) - num(g.currentAmount)) : 0;
    }
    return Infinity;
  };
  if (picked) take({ key: `pick-${picked.kind}-${picked.id}`, kind: picked.kind, id: picked.id, name: picked.name, why: 'Where you said you want it.' }, room(picked.kind, picked.id));

  const short = freedom?.safe?.short;
  if (short?.gap > 0 && !steps.some((s) => s.kind === 'cushion')) {
    take({ key: 'cushion', kind: 'cushion', id: 'cushion', name: 'Bills until payday', why: `You’re ${usdText(short.gap)} short before payday, so this comes first.` }, short.gap);
  }
  const starter = freedom?.starter;
  if (starter && !starter.full && starter.gap > 0 && state?.settings?.starterFirst !== false) {
    const g = starter.goal;
    if (!steps.some((s) => s.kind === 'savings' && s.id === g?.id)) {
      take({ key: 'starter', kind: 'savings', id: g?.id ?? null, name: g?.name ?? 'Starter emergency fund', why: 'A small buffer first, so the next surprise doesn’t go on a card.' }, starter.gap);
    }
  }
  const todayIso = iso(today);
  for (const p of (freedom?.planned?.items || []).filter((x) => x.gap > 0.5 && (x.rank === 0 || (x.dated && x.readyBy && x.readyBy <= addDays(todayIso, 62))))) {
    if (left < 1) break;
    if (steps.some((s) => s.kind === 'planned' && s.id === p.id)) continue;
    take({ key: `planned-${p.id}`, kind: 'planned', id: p.id, name: p.name, why: p.dated ? 'Planned soon, so it’s covered before it’s due.' : 'Marked urgent on your planned list.' }, p.gap);
  }
  if (left >= 1 && debts.length) {
    const what = windfallWhatIf(state, left, { today });
    for (const a of what?.applied || []) {
      if (steps.some((s) => s.kind === 'debt' && s.id === a.id)) continue;
      take({ key: `debt-${a.id}`, kind: 'debt', id: a.id, name: a.name, why: a.clears ? 'Pays it off.' : 'Next in your payoff plan.' }, a.amount);
    }
  }
  // What the debt part does to your payoff, all of it together.
  const debtSum = round2(steps.filter((s) => s.kind === 'debt').reduce((s, x) => s + x.amount, 0));
  const full = debtSum > 0 ? windfallWhatIf(state, debtSum, { today }) : null;
  if (left >= 1) steps.push({ key: 'keep', kind: 'keep', id: 'keep', name: 'Keep the rest', amount: left, why: 'Nothing else needs it right now.' });
  return {
    steps,
    debt: full ? { amount: debtSum, monthsSooner: full.monthsSooner, interestSaved: full.interestSaved, debtFree: full.debtFree } : null,
  };
}

const usdText = (n) => `$${Math.round(num(n)).toLocaleString('en-US')}`;

/**
 * Safe to spend a day now and once `amount` is in (added to what you have). null when what you
 * have isn't known.
 */
export function safeWith(freedom, amount, safeToSpendFn, state, today) {
  const cash = freedom?.onHand;
  if (!cash || !freedom?.safe || freedom.safe.status === 'none') return null;
  const after = safeToSpendFn(state, { today, income: freedom.income, payday: freedom.payday, onHand: { ...cash, amount: round2(cash.amount + num(amount)) }, starter: freedom.starter });
  if (!after || after.status === 'none') return null;
  return { now: freedom.safe.perDay, after: after.perDay };
}
