/**
 * FinanceOS data: the starting state, the reducer every change goes through, and the figures
 * worked out from the data. Plain JavaScript with no React, so the server (the Claude connector
 * in workers/mcp) changes data exactly the way the app does.
 */
import { generateId, todayISO, nextOccurrence } from '../utils/formatters.js';
import { DEFAULT_BUDGET_CATEGORIES } from '../utils/categoryConfig.js';
import { STRATEGIES } from '../utils/debtCalc.js';
import { applyBankSync, applyBankDetails } from '../utils/bankSync.js';
import { applyWalletTaps } from '../utils/walletTaps.js';
import { linkKlarnaPayments, refreshKlarnaBalances, keepKlarnaEdits } from '../utils/klarna.js';
import { mergeDuplicate, isReviewableIncome } from '../utils/cleanup.js';
import { recordDebtHistory, syncDebtPlan, makeDebtPlan } from '../utils/debtProgress.js';
import { recurringPaymentTxns, settleMissedBill, addMissedMonth } from '../utils/missedBills.js';
import { billDebtIds, debtLinkFields, billPays } from '../utils/billDebts.js';
import { newFriendDebt, editFriendDebt, addFriendPayment } from '../utils/friendDebts.js';
import { pocketReducer, drawFromPockets, redraw } from '../utils/pockets.js';
import { rollPaydays } from '../utils/comingIn.js';
import { applyPayment, reversePayment, linkExistingPayments, unlinkDebt, matchDebt, isDebtPayment } from '../utils/debtLink.js';
import { linkRecurringToDebts, linkRecurringPayments, undoRecurringPayment, setBillDebt, linkToBill, splitForBill, syncBillAmounts, resolveRecurringCheck, unlinkOwnCatchUp } from '../utils/recurringLink.js';

// ─── Initial State ────────────────────────────────────────────────────────────

export const INITIAL_STATE = {
  transactions: [],       // { id, type, name, amount, date, category, notes, debtId?, debtApplied?, incomeSource? ('cash' | 'bank') }
  recurringItems: [],     // { id, name, amount, frequency, nextDate, category, type, color, isActive, payWith? ('cash' | 'card') } + income: payMode ('log'|'ask'|'info'), amountVaries, logFrom, loggedThrough (utils/comingIn.js)
  savingsGoals: [],       // { id, name, targetAmount, currentAmount, deadline, color, icon }
  plannedExpenses: [],    // { id, name, low, high, urgency, date?, how ('save'|'cash'), saved, perPaycheck?, category, notes, doneAt?, paid? } (utils/freedom.js)
  debts: [],              // { id, name, balance, apr, minPayment, dueDay, bankAccountId?, klarnaKey? }
  bankLinks: [],          // { itemId, institution, accounts, cursor, lastSync, status, health?, provider? } — Plaid / SimpleFIN connections (no tokens)
  bankInbox: [],          // bank deposits waiting to be confirmed as income (settings.reviewBankIncome)
  budgetCategories: DEFAULT_BUDGET_CATEGORIES,
  aiCoach: null,          // { key, at, data } — last AI coach result, synced so every device shares it
  debtHistory: [],        // { month, at, total, byDebt } — each month's latest balances (utils/debtProgress.js)
  debtPlan: null,         // what the payoff plan expected when it started (utils/debtProgress.js)
  friendDebts: [],        // money between you and friends: { id, person, direction ('i_owe'|'owed_to_me'), amount, balance, date, note, status, payments[] } (utils/friendDebts.js)
  expectedIncome: [],     // money you expect that isn't a paycheck: { id, name, amount, date ('' = no date yet), target, notes, createdAt, receivedAt?, received?, txnId?, notIds? } (utils/comingIn.js)
  deletedTransactions: [], // transactions deleted through the Claude connector, kept so they can be restored: { ...transaction, deletedAt }
  billAsides: [],         // money put by for a later bill: { id, billId, amount, due, date } (utils/billAside.js)
  pockets: [],            // cash and named pockets: { id, name, icon, put, billId?, inBank? }; 'cash' is loose cash (utils/pockets.js)
  settings: {
    extraDebtPayment: 0,
    debtStrategy: STRATEGIES.AVALANCHE,
    currency: 'USD',
    notificationsEnabled: false,
    reminderDaysBefore: 3,
    reminderHour: 9,      // reminders that arrive when the app is closed start at this hour of your day (utils/pushReminders.js)
    aiEnabled: false,     // AI features are opt-in (summaries go to the owner's AI server or Cloudflare Workers AI)
    aiReadAhead: false,   // "Faster answers": the summary goes to the owner's AI server when the chat opens, before a question
    payInDuet: true,      // "Pay for me" uses Claude Duet's one thread; false starts a new Claude chat each time (lib/agents.js)
    incomeMode: 'mixed',  // main income: 'cash' | 'bank' | 'mixed' (see utils/incomeSource.js)
  },
};

// ─── Reducer ──────────────────────────────────────────────────────────────────

export const ARRAY_KEYS = ['transactions', 'recurringItems', 'savingsGoals', 'plannedExpenses', 'debts', 'budgetCategories', 'bankLinks', 'bankInbox', 'debtHistory', 'friendDebts', 'expectedIncome', 'deletedTransactions', 'billAsides', 'pockets'];
const toCents = (n) => Math.round((Number(n) || 0) * 100) / 100;

// Imported backups and cloud rows are untrusted: a non-array here would crash every view.
export function sanitize(payload) {
  const src = payload && typeof payload === 'object' && !Array.isArray(payload) ? payload : {};
  const out = { ...src };
  for (const key of ARRAY_KEYS) {
    out[key] = Array.isArray(src[key]) ? src[key].filter((x) => x && typeof x === 'object') : INITIAL_STATE[key];
  }
  out.settings = src.settings && typeof src.settings === 'object' ? src.settings : {};
  return out;
}

/** A transaction without what it did to a debt's balance, so it can be applied again. */
function withoutApplied(t) {
  const { debtApplied, ...rest } = t; // eslint-disable-line no-unused-vars
  return rest;
}

// A bill you set to pay its own missed payments keeps that link (utils/recurringLink.js).
const keepOwnMissed = (r) => (r.catchUpDebtId && billPays(r, r.catchUpDebtId) ? { ...r, paysOwnMissed: true } : r);

export function reducer(state, action) {
  switch (action.type) {
    // Transactions
    case 'ADD_TRANSACTION': {
      // A debt payment is linked to its debt and taken off the balance (see utils/debtLink.js).
      const { debts, txn: paid } = applyPayment(state.debts, { ...action.payload, id: generateId() });
      // Picked as a recurring bill's payment: that bill's due date is paid. Not picked: the
      // bill it matches is found in refreshDerived (utils/recurringLink.js).
      if (!paid.recurringId) return { ...state, debts, transactions: [paid, ...state.transactions] };
      const { recurringItems, txn } = linkToBill(state.recurringItems, paid, paid.recurringId);
      // A bill paying several debts: one payment for each debt, each its part.
      const item = state.recurringItems.find((r) => r.id === txn.recurringId);
      const parts = item && billDebtIds(item).length > 1 ? splitForBill(item, withoutApplied(txn), state.debts, generateId) : null;
      if (!parts || parts.length < 2) return { ...state, debts, recurringItems, transactions: [txn, ...state.transactions] };
      let split = reversePayment(debts, paid);
      const logged = parts.map((t) => {
        const r = applyPayment(split, t);
        split = r.debts;
        return r.txn;
      });
      return { ...state, debts: split, recurringItems, transactions: [...logged, ...state.transactions] };
    }
    case 'UPDATE_TRANSACTION': {
      const old = state.transactions.find((t) => t.id === action.payload.id);
      if (!old) return state;
      // Remember that the person re-categorised a bank transaction, so syncs and
      // future bank imports of the same merchant use their choice.
      const edited = old.source === 'bank' && action.payload.category !== old.category;
      const payload = redraw(old, edited ? { ...action.payload, categoryEdited: true } : action.payload);
      // Put the old payment back on its debt, then apply the edited one.
      // A payment that was linked without moving the balance (history, bank-tracked debts)
      // keeps it that way while it stays on the same debt. Linking it to a debt is a choice
      // the person makes now, so then it comes off the balance.
      const sameDebt = Boolean(old.debtId) && old.debtId === payload.debtId;
      const { debts, txn: paid } = applyPayment(reversePayment(state.debts, old), payload, {
        apply: !(sameDebt && !(old.debtApplied > 0)),
      });
      // Picked a different recurring bill (or none): the old one gets its due date back, and the
      // new one counts this payment (utils/recurringLink.js).
      let recurringItems = state.recurringItems;
      let txn = paid;
      if ('recurringId' in payload && (payload.recurringId || '') !== (old.recurringId || '')) {
        recurringItems = undoRecurringPayment(recurringItems, old);
        const res = linkToBill(recurringItems, paid, payload.recurringId);
        recurringItems = res.recurringItems;
        txn = res.txn;
      }
      return { ...state, debts, recurringItems, transactions: state.transactions.map((t) => (t.id === txn.id ? txn : t)) };
    }
    // Category suggestions (see utils/categorySuggest.js): accept for a group of transactions.
    // Marked as your own choice, so syncs and the suggestions learn from it. Moving history into
    // or out of Debt Payment links it to its debt without changing the balance, like an import.
    case 'RECATEGORIZE': {
      const ids = new Set(action.ids || []);
      if (!ids.size || !action.category) return state;
      let debts = state.debts;
      const transactions = state.transactions.map((t) => {
        if (!ids.has(t.id) || t.category === action.category) return t;
        debts = reversePayment(debts, t);
        const { debtId, ...rest } = t; // eslint-disable-line no-unused-vars
        const res = applyPayment(debts, { ...rest, category: action.category, categoryEdited: true, categoryConfirmed: true }, { apply: false });
        debts = res.debts;
        return res.txn;
      });
      return { ...state, debts, transactions };
    }
    // "Keep": the category is right, stop suggesting a change.
    case 'CONFIRM_CATEGORY': {
      const ids = new Set(action.ids || []);
      return { ...state, transactions: state.transactions.map((t) => (ids.has(t.id) ? { ...t, categoryConfirmed: true } : t)) };
    }
    case 'DELETE_TRANSACTION': {
      const old = state.transactions.find((t) => t.id === action.id);
      // Deleting a "Set aside" entry takes it back off its planned expense.
      const aside = old?.plannedKind === 'set-aside' && old.plannedId;
      return {
        ...state,
        debts: old ? reversePayment(state.debts, old) : state.debts,
        // A payment that marked a recurring bill paid: the bill is due again.
        recurringItems: old ? undoRecurringPayment(state.recurringItems, old) : state.recurringItems,
        transactions: state.transactions.filter((t) => t.id !== action.id),
        // Expected money it was: waiting again.
        ...(old?.expectedId ? {
          expectedIncome: (state.expectedIncome || []).map((e) => (e.id === old.expectedId && e.txnId === old.id ? { ...e, receivedAt: undefined, received: undefined, txnId: undefined } : e)),
        } : {}),
        ...(aside ? {
          plannedExpenses: state.plannedExpenses.map((p) => (p.id === aside ? { ...p, saved: toCents(Math.max(0, (p.saved || 0) - (old.amount || 0))) } : p)),
        } : {}),
      };
    }

    // Recurring Items
    case 'ADD_RECURRING':
      return { ...state, recurringItems: [{ ...action.payload, id: generateId(), isActive: true }, ...state.recurringItems] };
    case 'UPDATE_RECURRING':
      return { ...state, recurringItems: state.recurringItems.map((r) => r.id === action.payload.id ? keepOwnMissed(action.payload) : r) };
    case 'DELETE_RECURRING':
      return { ...state, recurringItems: state.recurringItems.filter((r) => r.id !== action.id) };
    // Checking a recurring item as paid logs it as a transaction for that
    // due date and rolls nextDate forward to the following occurrence —
    // so it behaves like the payment actually happened, not just a tick.
    case 'MARK_RECURRING_PAID': {
      const item = state.recurringItems.find((r) => r.id === action.id);
      if (!item) return state;
      // A bill paying several debts logs its part for each (utils/billDebts.js).
      let debts = state.debts;
      const logged = [];
      // Pay that changes each time: the amount you got (utils/comingIn.js), on the day you say.
      const income = item.type === 'income';
      const got = income && parseFloat(action.amount) > 0 ? { ...item, amount: toCents(action.amount) } : item;
      const date = income && action.date ? action.date : item.nextDate;
      for (const t of recurringPaymentTxns(got, date, generateId, state.debts)) {
        const res = applyPayment(debts, t);
        debts = res.debts;
        logged.push(income && date !== item.nextDate ? { ...res.txn, recurringDue: item.nextDate } : res.txn);
      }
      // A payday logged late (or several behind): the next one is the first after today.
      let next = nextOccurrence(item);
      if (income) for (let i = 0; i < 400 && next <= todayISO(); i++) next = nextOccurrence({ ...item, nextDate: next });
      return {
        ...state,
        debts,
        recurringItems: state.recurringItems.map((r) =>
          r.id === action.id ? { ...r, nextDate: next } : r
        ),
        transactions: [...logged, ...state.transactions],
      };
    }
    // A bill behind on payments (utils/missedBills.js): as: 'debt' puts what's owed on its
    // catch-up debt, 'paid' logs each missed due date, 'skip' moves on without logging. The
    // person chose it on the card; nothing here runs on its own.
    case 'SETTLE_MISSED_BILL': {
      const res = settleMissedBill(state, action.id, action.as, { today: action.today || new Date(), newId: generateId, applyPayment });
      if (!res) return state;
      const { debtChanged, ...rest } = res;
      // A paid-off catch-up debt that's owed again: the payoff plan starts over from today.
      return { ...state, ...rest, ...(debtChanged ? { debtPlan: null } : {}) };
    }

    // A month missed from before the app was counting: one more on the catch-up debt.
    case 'ADD_MISSED_MONTH': {
      const res = addMissedMonth(state, action.id, action.date, { today: action.today || new Date() });
      return res ? { ...state, ...res, debtPlan: null } : state;
    }

    // A bank payment that didn't match its bill's amount: you said it's right, fix the bill, or not
    // this bill (utils/recurringLink.js).
    case 'RESOLVE_RECURRING_CHECK': {
      const res = resolveRecurringCheck(state, action.id, action.as);
      return res ? { ...state, ...res } : state;
    }

    // Savings Goals
    case 'ADD_SAVINGS_GOAL':
      return { ...state, savingsGoals: [{ ...action.payload, id: generateId() }, ...state.savingsGoals] };
    case 'UPDATE_SAVINGS_GOAL':
      return { ...state, savingsGoals: state.savingsGoals.map((g) => g.id === action.payload.id ? action.payload : g) };
    case 'DELETE_SAVINGS_GOAL':
      return { ...state, savingsGoals: state.savingsGoals.filter((g) => g.id !== action.id) };
    case 'CONTRIBUTE_SAVINGS': {
      const goal = state.savingsGoals.find((g) => g.id === action.goalId);
      if (!goal) return state;
      const current = goal.currentAmount || 0;
      const amount = toCents(Math.min(action.amount, Math.max(0, goal.targetAmount - current)));
      if (amount <= 0) return state;
      return {
        ...state,
        savingsGoals: state.savingsGoals.map((g) =>
          g.id === action.goalId ? { ...g, currentAmount: toCents(current + amount) } : g
        ),
        transactions: [
          { id: generateId(), type: 'expense', name: `Savings: ${action.goalName}`, amount, date: todayISO(), category: 'Savings', notes: '' },
          ...state.transactions,
        ],
      };
    }

    // Planned expenses (utils/freedom.js → plannedExpenses)
    case 'ADD_PLANNED':
      return { ...state, plannedExpenses: [{ ...action.payload, id: generateId(), createdAt: todayISO() }, ...state.plannedExpenses] };
    case 'UPDATE_PLANNED':
      return { ...state, plannedExpenses: state.plannedExpenses.map((p) => (p.id === action.payload.id ? { ...p, ...action.payload } : p)) };
    case 'DELETE_PLANNED':
      return { ...state, plannedExpenses: state.plannedExpenses.filter((p) => p.id !== action.id) };
    // Put money aside for one: it leaves what you have (like a savings goal) and counts toward it.
    case 'SET_ASIDE_PLANNED': {
      const item = state.plannedExpenses.find((p) => p.id === action.id);
      const amount = toCents(action.amount);
      if (!item || amount <= 0) return state;
      return {
        ...state,
        plannedExpenses: state.plannedExpenses.map((p) => (p.id === action.id ? { ...p, saved: toCents((p.saved || 0) + amount) } : p)),
        transactions: [
          { id: generateId(), type: 'expense', name: `Set aside: ${item.name}`, amount, date: action.date || todayISO(), category: 'Savings', notes: '', plannedId: item.id, plannedKind: 'set-aside' },
          ...state.transactions,
        ],
      };
    }
    // Paid for it. What was set aside pays first; only the rest comes out of what you have now,
    // so nothing is counted twice. Without `log`, it's just marked done (paid some other way).
    case 'PAY_PLANNED': {
      const item = state.plannedExpenses.find((p) => p.id === action.id);
      const cost = toCents(action.amount);
      if (!item || item.doneAt || !(cost > 0)) return state;
      const saved = toCents(item.saved || 0);
      const fromNow = toCents(Math.max(0, cost - saved));
      const date = action.date || todayISO();
      const done = { ...item, doneAt: date, paid: cost, usedSaved: toCents(Math.min(saved, cost)), leftOver: toCents(Math.max(0, saved - cost)) };
      const txn = action.log !== false && fromNow > 0 ? {
        id: generateId(), type: 'expense', name: item.name, amount: fromNow, date, category: action.category || item.category || 'Other',
        notes: saved > 0 ? `${cost.toFixed(2)} in all; ${Math.min(saved, cost).toFixed(2)} came from what you set aside` : '',
        plannedId: item.id, plannedKind: 'paid',
      } : null;
      return {
        ...state,
        plannedExpenses: state.plannedExpenses.map((p) => (p.id === action.id ? done : p)),
        transactions: txn ? [txn, ...state.transactions] : state.transactions,
      };
    }
    // Back on the list (it didn't happen after all, or was marked done by mistake).
    case 'REOPEN_PLANNED':
      return {
        ...state,
        plannedExpenses: state.plannedExpenses.map((p) => {
          if (p.id !== action.id) return p;
          const { doneAt, paid, usedSaved, leftOver, ...rest } = p; // eslint-disable-line no-unused-vars
          return rest;
        }),
      };

    // Money put by for a later bill (utils/billAside.js): a note only, so nothing is logged.
    case 'ADD_BILL_ASIDE': {
      const amount = toCents(action.amount);
      if (!action.billId || !action.due || !(amount > 0)) return state;
      return { ...state, billAsides: [...(state.billAsides || []), { id: generateId(), billId: action.billId, amount, due: action.due, date: todayISO() }] };
    }
    case 'REMOVE_BILL_ASIDE':
      return { ...state, billAsides: (state.billAsides || []).filter((a) => a.id !== action.id) };

    // Cash and pockets (utils/pockets.js). Moving money isn't spending, so nothing is logged.
    case 'SET_CASH':
    case 'ADD_POCKET':
    case 'UPDATE_POCKET':
    case 'MOVE_POCKET':
    case 'DELETE_POCKET':
    case 'POCKET_NOT_USED':
      return pocketReducer(state, action, { newId: generateId, today: todayISO() });

    // Debts
    // `paidByRecurringId` (from the debt form): the recurring payment that pays this debt, or ''
    // for none. Stored on the recurring item (debtId), not on the debt.
    // The answer to "Did you pay this?" (utils/payCheck.js).
    case 'CONFIRM_DEBT_DUE': {
      const { debtId, due, answer, amount } = action;
      const debt = state.debts.find((d) => d.id === debtId);
      if (!debt) return state;
      const mark = answer === 'missed' ? { missedDue: debt.missedDue || due } : { payConfirmed: due };
      const marked = { ...state, debts: state.debts.map((d) => (d.id === debtId ? { ...d, ...mark } : d)) };
      // A missed date keeps the oldest one, so this newer answer needs remembering too.
      if (answer === 'missed') marked.debts = marked.debts.map((d) => (d.id === debtId ? { ...d, payConfirmed: due } : d));
      if (answer !== 'log') return marked;
      return reducer(marked, {
        type: 'ADD_TRANSACTION',
        payload: { name: `Debt Payment: ${debt.name}`, type: 'expense', category: 'Debt Payment', amount, date: due, debtId },
      });
    }

    case 'ADD_DEBT': {
      const { paidByRecurringId, ...payload } = action.payload;
      const bal = parseFloat(payload.balance) || 0;
      const id = generateId();
      const next = { ...state, debts: [...state.debts, { createdAt: todayISO(), ...payload, id, originalBalance: bal }] };
      return paidByRecurringId ? { ...next, recurringItems: setBillDebt(state.recurringItems, { recurringId: paidByRecurringId, debtId: id, onlyFor: id }) } : next;
    }
    // Move a debt up or down the list (the list order is the "Your order" strategy).
    case 'MOVE_DEBT': {
      const from = state.debts.findIndex((d) => d.id === action.id);
      const to = from + (action.dir === 'up' ? -1 : 1);
      if (from < 0 || to < 0 || to >= state.debts.length) return state;
      const debts = [...state.debts];
      [debts[from], debts[to]] = [debts[to], debts[from]];
      return { ...state, debts };
    }
    case 'UPDATE_DEBT': {
      const { paidByRecurringId, ...payload } = action.payload;
      const debts = state.debts.map((d) => d.id === payload.id ? keepKlarnaEdits(d, payload, state.transactions) : d);
      if (paidByRecurringId === undefined) return { ...state, debts };
      const recurringItems = paidByRecurringId
        ? setBillDebt(state.recurringItems, { recurringId: paidByRecurringId, debtId: payload.id, onlyFor: payload.id })
        : state.recurringItems.map((r) => (billDebtIds(r).includes(payload.id) ? { ...r, ...debtLinkFields(billDebtIds(r).filter((id) => id !== payload.id)) } : r));
      return { ...state, debts, recurringItems };
    }
    case 'DELETE_DEBT':
      // Its payments stay in Activity; they just stop pointing at a debt that's gone.
      return {
        ...state,
        debts: state.debts.filter((d) => d.id !== action.id),
        transactions: unlinkDebt(state.transactions, action.id),
        recurringItems: state.recurringItems.map((r) => {
          if (!billDebtIds(r).includes(action.id) && r.catchUpDebtId !== action.id) return r;
          const next = { ...r };
          if (billDebtIds(r).includes(action.id)) Object.assign(next, debtLinkFields(billDebtIds(r).filter((id) => id !== action.id)));
          if (r.catchUpDebtId === action.id) delete next.catchUpDebtId;
          return next;
        }),
      };
    case 'MAKE_DEBT_PAYMENT': {
      const { debtId, debtName, amount, date, notes } = action;
      const { debts, txn } = applyPayment(state.debts, {
        id: generateId(),
        type: 'expense',
        name: `Debt Payment: ${debtName}`,
        amount,
        date: date || todayISO(),
        category: 'Debt Payment',
        notes: notes || '',
        debtId,
      });
      return { ...state, debts, transactions: [txn, ...state.transactions] };
    }

    // Budget Categories
    case 'UPDATE_BUDGET_CATEGORY':
      return {
        ...state,
        budgetCategories: state.budgetCategories.map((c) =>
          c.name === action.payload.name ? { ...c, limit: action.payload.limit } : c
        ),
      };

    // Several limits at once, e.g. confirmed suggestions: { limits: { [name]: amount } }
    case 'SET_BUDGET_LIMITS': {
      const limits = action.payload?.limits || {};
      return {
        ...state,
        budgetCategories: state.budgetCategories.map((c) =>
          Object.prototype.hasOwnProperty.call(limits, c.name) ? { ...c, limit: Math.max(0, parseFloat(limits[c.name]) || 0) } : c
        ),
      };
    }

    // Bank connections (Plaid)
    case 'BANK_LINK_ADDED': {
      if (state.bankLinks.some((l) => l.itemId === action.itemId)) return state;
      return {
        ...state,
        bankLinks: [...state.bankLinks, {
          itemId: action.itemId, institution: action.institution || 'Bank', accounts: [],
          cursor: '', lastSync: null, status: 'ok', error: null, ignoredAccounts: [],
          // SimpleFIN Bridge links: one link can cover several banks.
          ...(action.provider === 'simplefin' ? { provider: 'simplefin', linkId: action.linkId, accounts: action.accounts || [] } : {}),
          ...(action.provider === 'teller' ? { provider: 'teller', linkId: action.linkId, enrollmentId: action.enrollmentId } : {}),
        }],
      };
    }
    // A one-off re-read of a bank's history that only fills in details on existing transactions.
    case 'BANK_DETAILS_APPLIED': {
      const next = applyBankDetails(state, action);
      if (!action.done) return next;
      return {
        ...next,
        bankLinks: next.bankLinks.map((l) => (l.itemId === action.itemId ? { ...l, detailsVersion: action.done } : l)),
      };
    }
    case 'BANK_SYNC_APPLIED': {
      let next = applyBankSync(state, action, generateId);
      if (next === state) return state;
      // New bank debt payments: link each to its debt, and take it off debts whose balance
      // isn't already coming from the bank.
      const before = new Set(state.transactions.map((t) => t.id));
      let linkedDebts = next.debts;
      const linkedTxns = next.transactions.map((t) => {
        if (before.has(t.id) || !isDebtPayment(t) || t.debtId !== undefined || !matchDebt(t, linkedDebts)) return t;
        const r = applyPayment(linkedDebts, t);
        linkedDebts = r.debts;
        return r.txn;
      });
      // Klarna plans pick up their new charges in stampedReducer (refreshDerived).
      return { ...next, debts: linkedDebts, transactions: linkedTxns };
    }
    // Apple Pay taps from the iPhone Shortcut (utils/walletTaps.js). Purchases, so no debt math.
    case 'WALLET_TAPS_APPLIED':
      return applyWalletTaps(state, action.taps, generateId).state;
    case 'BANK_LINK_STATUS':
      return {
        ...state,
        bankLinks: state.bankLinks.map((l) => l.itemId === action.itemId
          ? { ...l, status: action.status, error: action.error ?? null, ...(action.status === 'ok' ? { lastSync: null } : {}) }
          : l),
      };
    case 'BANK_LINK_REMOVED': {
      const link = state.bankLinks.find((l) => l.itemId === action.itemId);
      const ids = new Set((link?.accounts || []).map((a) => a.id));
      return {
        ...state,
        bankLinks: state.bankLinks.filter((l) => l.itemId !== action.itemId),
        // Keep the debts and past transactions; they just stop updating.
        debts: state.debts.map((d) => (ids.has(d.bankAccountId) ? { ...d, bankAccountId: undefined } : d)),
      };
    }
    case 'IGNORE_BANK_ACCOUNT':
      return {
        ...state,
        bankLinks: state.bankLinks.map((l) => l.itemId === action.itemId
          ? { ...l, ignoredAccounts: [...(l.ignoredAccounts || []), action.accountId] }
          : l),
      };

    // Bank deposits: ask before counting them as income (for people paid mostly in cash)
    case 'SET_INCOME_REVIEW': {
      const settings = { ...state.settings, reviewBankIncome: action.on };
      if (action.on) {
        // Bank income already counted moves to the review list.
        const moving = state.transactions.filter(isReviewableIncome);
        if (!moving.length) return { ...state, settings };
        const ids = new Set(moving.map((t) => t.id));
        return {
          ...state,
          settings,
          transactions: state.transactions.filter((t) => !ids.has(t.id)),
          bankInbox: [...moving, ...state.bankInbox],
        };
      }
      // Turning it off counts anything still waiting, as before.
      return { ...state, settings, transactions: [...state.bankInbox, ...state.transactions], bankInbox: [] };
    }
    case 'APPROVE_INCOME': {
      const item = state.bankInbox.find((t) => t.id === action.id);
      if (!item) return state;
      return {
        ...state,
        bankInbox: state.bankInbox.filter((t) => t.id !== action.id),
        transactions: [{ ...item, category: action.category || item.category, approved: true }, ...state.transactions],
      };
    }
    case 'IGNORE_INCOME': {
      const item = state.bankInbox.find((t) => t.id === action.id);
      if (!item) return state;
      const ignored = [item.bankTxnId, ...(state.settings.ignoredBankTxns || [])].slice(0, 1000);
      return {
        ...state,
        bankInbox: state.bankInbox.filter((t) => t.id !== action.id),
        settings: { ...state.settings, ignoredBankTxns: ignored },
      };
    }

    // Many deposits at once: action.decision is 'income' (with action.category) or 'skip'.
    case 'REVIEW_INCOME_BULK': {
      const ids = new Set(action.ids);
      const chosen = state.bankInbox.filter((t) => ids.has(t.id));
      if (!chosen.length) return state;
      const bankInbox = state.bankInbox.filter((t) => !ids.has(t.id));
      if (action.decision === 'income') {
        const approved = chosen.map((t) => ({ ...t, category: action.category || t.category, approved: true }));
        return { ...state, bankInbox, transactions: [...approved, ...state.transactions] };
      }
      const ignored = [...chosen.map((t) => t.bankTxnId), ...(state.settings.ignoredBankTxns || [])].slice(0, 1000);
      return { ...state, bankInbox, settings: { ...state.settings, ignoredBankTxns: ignored } };
    }

    // Duplicates (see utils/cleanup.js)
    case 'MERGE_DUPLICATE': {
      const transactions = mergeDuplicate(state.transactions, action.group);
      // A dropped copy of a debt payment gives back what it took off the debt, unless the
      // kept copy hadn't been applied (then the kept copy takes over that effect).
      const kept = new Map(transactions.map((t) => [t.id, t]));
      const dropped = state.transactions.filter((t) => !kept.has(t.id) && t.debtApplied > 0);
      let debts = state.debts;
      let next = transactions;
      for (const t of dropped) {
        const keeper = transactions.find((k) => action.group.items.some((i) => i.id === k.id));
        if (keeper && keeper.debtId === t.debtId && !(keeper.debtApplied > 0)) {
          next = next.map((k) => (k.id === keeper.id ? { ...k, debtApplied: t.debtApplied } : k));
        } else {
          debts = reversePayment(debts, t);
        }
      }
      return { ...state, debts, transactions: next };
    }
    // Cash or bank (see utils/incomeSource.js). A deposit that looks like cash you already logged:
    // 'same' leaves the deposit out of income (kept in Activity), 'different' counts both.
    case 'SAME_MONEY': {
      const { bankId, cashId, same } = action;
      return {
        ...state,
        transactions: state.transactions.map((t) => {
          if (t.id !== bankId) return t;
          const { sameAsIncomeId, notSameIncome, ...rest } = t; // eslint-disable-line no-unused-vars
          if (same === null) return rest; // undo: back to "not answered"
          return same ? { ...rest, sameAsIncomeId: cashId } : { ...rest, notSameIncome: true };
        }),
      };
    }
    // Say cash or bank for many income entries at once (older ones that don't say yet).
    case 'SET_INCOME_SOURCE': {
      const ids = new Set(action.ids || []);
      if (!ids.size || (action.source !== 'cash' && action.source !== 'bank')) return state;
      return {
        ...state,
        transactions: state.transactions.map((t) => (ids.has(t.id) && t.type === 'income' ? { ...t, incomeSource: action.source } : t)),
      };
    }

    case 'KEEP_DUPLICATE':
      return {
        ...state,
        settings: { ...state.settings, keptDuplicates: [action.key, ...(state.settings.keptDuplicates || [])].slice(0, 500) },
      };

    // AI coach result (cached so it isn't re-requested on every visit)
    case 'SET_AI_COACH':
      return { ...state, aiCoach: action.payload };

    // Settings
    case 'UPDATE_SETTINGS':
      return { ...state, settings: { ...state.settings, ...action.payload } };

    // Hydrate from storage
    case 'HYDRATE': {
      const data = sanitize(action.payload);
      // Older data: link past debt payments to their debts, and add budget categories that
      // didn't exist yet (Debt Payment, Savings). Nothing is removed.
      const saved = data.budgetCategories.length ? data.budgetCategories : INITIAL_STATE.budgetCategories;
      const names = new Set(saved.map((c) => c.name));
      const budgetCategories = [...saved, ...INITIAL_STATE.budgetCategories.filter((c) => !names.has(c.name))];
      // A bill never keeps paying its own missed payments, also before the first change is saved
      // (connected apps read and log against this).
      return unlinkOwnCatchUp(linkExistingPayments({
        ...INITIAL_STATE,
        ...data,
        settings: { ...INITIAL_STATE.settings, ...data.settings },
        budgetCategories,
      }));
    }

    // Another device's changes merged with this one's (see utils/syncMerge.js). Stamped as a new
    // change, so the merged copy is saved.
    case 'MERGE_REMOTE':
      return reducer(state, { type: 'HYDRATE', payload: action.payload });

    // A backup restored or imported: it replaces everything.
    // Undo for a delete: put back the parts it touched (hooks/useUndo.js).
    case 'RESTORE_SLICES':
      return { ...state, ...action.slices };

    case 'REPLACE_ALL':
      return reducer(INITIAL_STATE, { type: 'HYDRATE', payload: action.payload });

    case 'IMPORT_TRANSACTIONS': {
      // Imported history is linked to debts but doesn't move balances (they already include it).
      // A CSV is a bank statement, so its income is bank deposits (see utils/incomeSource.js).
      const imported = action.payload.map((t) => applyPayment(state.debts, {
        ...t,
        importedFrom: 'csv',
        ...(t.type === 'income' ? { incomeSource: t.incomeSource || 'bank' } : {}),
        id: generateId(),
        category: t.category || 'Other',
        notes: t.notes || '',
      }, { apply: false }).txn);
      return { ...state, transactions: [...imported, ...state.transactions] };
    }

    // The app was opened or came back to the front: nothing to change here, but stampedReducer
    // brings everything worked out from the data up to date (refreshDerived).
    case 'REFRESH':
      return state;

    // Start comparing progress against a fresh plan from today's debts and monthly amount.
    case 'RESET_DEBT_PLAN':
      return { ...state, debtPlan: makeDebtPlan(state) };

    // Delete that can be undone (the Claude connector): it leaves Activity and its debt like a
    // normal delete, and is kept in deletedTransactions until it's restored.
    case 'SOFT_DELETE_TRANSACTION': {
      const old = state.transactions.find((t) => t.id === action.id);
      if (!old) return state;
      const gone = reducer(state, { type: 'DELETE_TRANSACTION', id: action.id });
      return { ...gone, deletedTransactions: [{ ...old, deletedAt: action.at }, ...(state.deletedTransactions || [])] };
    }
    case 'RESTORE_TRANSACTION': {
      const old = (state.deletedTransactions || []).find((t) => t.id === action.id);
      if (!old) return state;
      // Its recurring bill got its due date back when it was deleted, so it's matched again.
      const { deletedAt, recurringId, recurringDue, ...txn } = old; // eslint-disable-line no-unused-vars
      // A payment that had moved its debt's balance moves it again.
      const { debts, txn: back } = applyPayment(state.debts, txn, { apply: old.debtApplied > 0 });
      return {
        ...state,
        debts,
        transactions: [back, ...state.transactions],
        deletedTransactions: state.deletedTransactions.filter((t) => t.id !== action.id),
      };
    }

    // Money between you and friends (utils/friendDebts.js).
    case 'ADD_FRIEND_DEBT':
      return { ...state, friendDebts: [newFriendDebt(action.payload, action.id || generateId(), action.at), ...(state.friendDebts || [])] };
    case 'UPDATE_FRIEND_DEBT':
      return {
        ...state,
        friendDebts: (state.friendDebts || []).map((d) => (d.id === action.id ? editFriendDebt(d, action.changes, action.at) : d)),
      };
    case 'FRIEND_DEBT_PAYMENT':
      return {
        ...state,
        friendDebts: (state.friendDebts || []).map((d) => {
          if (d.id !== action.id) return d;
          const res = addFriendPayment(d, action.payment, action.paymentId || generateId(), action.at);
          return res.debt || d;
        }),
      };

    // Money you expect that isn't a paycheck (utils/comingIn.js). Never counted until it comes in.
    case 'ADD_EXPECTED':
      return { ...state, expectedIncome: [{ ...action.payload, id: action.id || generateId(), createdAt: action.payload?.createdAt || todayISO() }, ...(state.expectedIncome || [])] };
    case 'UPDATE_EXPECTED':
      return { ...state, expectedIncome: (state.expectedIncome || []).map((e) => (e.id === action.payload.id ? { ...e, ...action.payload } : e)) };
    case 'DELETE_EXPECTED':
      return { ...state, expectedIncome: (state.expectedIncome || []).filter((e) => e.id !== action.id) };
    // It came in: `txnId` links an income entry already logged; otherwise it's logged now with
    // the amount you got.
    case 'RECEIVE_EXPECTED': {
      const e = (state.expectedIncome || []).find((x) => x.id === action.id);
      if (!e || e.receivedAt) return state;
      const date = action.date || todayISO();
      const linked = action.txnId ? state.transactions.find((t) => t.id === action.txnId) : null;
      const amount = toCents(linked ? linked.amount : action.amount ?? e.amount);
      if (!linked && !(amount > 0)) return state;
      const txn = linked ? { ...linked, expectedId: e.id } : {
        id: generateId(), type: 'income', name: e.name, amount, date, category: action.category || e.category || 'Other', notes: '',
        expectedId: e.id, ...(action.incomeSource ? { incomeSource: action.incomeSource } : {}),
      };
      return {
        ...state,
        expectedIncome: state.expectedIncome.map((x) => (x.id === e.id ? { ...x, receivedAt: linked ? linked.date : date, received: amount, txnId: txn.id } : x)),
        transactions: linked ? state.transactions.map((t) => (t.id === txn.id ? txn : t)) : [txn, ...state.transactions],
      };
    }
    // "That's not it": this income entry isn't the expected money.
    case 'NOT_EXPECTED':
      return { ...state, expectedIncome: (state.expectedIncome || []).map((e) => (e.id === action.id ? { ...e, notIds: [...(e.notIds || []), action.txnId] } : e)) };

    case 'RESET':
      return INITIAL_STATE;

    default:
      return state;
  }
}

// Every user change gets a timestamp so local and cloud copies can be reconciled (see
// utils/syncMerge.js), and keeps the debt history and plan up to date (utils/debtProgress.js).
export function stampedReducer(state, action) {
  const changed = reducer(state, action);
  if (action.type === 'HYDRATE') return changed;
  // A bill just paid from its pocket takes the money out of it (utils/pockets.js).
  const next = drawFromPockets(state, refreshDerived(changed), action);
  if (next === state) return state;
  return { ...next, updatedAt: Date.now() };
}

/**
 * Everything worked out from the data, kept current after every change and each time the app
 * opens: Klarna plans linked to their payments and balances, this month's debt history, and a
 * payoff plan that covers the debts you have now. Returns the same state when nothing changes.
 */
export function refreshDerived(state, today = new Date()) {
  // Recurring bills that pay a debt, and payments that paid a recurring bill (utils/recurringLink.js).
  let next = linkRecurringPayments(syncBillAmounts(linkRecurringToDebts(state)));
  // Paydays set to "Log it for me" logged, "Just show it" moved on to the next date (utils/comingIn.js).
  next = rollPaydays(next, today);
  next = linkKlarnaPayments(next);
  next = refreshKlarnaBalances(next, todayISO());
  next = recordDebtHistory(next, today);
  return syncDebtPlan(next, today);
}
