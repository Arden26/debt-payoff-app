/**
 * Turning Plaid sync results into the app's own data. Pure functions, no network.
 *
 * Bank transactions become normal transactions with { source: 'bank', bankTxnId, accountId }.
 * Applying the same sync twice (two devices, a retry) changes nothing, because everything is
 * keyed by Plaid's transaction id.
 */
import { buildMerchantMemory, recallCategory } from './insights.js';
import { sameWalletPurchase, isCaptured } from './walletTaps.js';

// Plaid personal_finance_category.primary → app expense category
export const EXPENSE_MAP = {
  FOOD_AND_DRINK: 'Food',
  GENERAL_MERCHANDISE: 'Shopping',
  TRANSPORTATION: 'Transport',
  TRAVEL: 'Transport',
  ENTERTAINMENT: 'Entertainment',
  MEDICAL: 'Healthcare',
  PERSONAL_CARE: 'Personal',
  RENT_AND_UTILITIES: 'Utilities',
  HOME_IMPROVEMENT: 'Housing',
  LOAN_PAYMENTS: 'Debt Payment',
  BANK_FEES: 'Other',
  GENERAL_SERVICES: 'Other',
  GOVERNMENT_AND_NON_PROFIT: 'Other',
};

export const DETAILED_MAP = {
  RENT_AND_UTILITIES_RENT: 'Housing',
  LOAN_PAYMENTS_MORTGAGE_PAYMENT: 'Housing',
  GENERAL_SERVICES_EDUCATION: 'Education',
  ENTERTAINMENT_TV_AND_MOVIES: 'Subscriptions',
  ENTERTAINMENT_MUSIC_AND_AUDIO: 'Subscriptions',
  INCOME_WAGES: 'Salary',
  INCOME_DIVIDENDS: 'Investment',
  INCOME_INTEREST_EARNED: 'Investment',
  INCOME_RETIREMENT_PENSION: 'Salary',
};

// Moving money between your own accounts isn't income or spending.
const OWN_TRANSFERS = new Set(['TRANSFER_IN_ACCOUNT_TRANSFER', 'TRANSFER_OUT_ACCOUNT_TRANSFER']);

/**
 * One Plaid transaction → app transaction, or null when it shouldn't be counted.
 * `ctx.hasCreditAccount`: a credit card is connected, so its purchases are already counted and
 * paying the card off from checking is a transfer, not more spending.
 */
export function toAppTransaction(t, ctx = {}) {
  if (!t || typeof t.amount !== 'number' || !t.date) return null;
  if (OWN_TRANSFERS.has(t.detailed)) return null;

  // Loan accounts only show interest accruing and payments arriving. Interest is already in the
  // loan's balance (the debt), and payments are recorded where the money left (checking).
  if (t.accountType === 'loan') return null;

  const moneyIn = t.amount < 0;
  // A payment arriving on a credit card: the checking side already recorded it.
  if (moneyIn && t.accountType === 'credit'
      && (t.category === 'LOAN_PAYMENTS' || t.category === 'TRANSFER_IN')) return null;
  if (!moneyIn && t.detailed === 'LOAN_PAYMENTS_CREDIT_CARD_PAYMENT' && ctx.hasCreditAccount) return null;

  const type = moneyIn ? 'income' : 'expense';
  let category;
  if (moneyIn) {
    category = DETAILED_MAP[t.detailed]
      ?? (t.category === 'INCOME' ? 'Other'
        : t.category && t.category !== 'TRANSFER_IN' ? 'Refund' : 'Other');
  } else {
    category = DETAILED_MAP[t.detailed] ?? EXPENSE_MAP[t.category] ?? 'Other';
  }
  const remembered = ctx.memory ? recallCategory(ctx.memory, t.name, type) : null;

  return {
    type,
    name: t.name,
    amount: Math.abs(Math.round(t.amount * 100) / 100),
    date: t.date,
    category: remembered || category,
    notes: '',
    source: 'bank',
    bankTxnId: t.id,
    accountId: t.accountId,
    // Charges the bank hasn't settled yet count right away (so today's spending is current);
    // when one settles it's replaced in place by the posted one, keeping any edits.
    ...(t.pending ? { pending: true } : {}),
    ...withBank(t),
  };
}

/** `{ bank: {...} }` with the bank's extra details, or nothing when it sent none. */
function withBank(t) {
  return t.details && Object.keys(t.details).length ? { bank: t.details } : {};
}

const dayDiff = (a, b) => Math.abs((Date.parse(a) - Date.parse(b)) / 86400000);

/** A hand-entered transaction that's very likely the same payment as this bank one. */
function findManualMatch(transactions, txn, taken) {
  const free = (m) => !m.bankTxnId && !taken.has(m.id) && m.type === txn.type;
  // An Apple Pay tap or bank email first (it can be a little less than the bank's, before a tip),
  // then by hand.
  return transactions.find((m) => free(m) && isCaptured(m) && sameWalletPurchase(m, txn))
    || transactions.find((m) =>
      free(m) && Math.abs((Number(m.amount) || 0) - txn.amount) < 0.005
      && dayDiff(m.date, txn.date) <= 3);
}

// Which bank service a transaction came from: Plaid ids are bare, SimpleFIN `sf_`, Teller `tl_`.
const serviceOf = (id) => (typeof id !== 'string' ? null : id.startsWith('sf_') ? 'sf' : id.startsWith('tl_') ? 'tl' : 'plaid');

/**
 * While moving between Plaid, Teller and SimpleFIN (or two are connected), the same bank line arrives from
 * both. A bank transaction from the other service with the same direction, amount and a date
 * within 3 days is taken as the same one; it's marked so it can't match twice.
 */
function findOtherServiceMatch(transactions, txn, taken) {
  const mine = serviceOf(txn.bankTxnId);
  const hit = transactions.find((m) =>
    m.source === 'bank' && m.bankTxnId && serviceOf(m.bankTxnId) !== mine && !taken.has(m.id)
    && m.type === txn.type && Math.abs((Number(m.amount) || 0) - txn.amount) < 0.005
    && dayDiff(m.date, txn.date) <= 3);
  if (hit) taken.add(hit.id);
  return hit;
}

/** What to tell the person about a link after a sync: fine, log in again, or quietly stale. */
export function linkStatusFromResult(result, link) {
  const h = result?.health;
  if (h?.needsLogin) {
    return { status: 'relink', error: h.errorMessage || `Log in to ${link.institution || 'your bank'} again to keep syncing.` };
  }
  if (result?.needsLogin) {
    return { status: 'relink', error: result.messages?.[0] || 'A bank needs you to log in again at SimpleFIN Bridge.' };
  }
  if (h?.stale || h?.failingSince) {
    const since = h.lastUpdate ? new Date(h.lastUpdate).toLocaleDateString('en-US', { month: 'short', day: 'numeric' }) : null;
    return {
      status: 'stale',
      error: `${link.institution || 'This bank'} hasn’t sent new transactions${since ? ` since ${since}` : ' lately'}. Reconnect to get it syncing again.`,
    };
  }
  if (result?.messages?.length) return { status: 'warning', error: result.messages[0] };
  return { status: 'ok', error: null };
}

/**
 * Apply one sync result for one connected bank. Returns the new state (same shape).
 * `newId` creates ids for new transactions (injected so tests are deterministic).
 */
export function applyBankSync(state, { itemId, result, at = Date.now() }, newId) {
  const link = state.bankLinks?.find((l) => l.itemId === itemId);
  if (!link || !result) return state;

  const accounts = result.accounts?.length ? result.accounts : link.accounts || [];
  const allAccounts = [
    ...state.bankLinks.filter((l) => l.itemId !== itemId).flatMap((l) => l.accounts || []),
    ...accounts,
  ];
  const ctx = {
    hasCreditAccount: allAccounts.some((a) => a.type === 'credit'),
    memory: buildMerchantMemory(state.transactions.filter((t) => t.source !== 'bank' || t.categoryEdited || t.categoryConfirmed)),
  };

  let transactions = [...state.transactions];
  // Deposits waiting for review (settings.reviewBankIncome): kept out of the totals until approved.
  const reviewIncome = Boolean(state.settings?.reviewBankIncome);
  let inbox = [...(state.bankInbox || [])];
  const ignored = new Set(state.settings?.ignoredBankTxns || []);

  // Removed (e.g. a pending charge that settled under a new id, or a reversal)
  const removed = new Set(result.removed || []);
  // What each removed id was, so a pending charge that settled keeps its place, id and edits.
  const settledFrom = new Map();
  for (const t of transactions) if (t.bankTxnId && removed.has(t.bankTxnId)) settledFrom.set(t.bankTxnId, { was: t, inInbox: false });
  for (const t of inbox) if (t.bankTxnId && removed.has(t.bankTxnId)) settledFrom.set(t.bankTxnId, { was: t, inInbox: true });
  if (removed.size) {
    transactions = transactions
      .filter((t) => !(t.source === 'bank' && removed.has(t.bankTxnId)))
      .map((t) => (t.bankTxnId && removed.has(t.bankTxnId) ? { ...t, bankTxnId: undefined, accountId: undefined } : t));
    inbox = inbox.filter((t) => !removed.has(t.bankTxnId));
  }

  // Modified: keep the person's own name/category edits, update the facts.
  for (const raw of result.modified || []) {
    const inInbox = inbox.findIndex((t) => t.bankTxnId === raw.id);
    if (inInbox >= 0) {
      const next = toAppTransaction(raw, ctx);
      if (next) inbox[inInbox] = { ...inbox[inInbox], amount: next.amount, date: next.date, ...withBank(raw) };
      else inbox.splice(inInbox, 1);
      continue;
    }
    const idx = transactions.findIndex((t) => t.bankTxnId === raw.id);
    if (idx < 0) continue;
    const next = toAppTransaction(raw, ctx);
    if (!next) {
      if (transactions[idx].source === 'bank') transactions.splice(idx, 1);
      continue;
    }
    transactions[idx] = { ...transactions[idx], amount: next.amount, date: next.date, type: next.type, ...withBank(raw) };
  }

  // Added
  const known = new Set([
    ...transactions.map((t) => t.bankTxnId).filter(Boolean),
    ...inbox.map((t) => t.bankTxnId),
    ...ignored,
  ]);
  const fresh = [];
  const taken = new Set();
  const addedRaw = result.pendingOnly ? (result.added || []).filter((r) => r.pending) : (result.added || []);
  for (const raw of addedRaw) {
    if (known.has(raw.id)) continue;
    known.add(raw.id);
    const txn = toAppTransaction(raw, ctx);
    if (!txn) continue;
    // A pending charge just settled: same transaction, now with the final amount and date.
    const prior = raw.pendingId && settledFrom.get(raw.pendingId);
    if (prior) {
      const { was, inInbox } = prior;
      settledFrom.delete(raw.pendingId);
      const { pending: _p, ...rest } = was;
      const settled = {
        ...rest,
        amount: txn.amount,
        date: txn.date,
        bankTxnId: txn.bankTxnId,
        accountId: txn.accountId,
        ...withBank(raw),
        // Keep a category the person chose; otherwise take the bank's settled one.
        ...(was.categoryEdited || was.categoryConfirmed || was.source !== 'bank' ? {} : { category: txn.category, type: txn.type }),
      };
      if (inInbox) inbox = [settled, ...inbox];
      else {
        transactions = transactions.filter((t) => t.id !== was.id);
        fresh.push(settled);
      }
      continue;
    }
    // The same payment already brought in by the other bank service (Plaid ⇄ SimpleFIN).
    if (findOtherServiceMatch(transactions, txn, taken)) continue;
    const match = findManualMatch(transactions, txn, taken);
    if (match) {
      taken.add(match.id);
      const i = transactions.indexOf(match);
      transactions[i] = {
        ...match,
        bankTxnId: txn.bankTxnId,
        accountId: txn.accountId,
        // A tap's amount can be before a tip: the bank's is what was paid.
        ...(isCaptured(match) ? { amount: txn.amount, ...(txn.pending ? { pending: true } : {}) } : {}),
        ...withBank(raw),
      };
      continue;
    }
    if (reviewIncome && txn.type === 'income') {
      inbox.unshift({ ...txn, id: newId() });
      continue;
    }
    fresh.push({ ...txn, id: newId() });
  }
  transactions = [...fresh, ...transactions];

  // Debts linked to a bank account follow the bank's balance (and rate/minimum when known).
  const accountById = new Map(accounts.map((a) => [a.id, a]));
  const liabilities = result.liabilities || {};
  const debts = state.debts.map((d) => {
    const acct = d.bankAccountId && accountById.get(d.bankAccountId);
    if (!acct) return d;
    const next = { ...d };
    if (typeof acct.balance === 'number') next.balance = Math.max(0, Math.abs(acct.balance));
    const l = liabilities[d.bankAccountId];
    if (l?.apr != null) next.apr = l.apr;
    if (l?.minPayment != null) next.minPayment = l.minPayment;
    if (l?.dueDate) next.dueDay = Number(l.dueDate.slice(8, 10)) || d.dueDay;
    return next;
  });

  const bankLinks = state.bankLinks.map((l) => (l.itemId !== itemId ? l : {
    ...l,
    accounts,
    cursor: result.nextCursor ?? l.cursor,
    // Reading from the very start brings every transaction with its details already.
    detailsVersion: !l.cursor ? BANK_DETAILS_VERSION : l.detailsVersion,
    lastSync: at,
    lastLiabilities: result.liabilities !== undefined ? at : l.lastLiabilities,
    liabilities: result.liabilities ? { ...(l.liabilities || {}), ...result.liabilities } : l.liabilities,
    health: result.health !== undefined ? result.health : l.health,
    ...(result.pendingAware ? { pendingAware: true } : {}),
    ...(result.balancesAt ? { lastBalances: result.balancesAt } : {}),
    ...(result.refreshedAt ? { lastRefresh: result.refreshedAt } : {}),
    ...linkStatusFromResult(result, l),
  }));

  return { ...state, transactions, debts, bankLinks, bankInbox: inbox };
}

/** Bump when the bank details kept per transaction change, so older imports get filled in again. */
export const BANK_DETAILS_VERSION = 1;

/**
 * Fill in bank details (merchant, location, payment method…) on transactions already imported,
 * from a full re-read of the bank's history. Only adds details: it never adds, removes or
 * changes amounts, dates, names or categories, and doesn't move the sync cursor, so a
 * transaction the person deleted stays deleted.
 */
export function applyBankDetails(state, { result }) {
  const byId = new Map();
  for (const raw of [...(result?.added || []), ...(result?.modified || [])]) {
    if (raw?.id && raw.details && Object.keys(raw.details).length) byId.set(raw.id, raw.details);
  }
  if (!byId.size) return state;
  let changed = false;
  const fill = (t) => {
    const details = t.bankTxnId && byId.get(t.bankTxnId);
    if (!details) return t;
    changed = true;
    return { ...t, bank: { ...(t.bank || {}), ...details } };
  };
  const transactions = state.transactions.map(fill);
  const bankInbox = (state.bankInbox || []).map(fill);
  return changed ? { ...state, transactions, bankInbox } : state;
}

/** Card and loan accounts that aren't tracked as a debt yet (and weren't dismissed). */
export function untrackedDebtAccounts(state) {
  const tracked = new Set(state.debts.map((d) => d.bankAccountId).filter(Boolean));
  const out = [];
  for (const link of state.bankLinks || []) {
    for (const a of link.accounts || []) {
      if ((a.type !== 'credit' && a.type !== 'loan') || tracked.has(a.id)) continue;
      if ((link.ignoredAccounts || []).includes(a.id)) continue;
      out.push({ ...a, itemId: link.itemId, institution: link.institution, liability: link.liabilities?.[a.id] || null });
    }
  }
  return out;
}

/** A debt entry for a connected card or loan account. */
export function debtFromAccount(account) {
  const l = account.liability || {};
  const balance = Math.max(0, Math.abs(account.balance || 0));
  return {
    name: account.shortName || account.name,
    balance,
    apr: l.apr ?? (account.type === 'credit' ? 22 : 7),
    minPayment: l.minPayment ?? Math.max(25, Math.round(balance * 0.02)),
    dueDay: l.dueDate ? Number(l.dueDate.slice(8, 10)) : 1,
    bankAccountId: account.id,
  };
}

/**
 * Sync every time the app opens, and when it comes back to the front after 10 minutes or more
 * (Plaid bills a connected bank per month, not per sync). Liabilities (rates, minimums) once a day.
 */
export const SYNC_EVERY_MS = 10 * 60 * 1000;
export const LIABILITIES_EVERY_MS = 20 * 60 * 60 * 1000;

/** SimpleFIN Bridge asks for at most ~24 calls a day and refreshes banks about daily. */
export const SIMPLEFIN_SYNC_EVERY_MS = 3 * 60 * 60 * 1000;
/** Teller fetches live from the bank on each call, so a little less often than Plaid. */
export const TELLER_SYNC_EVERY_MS = 30 * 60 * 1000;

export function linkNeedsSync(link, now = Date.now()) {
  const every = link.provider === 'simplefin' ? SIMPLEFIN_SYNC_EVERY_MS : link.provider === 'teller' ? TELLER_SYNC_EVERY_MS : SYNC_EVERY_MS;
  return link.status !== 'relink' && (!link.lastSync || now - link.lastSync > every);
}
