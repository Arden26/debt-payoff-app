import { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { useFinance } from '../context/FinanceContext.jsx';
import { useAuth } from './useAuth.jsx';
import { linkNeedsSync, LIABILITIES_EVERY_MS, BANK_DETAILS_VERSION } from '../utils/bankSync.js';
import { track } from '../lib/usage.js';

/**
 * Bank connections through Plaid Link. The Link window is Plaid's own (loaded from Plaid's CDN,
 * as Plaid requires); bank logins happen there or on the bank's site, never in this app.
 */

const LINK_SCRIPT = 'https://cdn.plaid.com/link/v2/stable/link-initialize.js';
const PENDING_KEY = 'financeos_plaid_pending'; // link token kept across a bank's OAuth redirect
const OAUTH_PATH = '/plaid-oauth';
const MAX_ROUNDS = 6; // sync pages per bank per run (each round is up to 4,000 changes)

let scriptPromise = null;
function loadPlaid() {
  if (window.Plaid) return Promise.resolve(window.Plaid);
  if (!scriptPromise) {
    scriptPromise = new Promise((resolve, reject) => {
      const s = document.createElement('script');
      s.src = LINK_SCRIPT;
      s.async = true;
      s.onload = () => (window.Plaid ? resolve(window.Plaid) : reject(new Error('Plaid failed to load')));
      s.onerror = () => { scriptPromise = null; reject(new Error('offline')); };
      document.head.appendChild(s);
    });
  }
  return scriptPromise;
}

const MESSAGES = {
  not_configured: 'Bank connections aren’t set up on the server yet.',
  plaid_not_allowed: 'Direct bank connections aren’t available on this account. Import a CSV from your bank instead.',
  item_limit: 'You’ve reached the 10-bank limit of the free Plaid plan.',
  offline: 'Can’t reach Plaid. Check your connection and try again.',
  busy: 'Plaid is busy. Try again in a minute.',
};

const BankContext = createContext(null);

export function BankProvider({ children }) {
  const { state, dispatch, synced } = useFinance();
  const { expired, canConnectBanks } = useAuth();
  const stateRef = useRef(state);
  stateRef.current = state;
  const running = useRef(new Set());
  const [busy, setBusy] = useState({}); // { [itemId | 'connect']: true }
  const [error, setError] = useState(null);

  const mark = (key, on) => setBusy((b) => {
    const next = { ...b };
    if (on) next[key] = true; else delete next[key];
    return next;
  });

  const api = useCallback(async (action, extra = {}) => {
    let res;
    try {
      res = await fetch('/api/plaid', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action, ...extra }),
      });
    } catch {
      return { ok: false, status: 0, data: { error: 'offline' } };
    }
    if (res.status === 401) expired();
    let data = {};
    try { data = await res.json(); } catch { /* empty */ }
    return { ok: res.ok, status: res.status, data };
  }, [expired]);

  /** Pull new transactions for one bank, page by page, applying each page as it arrives. */
  const syncOne = useCallback(async (itemId) => {
    if (running.current.has(itemId)) return;
    running.current.add(itemId);
    mark(itemId, true);
    try {
      // A bank connected a moment ago may not have reached stateRef yet; it starts from scratch.
      const link = stateRef.current.bankLinks.find((l) => l.itemId === itemId) || { cursor: '' };
      let cursor = link.cursor || '';
      const wantLiabilities = !link.lastLiabilities || Date.now() - link.lastLiabilities > LIABILITIES_EVERY_MS;
      let liabilitiesAsked = false;
      let waits = 0;
      for (let round = 0; round < MAX_ROUNDS; round++) {
        const askLiabilities = wantLiabilities && !liabilitiesAsked;
        const { ok, status, data } = await api('sync', { itemId, cursor, liabilities: askLiabilities });
        if (status === 202) {
          // A just-connected bank: Plaid needs a few seconds to fetch history. Wait a little.
          if (++waits > 4) break;
          await new Promise((r) => setTimeout(r, 3000));
          round--;
          continue;
        }
        if (askLiabilities) liabilitiesAsked = true;
        if (!ok) {
          if (data.error === 'relink') {
            dispatch({ type: 'BANK_LINK_STATUS', itemId, status: 'relink', error: data.message || 'Log in to your bank again to keep syncing.' });
          } else if (data.error === 'unknown_item') {
            dispatch({ type: 'BANK_LINK_STATUS', itemId, status: 'gone', error: 'This connection no longer exists. Remove it and connect again.' });
          } else {
            dispatch({ type: 'BANK_LINK_STATUS', itemId, status: 'error', error: data.message || MESSAGES[data.error] || 'Sync failed. It’ll retry later.' });
          }
          return;
        }
        dispatch({ type: 'BANK_SYNC_APPLIED', itemId, result: data, at: Date.now() });
        cursor = data.nextCursor;
        if (!data.hasMore) break;
      }
      // Transactions imported before the app kept bank details (merchant, location, how it was
      // paid…): read the history once more from the start and fill those in. Nothing else changes.
      await new Promise((r) => setTimeout(r, 0)); // let the last page reach state
      const after = stateRef.current.bankLinks.find((l) => l.itemId === itemId);
      if (after?.lastSync && (after.detailsVersion || 0) < BANK_DETAILS_VERSION) {
        let from = '';
        for (let round = 0; round < MAX_ROUNDS; round++) {
          const { ok, data } = await api('sync', { itemId, cursor: from });
          if (!ok) return; // try again on the next sync
          const done = !data.hasMore || round === MAX_ROUNDS - 1;
          dispatch({ type: 'BANK_DETAILS_APPLIED', itemId, result: data, done: done ? BANK_DETAILS_VERSION : 0 });
          if (done) break;
          from = data.nextCursor;
        }
      }
    } finally {
      running.current.delete(itemId);
      mark(itemId, false);
    }
  }, [api, dispatch]);

  const syncAll = useCallback(async ({ force = false } = {}) => {
    if (!canConnectBanks) return; // the server would refuse; don't ask Plaid on every visit
    const links = stateRef.current.bankLinks.filter((l) => force ? l.status !== 'relink' : linkNeedsSync(l));
    if (links.length) track('bank:sync');
    for (const l of links) await syncOne(l.itemId); // one at a time: gentle on Plaid's rate limits
  }, [syncOne, canConnectBanks]);

  /** Open Plaid Link. mode 'connect' adds a bank; 'reconnect' repairs an existing one. */
  const openLink = useCallback(async ({ linkToken, itemId, receivedRedirectUri }) => {
    const Plaid = await loadPlaid();
    return new Promise((resolve) => {
      const handler = Plaid.create({
        token: linkToken,
        receivedRedirectUri,
        onSuccess: async (publicToken, metadata) => {
          try { localStorage.removeItem(PENDING_KEY); } catch { /* ignore */ }
          if (itemId) {
            dispatch({ type: 'BANK_LINK_STATUS', itemId, status: 'ok' });
            await syncOne(itemId);
            resolve(true);
            return;
          }
          const { ok, data } = await api('exchange', { publicToken, institution: metadata?.institution?.name });
          if (!ok) { setError(MESSAGES[data.error] || 'Couldn’t finish connecting. Please try again.'); resolve(false); return; }
          dispatch({ type: 'BANK_LINK_ADDED', itemId: data.itemId, institution: data.institution });
          // Let the new link reach state before syncing it.
          setTimeout(() => syncOne(data.itemId), 0);
          resolve(true);
        },
        onExit: (err) => {
          try { localStorage.removeItem(PENDING_KEY); } catch { /* ignore */ }
          if (err?.display_message) setError(err.display_message);
          handler.destroy?.();
          resolve(false);
        },
      });
      handler.open();
    });
  }, [api, dispatch, syncOne]);

  const startLink = useCallback(async (itemId) => {
    const key = itemId || 'connect';
    setError(null);
    mark(key, true);
    try {
      const { ok, data } = await api('link_token', itemId ? { itemId } : {});
      if (!ok) { setError(MESSAGES[data.error] || 'Couldn’t start the bank connection.'); return false; }
      try { localStorage.setItem(PENDING_KEY, JSON.stringify({ linkToken: data.linkToken, itemId: itemId || null })); } catch { /* ignore */ }
      return await openLink({ linkToken: data.linkToken, itemId });
    } catch {
      setError(MESSAGES.offline);
      return false;
    } finally {
      mark(key, false);
    }
  }, [api, openLink]);

  const connect = useCallback(() => startLink(null), [startLink]);
  const reconnect = useCallback((itemId) => startLink(itemId), [startLink]);

  const remove = useCallback(async (itemId) => {
    mark(itemId, true);
    const { ok, data } = await api('remove', { itemId });
    mark(itemId, false);
    if (!ok && data.error !== 'unknown_item') { setError(MESSAGES[data.error] || 'Couldn’t disconnect. Try again.'); return false; }
    dispatch({ type: 'BANK_LINK_REMOVED', itemId });
    return true;
  }, [api, dispatch]);

  // Coming back from a bank's own login page (OAuth): finish the Link session Plaid started.
  useEffect(() => {
    if (window.location.pathname !== OAUTH_PATH) return;
    const received = window.location.href;
    window.history.replaceState(null, '', '/#/settings');
    let pending = null;
    try { pending = JSON.parse(localStorage.getItem(PENDING_KEY) || 'null'); } catch { /* ignore */ }
    if (!pending?.linkToken || !received.includes('oauth_state_id')) return;
    openLink({ linkToken: pending.linkToken, itemId: pending.itemId, receivedRedirectUri: received })
      .catch(() => setError(MESSAGES.offline));
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // Keep things fresh: every time the app opens, and whenever it comes back to the front after a
  // few minutes away, so suggestions (debts, Klarna plans, categories, limits) use the newest data.
  useEffect(() => {
    if (!synced) return;
    syncAll({ force: true });
    const onVisible = () => { if (document.visibilityState === 'visible') syncAll(); };
    document.addEventListener('visibilitychange', onVisible);
    return () => document.removeEventListener('visibilitychange', onVisible);
  }, [synced, syncAll]);

  return (
    <BankContext.Provider value={{ canConnect: canConnectBanks, connect, reconnect, remove, syncAll, syncOne, busy, error, clearError: () => setError(null) }}>
      {children}
    </BankContext.Provider>
  );
}

export function useBank() {
  const ctx = useContext(BankContext);
  if (!ctx) throw new Error('useBank must be used within BankProvider');
  return ctx;
}
