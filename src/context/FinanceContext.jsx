import { isSpending } from '../utils/spending.js';
import { saveFile } from '../lib/saveFile.js';
import { confirmSheet } from '../lib/confirm.js';
import { notify } from '../lib/notify.js';
import { createContext, useContext, useReducer, useEffect, useCallback, useMemo, useRef, useState } from 'react';
import { todayISO } from '../utils/formatters.js';
import { useStorage } from '../hooks/useStorage.js';
import { useAuth } from '../hooks/useAuth.jsx';
import { useReminders } from '../hooks/useReminders.js';
import { countedIncome } from '../utils/incomeSource.js';
import { mergeStates } from '../utils/syncMerge.js';
import { RETRY_STATUSES, RETRY_EVERY_MS } from '../utils/syncStatus.js';

import { INITIAL_STATE, reducer, stampedReducer, refreshDerived } from './financeState.js';

export { reducer, refreshDerived };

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

  /**
   * Stop (or go on) sending and fetching while this account is being combined with another or
   * split off again, so this screen's copy can't land on top of the result.
   */
  const holdSaves = useCallback((on) => {
    clearTimeout(saveTimer.current);
    syncedRef.current = !on;
  }, []);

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
    saveFile(blob, `financeos-backup-${todayISO()}.json`);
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
    saveFile(blob, `financeos-transactions-${todayISO()}.csv`);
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
      reader.onload = async (ev) => {
        try {
          const parsed = JSON.parse(ev.target.result);
          const { exportedAt, version, ...data } = parsed; // eslint-disable-line no-unused-vars
          const when = exportedAt ? ` from ${new Date(exportedAt).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })}` : '';
          const yes = await confirmSheet({
            message: `Replace all your data with this backup${when}? What you have now is kept in Settings → Backups for 30 days.`,
            confirmLabel: 'Replace my data',
            destructive: true,
          });
          if (!yes) return;
          replaceAll(data);
        } catch {
          notify({ id: 'import', tone: 'error', title: 'That file didn’t open', text: 'Choose a FinanceOS .json backup.' });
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
      exportData, exportTransactionsCSV, importData, resetAll, replaceAll, retrySave, holdSaves,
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
        .filter(isSpending)
        .reduce((s, t) => s + (t.amount || 0), 0),
    [getMonthTransactions]
  );

  const totalSaved = state.savingsGoals.reduce((s, g) => s + (g.currentAmount || 0), 0);
  const totalDebt = state.debts.reduce((s, d) => s + (parseFloat(d.balance) || 0), 0);

  return { getMonthTransactions, getMonthIncome, getMonthExpenses, totalSaved, totalDebt };
}
