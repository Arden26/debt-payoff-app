import { createContext, useContext, useReducer, useEffect, useCallback, useMemo, useRef, useState } from 'react';
import { generateId, todayISO, nextOccurrence } from '../utils/formatters.js';
import { DEFAULT_BUDGET_CATEGORIES } from '../utils/categoryConfig.js';
import { useStorage } from '../hooks/useStorage.js';
import { useAuth } from '../hooks/useAuth.jsx';
import { useReminders } from '../hooks/useReminders.js';
import { STRATEGIES } from '../utils/debtCalc.js';
import { applyBankSync, applyBankDetails } from '../utils/bankSync.js';
import { linkKlarnaPayments, refreshKlarnaBalances, keepKlarnaEdits } from '../utils/klarna.js';
import { mergeDuplicate, isReviewableIncome } from '../utils/cleanup.js';
import { countedIncome } from '../utils/incomeSource.js';
import { mergeStates } from '../utils/syncMerge.js';
import { recordDebtHistory, syncDebtPlan, makeDebtPlan } from '../utils/debtProgress.js';
import { recurringPaymentTxn, settleMissedBill } from '../utils/missedBills.js';
import { applyPayment, reversePayment, linkExistingPayments, unlinkDebt, matchDebt, isDebtPayment } from '../utils/debtLink.js';
import { RETRY_STATUSES, RETRY_EVERY_MS } from '../utils/syncStatus.js';

// ─── Initial State ────────────────────────────────────────────────────────────

const INITIAL_STATE = {
  transactions: [],       // { id, type, name, amount, date, category, notes, debtId?, debtApplied?, incomeSource? ('cash' | 'bank') }
  recurringItems: [],     // { id, name, amount, frequency, nextDate, category, type, color, isActive }
  savingsGoals: [],       // { id, name, targetAmount, currentAmount, deadline, color, icon }
  plannedExpenses: [],    // { id, name, low, high, urgency, date?, how ('save'|'cash'), saved, perPaycheck?, category, notes, doneAt?, paid? } (utils/freedom.js)
  debts: [],              // { id, name, balance, apr, minPayment, dueDay, bankAccountId?, klarnaKey? }
  bankLinks: [],          // { itemId, institution, accounts, cursor, lastSync, status, health?, provider? } — Plaid / SimpleFIN connections (no tokens)
  bankInbox: [],          // bank deposits waiting to be confirmed as income (settings.reviewBankIncome)
  budgetCategories: DEFAULT_BUDGET_CATEGORIES,
  aiCoach: null,          // { key, at, data } — last AI coach result, synced so every device shares it
  debtHistory: [],        // { month, at, total, byDebt } — each month's latest balances (utils/debtProgress.js)
  debtPlan: null,         // what the payoff plan expected when it started (utils/debtProgress.js)
  settings: {
    extraDebtPayment: 0,
    debtStrategy: STRATEGIES.AVALANCHE,
    currency: 'USD',
    notificationsEnabled: false,
    reminderDaysBefore: 3,
    aiEnabled: false,     // AI features are opt-in (summaries are sent to Cloudflare Workers AI)
    incomeMode: 'mixed',  // main income: 'cash' | 'bank' | 'mixed' (see utils/incomeSource.js)
  },
};

// ─── Reducer ──────────────────────────────────────────────────────────────────

const ARRAY_KEYS = ['transactions', 'recurringItems', 'savingsGoals', 'plannedExpenses', 'debts', 'budgetCategories', 'bankLinks', 'bankInbox', 'debtHistory'];
const toCents = (n) => Math.round((Number(n) || 0) * 100) / 100;

// Imported backups and cloud rows are untrusted: a non-array here would crash every view.
function sanitize(payload) {
  const src = payload && typeof payload === 'object' && !Array.isArray(payload) ? payload : {};
  const out = { ...src };
  for (const key of ARRAY_KEYS) {
    out[key] = Array.isArray(src[key]) ? src[key].filter((x) => x && typeof x === 'object') : INITIAL_STATE[key];
  }
  out.settings = src.settings && typeof src.settings === 'object' ? src.settings : {};
  return out;
}

export function reducer(state, action) {
  switch (action.type) {
    // Transactions
    case 'ADD_TRANSACTION': {
      // A debt payment is linked to its debt and taken off the balance (see utils/debtLink.js).
      const { debts, txn } = applyPayment(state.debts, { ...action.payload, id: generateId() });
      return { ...state, debts, transactions: [txn, ...state.transactions] };
    }
    case 'UPDATE_TRANSACTION': {
      const old = state.transactions.find((t) => t.id === action.payload.id);
      if (!old) return state;
      // Remember that the person re-categorised a bank transaction, so syncs and
      // future bank imports of the same merchant use their choice.
      const edited = old.source === 'bank' && action.payload.category !== old.category;
      const payload = edited ? { ...action.payload, categoryEdited: true } : action.payload;
      // Put the old payment back on its debt, then apply the edited one.
      // A payment that was linked without moving the balance (history, bank-tracked debts)
      // keeps it that way while it stays on the same debt. Linking it to a debt is a choice
      // the person makes now, so then it comes off the balance.
      const sameDebt = Boolean(old.debtId) && old.debtId === payload.debtId;
      const { debts, txn } = applyPayment(reversePayment(state.debts, old), payload, {
        apply: !(sameDebt && !(old.debtApplied > 0)),
      });
      return { ...state, debts, transactions: state.transactions.map((t) => (t.id === txn.id ? txn : t)) };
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
        transactions: state.transactions.filter((t) => t.id !== action.id),
        ...(aside ? {
          plannedExpenses: state.plannedExpenses.map((p) => (p.id === aside ? { ...p, saved: toCents(Math.max(0, (p.saved || 0) - (old.amount || 0))) } : p)),
        } : {}),
      };
    }

    // Recurring Items
    case 'ADD_RECURRING':
      return { ...state, recurringItems: [{ ...action.payload, id: generateId(), isActive: true }, ...state.recurringItems] };
    case 'UPDATE_RECURRING':
      return { ...state, recurringItems: state.recurringItems.map((r) => r.id === action.payload.id ? action.payload : r) };
    case 'DELETE_RECURRING':
      return { ...state, recurringItems: state.recurringItems.filter((r) => r.id !== action.id) };
    // Checking a recurring item as paid logs it as a transaction for that
    // due date and rolls nextDate forward to the following occurrence —
    // so it behaves like the payment actually happened, not just a tick.
    case 'MARK_RECURRING_PAID': {
      const item = state.recurringItems.find((r) => r.id === action.id);
      if (!item) return state;
      const { debts, txn } = applyPayment(state.debts, recurringPaymentTxn(item, item.nextDate, generateId()));
      return {
        ...state,
        debts,
        recurringItems: state.recurringItems.map((r) =>
          r.id === action.id ? { ...r, nextDate: nextOccurrence(r) } : r
        ),
        transactions: [txn, ...state.transactions],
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

    // Debts
    case 'ADD_DEBT': {
      const bal = parseFloat(action.payload.balance) || 0;
      return { ...state, debts: [...state.debts, { ...action.payload, id: generateId(), originalBalance: bal }] };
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
    case 'UPDATE_DEBT':
      return { ...state, debts: state.debts.map((d) => d.id === action.payload.id ? keepKlarnaEdits(d, action.payload, state.transactions) : d) };
    case 'DELETE_DEBT':
      // Its payments stay in Activity; they just stop pointing at a debt that's gone.
      return {
        ...state,
        debts: state.debts.filter((d) => d.id !== action.id),
        transactions: unlinkDebt(state.transactions, action.id),
        recurringItems: state.recurringItems.map((r) => {
          if (r.debtId !== action.id && r.catchUpDebtId !== action.id) return r;
          const next = { ...r };
          if (r.debtId === action.id) next.debtId = undefined;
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
      return linkExistingPayments({
        ...INITIAL_STATE,
        ...data,
        settings: { ...INITIAL_STATE.settings, ...data.settings },
        budgetCategories,
      });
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

    case 'RESET':
      return INITIAL_STATE;

    default:
      return state;
  }
}

// Every user change gets a timestamp so local and cloud copies can be reconciled (see
// utils/syncMerge.js), and keeps the debt history and plan up to date (utils/debtProgress.js).
function stampedReducer(state, action) {
  const changed = reducer(state, action);
  if (action.type === 'HYDRATE') return changed;
  const next = refreshDerived(changed);
  if (next === state) return state;
  return { ...next, updatedAt: Date.now() };
}

/**
 * Everything worked out from the data, kept current after every change and each time the app
 * opens: Klarna plans linked to their payments and balances, this month's debt history, and a
 * payoff plan that covers the debts you have now. Returns the same state when nothing changes.
 */
export function refreshDerived(state, today = new Date()) {
  let next = linkKlarnaPayments(state);
  next = refreshKlarnaBalances(next, todayISO());
  next = recordDebtHistory(next, today);
  return syncDebtPlan(next, today);
}

// ─── Context ──────────────────────────────────────────────────────────────────

const FinanceContext = createContext(null);

export function FinanceProvider({ children }) {
  const [state, dispatch] = useReducer(stampedReducer, INITIAL_STATE);
  const { account, expired } = useAuth();
  const { saveLocal, saveRemote, load, fetchFromDB, loadBase, saveBase, clear, dbStatus, sessionId } = useStorage(account?.sessionId, expired);
  const stateRef = useRef(state);
  stateRef.current = state;
  const saveTimer = useRef(null);
  // The last copy this device knows the cloud has. Changes since then are this device's own,
  // and a save only replaces that exact copy (see utils/syncMerge.js, functions/api/save.js).
  const baseRef = useRef(null);
  const saving = useRef(false);
  const saveAgain = useRef(false);
  const backupNext = useRef(false); // the next save replaces everything: back up first
  const syncedRef = useRef(false);
  const [ready, setReady] = useState(false);
  const [synced, setSynced] = useState(false);
  const [savedAt, setSavedAt] = useState(null);

  const setBase = useCallback((data) => {
    baseRef.current = data;
    saveBase(data);
    setSavedAt(data?.updatedAt ?? null);
  }, [saveBase]);

  /**
   * The other device's copy arrived. With no changes here since the last save, take it as is.
   * Otherwise keep both sides' changes.
   */
  const takeRemote = useCallback((remote) => {
    const base = baseRef.current;
    const current = stateRef.current;
    const localEdits = Boolean(current.updatedAt) && current.updatedAt !== base?.updatedAt;
    setBase(remote);
    if (!localEdits) dispatch({ type: 'HYDRATE', payload: remote });
    else dispatch({ type: 'MERGE_REMOTE', payload: mergeStates(base, current, remote) });
  }, [setBase]);

  /** Save the latest state to the cloud, one save at a time. */
  const pushRemote = useCallback(async ({ keepalive = false } = {}) => {
    if (!syncedRef.current) return;
    if (saving.current && !keepalive) { saveAgain.current = true; return; }
    const snapshot = stateRef.current;
    const base = baseRef.current;
    if (!snapshot.updatedAt || snapshot.updatedAt === base?.updatedAt) return; // nothing new
    saving.current = true;
    const backupFirst = backupNext.current;
    const res = await saveRemote(snapshot, base ? base.updatedAt ?? null : null, { keepalive, backupFirst });
    saving.current = false;
    if (res.ok) {
      if (backupFirst) backupNext.current = false;
      // Only move the base forward; a slower, older save must not move it back.
      if (!baseRef.current || (baseRef.current.updatedAt || 0) <= snapshot.updatedAt) setBase(snapshot);
    } else if (res.conflict && res.data) {
      takeRemote(res.data); // the merge is a new change, so it's saved again right after
    }
    if (saveAgain.current) {
      saveAgain.current = false;
      pushRemote();
    }
  }, [saveRemote, setBase, takeRemote]);

  // Runs on launch and whenever the signed-in account changes:
  // 1. Show the local cache immediately (only if it belongs to this account)
  // 2. Fetch the cloud copy. If only one side changed, use it; if both did, merge them.
  //    Saves wait until this settles.
  useEffect(() => {
    if (!sessionId) return; // not signed in — the sign-in screen handles this
    let cancelled = false;
    clearTimeout(saveTimer.current);
    syncedRef.current = false;
    setSynced(false);

    // HYDRATE (not RESET) so the empty state isn't stamped as a newer edit than the cloud copy.
    dispatch({ type: 'HYDRATE', payload: load() || {} });
    const storedBase = loadBase();
    baseRef.current = storedBase;
    setSavedAt(storedBase?.updatedAt ?? null);
    setReady(true);

    fetchFromDB().then(({ ok, data }) => {
      if (cancelled) return;
      const localAt = stateRef.current.updatedAt || 0;
      if (ok && data) {
        const base = baseRef.current;
        if (base) {
          if (data.updatedAt !== base.updatedAt) takeRemote(data);
        } else if ((data.updatedAt || 0) >= localAt) {
          // First run with change tracking: same as before, the newer copy wins.
          setBase(data);
          dispatch({ type: 'HYDRATE', payload: data });
        } else {
          // This device's copy is newer: it replaces the cloud's, as before.
          setBase(data);
        }
      }
      syncedRef.current = true;
      setSynced(true);
    });
    return () => { cancelled = true; };
  }, [sessionId]); // eslint-disable-line react-hooks/exhaustive-deps

  /** Pick up what other devices saved since. Runs whenever the app comes back to the front. */
  const refresh = useCallback(async () => {
    if (!syncedRef.current || saving.current) return;
    const { ok, data } = await fetchFromDB();
    if (!ok || !data || saving.current) return;
    if (data.updatedAt === baseRef.current?.updatedAt) return; // nothing new
    if (data.updatedAt === stateRef.current.updatedAt) { setBase(data); return; }
    takeRemote(data);
  }, [fetchFromDB, setBase, takeRemote]);

  // Each time the app is opened or comes back to the front, bring the suggestions and anything
  // worked out from the data (Klarna payments, the payoff plan) up to date with the latest copy.
  useEffect(() => {
    if (!synced) return;
    dispatch({ type: 'REFRESH' });
    const onVisible = () => {
      if (document.visibilityState === 'visible') refresh().finally(() => dispatch({ type: 'REFRESH' }));
    };
    document.addEventListener('visibilitychange', onVisible);
    window.addEventListener('focus', onVisible);
    return () => {
      document.removeEventListener('visibilitychange', onVisible);
      window.removeEventListener('focus', onVisible);
    };
  }, [synced, refresh]);

  // Fire local/OS reminder notifications for due bills, debts, and savings
  // deadlines once data has loaded (and again on focus — see the hook).
  useReminders(state, ready);

  // localStorage is written immediately; the cloud save is debounced.
  useEffect(() => {
    if (!ready) return;
    saveLocal(state);
    if (!synced) return;
    clearTimeout(saveTimer.current);
    saveTimer.current = setTimeout(() => pushRemote(), 400);
  }, [state, ready, synced]); // eslint-disable-line react-hooks/exhaustive-deps

  // A save that failed (no connection, or the server is down) is retried on its own: every
  // RETRY_EVERY_MS while changes are waiting, and as soon as the device is back online.
  const waiting = Boolean(state.updatedAt) && state.updatedAt !== savedAt;
  useEffect(() => {
    if (!synced || !waiting || !RETRY_STATUSES.includes(dbStatus)) return undefined;
    const retry = () => pushRemote();
    const t = setInterval(retry, RETRY_EVERY_MS);
    window.addEventListener('online', retry);
    return () => { clearInterval(t); window.removeEventListener('online', retry); };
  }, [synced, waiting, dbStatus, pushRemote]);

  // Installed PWAs are often closed or backgrounded within the debounce window — flush then.
  useEffect(() => {
    const flush = () => {
      clearTimeout(saveTimer.current);
      pushRemote({ keepalive: true });
    };
    const onVisibility = () => { if (document.visibilityState === 'hidden') flush(); };
    window.addEventListener('pagehide', flush);
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      window.removeEventListener('pagehide', flush);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [pushRemote]);

  // Local development only: lets a browser test drive two devices against one fake cloud.
  if (import.meta.env?.DEV && typeof window !== 'undefined') {
    window.__financeDispatch = dispatch;
    window.__financeState = () => stateRef.current;
  }

  /** Retry a save that didn't go through (the "not saved" banner's button). */
  const retrySave = useCallback(() => pushRemote(), [pushRemote]);

  /** Replace everything with `data` (a backup), keeping a cloud copy of what's there now. */
  const replaceAll = useCallback((data) => {
    backupNext.current = true;
    dispatch({ type: 'REPLACE_ALL', payload: data });
  }, []);

  /** Download all data as a JSON backup file */
  const exportData = useCallback(() => {
    const blob = new Blob(
      [JSON.stringify({ ...state, exportedAt: new Date().toISOString(), version: 1 }, null, 2)],
      { type: 'application/json' }
    );
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `financeos-backup-${todayISO()}.json`;
    a.click();
    URL.revokeObjectURL(url);
  }, [state]);

  /** Export transactions as a CSV file */
  const exportTransactionsCSV = useCallback(() => {
    const sorted = [...state.transactions].sort((a, b) => (a.date < b.date ? 1 : -1));
    const header = ['Date', 'Name', 'Type', 'Amount', 'Category', 'Notes'];
    const escape = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
    const rows = sorted.map((t) => [
      escape(t.date ?? ''),
      escape(t.name ?? ''),
      escape(t.type ?? ''),
      escape(t.amount ?? ''),
      escape(t.category ?? ''),
      escape(t.notes ?? ''),
    ].join(','));
    const csv = [header.join(','), ...rows].join('\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `financeos-transactions-${todayISO()}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  }, [state.transactions]);

  /** Import data from a JSON backup file (prompts file picker) */
  const importData = useCallback(() => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = '.json,application/json';
    input.onchange = (e) => {
      const file = e.target.files?.[0];
      if (!file) return;
      const reader = new FileReader();
      reader.onload = (ev) => {
        try {
          const parsed = JSON.parse(ev.target.result);
          const { exportedAt, version, ...data } = parsed; // eslint-disable-line no-unused-vars
          const when = exportedAt ? ` from ${new Date(exportedAt).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })}` : '';
          if (!window.confirm(`Replace all your data with this backup${when}? What you have now is kept in Settings → Backups for 30 days.`)) return;
          replaceAll(data);
        } catch {
          alert('Invalid backup file. Please select a valid FinanceOS .json backup.');
        }
      };
      reader.readAsText(file);
    };
    input.click();
  }, [replaceAll]);

  /** Wipe all local data */
  const resetAll = useCallback(() => {
    clear(); // the cloud copy is replaced on the next save (baseRef stays, so it isn't merged back)
    backupNext.current = true;
    dispatch({ type: 'RESET' });
  }, [clear]);

  return (
    <FinanceContext.Provider value={{
      state, dispatch,
      exportData, exportTransactionsCSV, importData, resetAll, replaceAll, retrySave,
      dbStatus, sessionId, synced,
      // True while this device has changes the cloud doesn't have yet.
      unsaved: waiting,
    }}>
      {children}
    </FinanceContext.Provider>
  );
}

// ─── Hooks ────────────────────────────────────────────────────────────────────

export function useFinance() {
  const ctx = useContext(FinanceContext);
  if (!ctx) throw new Error('useFinance must be used within FinanceProvider');
  return ctx;
}

/** Derived selectors */
export function useSelectors() {
  const { state } = useFinance();

  const getMonthTransactions = useCallback(
    (yearMonth) => state.transactions.filter((t) => t.date?.startsWith(yearMonth)),
    [state.transactions]
  );

  // Only income that counts under Settings → Main income (cash, bank or both).
  const counted = useMemo(() => countedIncome(state.transactions, state.settings), [state.transactions, state.settings]);
  const getMonthIncome = useCallback(
    (yearMonth) =>
      counted
        .filter((t) => t.date?.startsWith(yearMonth))
        .reduce((s, t) => s + (t.amount || 0), 0),
    [counted]
  );

  const getMonthExpenses = useCallback(
    (yearMonth) =>
      getMonthTransactions(yearMonth)
        .filter((t) => t.type === 'expense')
        .reduce((s, t) => s + (t.amount || 0), 0),
    [getMonthTransactions]
  );

  const totalSaved = state.savingsGoals.reduce((s, g) => s + (g.currentAmount || 0), 0);
  const totalDebt = state.debts.reduce((s, d) => s + (parseFloat(d.balance) || 0), 0);

  return { getMonthTransactions, getMonthIncome, getMonthExpenses, totalSaved, totalDebt };
}
