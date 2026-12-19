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
const TELLER_SCRIPT = 'https://cdn.teller.io/connect/connect.js';
const PENDING_KEY = 'financeos_plaid_pending'; // link token kept across a bank's OAuth redirect
const OAUTH_PATH = '/plaid-oauth';
const MAX_ROUNDS = 6; // sync pages per bank per run (each round is up to 4,000 changes)
const BALANCES_EVERY_MS = 2 * 60 * 60 * 1000; // live balances from the bank
const REFRESH_EVERY_MS = 4 * 60 * 60 * 1000; // ask Plaid to check the bank now (on Sync now)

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

let tellerPromise = null;
function loadTeller() {
  if (window.TellerConnect) return Promise.resolve(window.TellerConnect);
  if (!tellerPromise) {
    tellerPromise = new Promise((resolve, reject) => {
      const s = document.createElement('script');
      s.src = TELLER_SCRIPT;
      s.onload = () => (window.TellerConnect ? resolve(window.TellerConnect) : reject(new Error('Teller failed to load')));
      s.onerror = () => { tellerPromise = null; reject(new Error('offline')); };
      document.body.appendChild(s);
    });
  }
  return tellerPromise;
}

const MESSAGES = {
  not_configured: 'Bank connections aren’t set up on the server yet.',
  plaid_not_allowed: 'Direct bank connections aren’t available on this account. Import a CSV from your bank instead.',
  item_limit: 'You’ve reached the 10-bank limit of the free Plaid plan.',
  offline: 'Can’t reach Plaid. Check your connection and try again.',
  busy: 'Plaid is busy. Try again in a minute.',
  // SimpleFIN Bridge
  bad_token: 'That doesn’t look like a SimpleFIN setup token. Copy the whole token from SimpleFIN Bridge and paste it again.',
  token_used: 'That setup token was already used. Make a new one in SimpleFIN Bridge (Apps → New connection) and paste it here.',
  link_limit: 'You already have SimpleFIN connected. Add more banks inside SimpleFIN Bridge instead.',
  payment_required: 'Your SimpleFIN Bridge subscription has ended. Renew it at bridge.simplefin.org to keep syncing.',
  access_revoked: 'SimpleFIN access was turned off. Make a new setup token in SimpleFIN Bridge and connect again.',
  bridge_error: 'SimpleFIN Bridge didn’t answer. It’ll retry later.',
  // Teller
  teller: 'Your bank didn’t answer through Teller. It’ll retry later.',
  teller_full: 'All the free bank connections are used up, so new banks can’t be connected right now. Import a CSV instead.'
};

const BankContext = createContext(null);

export function BankProvider({ children }) {
  const { state, dispatch, synced } = useFinance();
  const { expired, canConnectBanks, tellerReady } = useAuth();
  // Free-tier slots left: { plaid: {cap, used, remaining}, teller: {..., applicationId, environment} }
  const [limits, setLimits] = useState({});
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

  const api = useCallback(async (action, extra = {}, path = '/api/plaid') => {
    let res;
    try {
      res = await fetch(path, {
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

  /** SimpleFIN Bridge: one call brings every bank on the link (the server keeps it within quota). */
  const syncSimplefin = useCallback(async (link, force) => {
    const { ok, data } = await api('sync', { linkId: link.linkId, force: Boolean(force) }, '/api/simplefin');
    if (ok && data.skipped) return;
    if (!ok) {
      const { itemId } = link;
      if (data.error === 'payment_required' || data.error === 'access_revoked') {
        dispatch({ type: 'BANK_LINK_STATUS', itemId, status: 'relink', error: MESSAGES[data.error] });
      } else if (data.error === 'unknown_item') {
        dispatch({ type: 'BANK_LINK_STATUS', itemId, status: 'gone', error: 'This connection no longer exists. Remove it and connect again.' });
      } else {
        dispatch({ type: 'BANK_LINK_STATUS', itemId, status: 'error', error: MESSAGES[data.error] || 'Sync failed. It’ll retry later.' });
      }
      return;
    }
    dispatch({ type: 'BANK_SYNC_APPLIED', itemId: link.itemId, result: data, at: Date.now() });
  }, [api, dispatch]);

  /** Teller: one call brings every account on the enrollment since the last good sync. */
  const syncTeller = useCallback(async (link) => {
    const { ok, data } = await api('sync', { linkId: link.linkId }, '/api/teller');
    if (!ok) {
      const { itemId } = link;
      if (data.error === 'relink') {
        dispatch({ type: 'BANK_LINK_STATUS', itemId, status: 'relink', error: `Log in to ${link.institution || 'your bank'} again to keep syncing.` });
      } else if (data.error === 'unknown_item') {
        dispatch({ type: 'BANK_LINK_STATUS', itemId, status: 'gone', error: 'This connection no longer exists. Remove it and connect again.' });
      } else {
        dispatch({ type: 'BANK_LINK_STATUS', itemId, status: 'error', error: MESSAGES[data.error] || 'Sync failed. It’ll retry later.' });
      }
      return;
    }
    dispatch({ type: 'BANK_SYNC_APPLIED', itemId: link.itemId, result: data, at: Date.now() });
  }, [api, dispatch]);

  /** Pull new transactions for one bank, page by page, applying each page as it arrives. */
  const syncOne = useCallback(async (itemId, { force = true, link: added = null } = {}) => {
    if (running.current.has(itemId)) return;
    // A bank connected a moment ago may not have reached stateRef yet (Safari can run the sync
    // before React re-renders), so the caller hands over the new link: without it a SimpleFIN or
    // Teller bank's first sync went to Plaid and brought nothing in.
    const known = (provider) => stateRef.current.bankLinks.find((l) => l.itemId === itemId && l.provider === provider)
      || (added?.itemId === itemId && added.provider === provider ? added : null);
    const tlLink = known('teller');
    if (tlLink) {
      running.current.add(itemId);
      mark(itemId, true);
      try { await syncTeller(tlLink); } finally { running.current.delete(itemId); mark(itemId, false); }
      return;
    }
    const sfLink = known('simplefin');
    if (sfLink) {
      running.current.add(itemId);
      mark(itemId, true);
      try { await syncSimplefin(sfLink, force); } finally { running.current.delete(itemId); mark(itemId, false); }
      return;
    }
    running.current.add(itemId);
    mark(itemId, true);
    try {
      // A bank connected a moment ago may not have reached stateRef yet; it starts from scratch.
      const link = stateRef.current.bankLinks.find((l) => l.itemId === itemId) || { cursor: '' };
      let cursor = link.cursor || '';
      const wantLiabilities = !link.lastLiabilities || Date.now() - link.lastLiabilities > LIABILITIES_EVERY_MS;
      let liabilitiesAsked = false;
      // Live balances every couple of hours; on Sync now, also ask Plaid to check the bank now.
      const now = Date.now();
      let extras = {
        balances: Boolean(link.lastSync) && (!link.lastBalances || now - link.lastBalances > BALANCES_EVERY_MS),
        refresh: force && Boolean(link.lastSync) && (!link.lastRefresh || now - link.lastRefresh > REFRESH_EVERY_MS),
      };
      let waits = 0;
      for (let round = 0; round < MAX_ROUNDS; round++) {
        const askLiabilities = wantLiabilities && !liabilitiesAsked;
        const { ok, status, data } = await api('sync', { itemId, cursor, liabilities: askLiabilities, ...extras });
        extras = {};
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
      let after = stateRef.current.bankLinks.find((l) => l.itemId === itemId);
      // Banks connected before pending charges counted: bring in the ones still pending, once.
      if (after?.lastSync && !after.pendingAware) {
        let from = '';
        for (let round = 0; round < MAX_ROUNDS; round++) {
          const { ok, data } = await api('sync', { itemId, cursor: from });
          if (!ok) break; // try again on the next sync
          const done = !data.hasMore || round === MAX_ROUNDS - 1;
          dispatch({
            type: 'BANK_SYNC_APPLIED', itemId, at: after.lastSync,
            result: { added: data.added, modified: [], removed: [], accounts: [], nextCursor: undefined, pendingOnly: true, pendingAware: done, health: after.health },
          });
          if (done) break;
          from = data.nextCursor;
        }
        await new Promise((r) => setTimeout(r, 0));
        after = stateRef.current.bankLinks.find((l) => l.itemId === itemId);
      }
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
  }, [api, dispatch, syncSimplefin, syncTeller]);

  const syncAll = useCallback(async ({ force = false, manual = false } = {}) => {
    const links = stateRef.current.bankLinks.filter((l) =>
      // Plaid only for accounts allowed to use it (the server would refuse); Teller and SimpleFIN for anyone.
      (l.provider === 'simplefin' || (l.provider === 'teller' && tellerReady) || (!l.provider && canConnectBanks))
      // SimpleFIN is called on its own schedule even when the app opens (24 calls a day at most).
      && (force && (l.provider !== 'simplefin' || manual) ? l.status !== 'relink' : linkNeedsSync(l)));
    if (links.length) track('bank:sync');
    for (const l of links) await syncOne(l.itemId, { force: manual }); // one at a time: gentle on rate limits
  }, [syncOne, canConnectBanks, tellerReady]);

  /** How many free bank connections are left on Plaid and Teller (each counts every one ever made). */
  const refreshLimits = useCallback(async () => {
    const next = {};
    if (tellerReady) {
      const { ok, data } = await api('config', {}, '/api/teller');
      if (ok) next.teller = data;
    }
    if (canConnectBanks) {
      const { ok, data } = await api('config', {});
      if (ok) next.plaid = data;
    }
    setLimits(next);
    return next;
  }, [api, tellerReady, canConnectBanks]);

  useEffect(() => { if (synced) refreshLimits(); }, [synced, refreshLimits]);

  /** Open Teller Connect: add a bank, or (with a link) log in to it again. */
  const openTeller = useCallback(async (link = null) => {
    const key = link?.itemId || 'teller';
    setError(null);
    mark(key, true);
    try {
      const cfg = limits.teller?.applicationId ? limits.teller : (await refreshLimits()).teller;
      if (!cfg?.applicationId) { setError(MESSAGES.not_configured); return false; }
      if (!link && cfg.remaining === 0) { setError(MESSAGES.teller_full); return false; }
      const TellerConnect = await loadTeller();
      return await new Promise((resolve) => {
        const connect = TellerConnect.setup({
          applicationId: cfg.applicationId,
          environment: cfg.environment,
          products: ['transactions', 'balance'],
          ...(link?.enrollmentId ? { enrollmentId: link.enrollmentId } : {}),
          onSuccess: async (enrollment) => {
            if (link) {
              dispatch({ type: 'BANK_LINK_STATUS', itemId: link.itemId, status: 'ok' });
              await syncOne(link.itemId);
              resolve(true);
              return;
            }
            const { ok, data } = await api('save', {
              accessToken: enrollment.accessToken,
              enrollmentId: enrollment.enrollment?.id,
              institution: enrollment.enrollment?.institution?.name,
            }, '/api/teller');
            refreshLimits();
            if (!ok) { setError(MESSAGES[data.error] || 'Couldn’t finish connecting. Please try again.'); resolve(false); return; }
            const itemId = `tl_${data.linkId}`;
            const added = { itemId, provider: 'teller', linkId: data.linkId, enrollmentId: data.enrollmentId, institution: data.institution || 'Bank' };
            dispatch({ type: 'BANK_LINK_ADDED', ...added });
            setTimeout(() => syncOne(itemId, { link: added }), 0);
            track('bank:teller');
            resolve(true);
          },
          onExit: () => resolve(false),
        });
        connect.open();
      });
    } catch {
      setError(MESSAGES.offline.replace('Plaid', 'the bank service'));
      return false;
    } finally {
      mark(key, false);
    }
  }, [api, dispatch, syncOne, limits.teller, refreshLimits]);

  /** Connect SimpleFIN Bridge with the one-time setup token the person copied from the Bridge. */
  const connectSimplefin = useCallback(async (setupToken) => {
    setError(null);
    mark('simplefin', true);
    try {
      const { ok, data } = await api('connect', { setupToken: String(setupToken || '').trim() }, '/api/simplefin');
      if (!ok) { setError(MESSAGES[data.error] || 'Couldn’t connect SimpleFIN. Please try again.'); return false; }
      const itemId = `sf_${data.linkId}`;
      const names = data.institutions?.length ? data.institutions.join(', ') : 'your banks';
      const added = { itemId, provider: 'simplefin', linkId: data.linkId, institution: `SimpleFIN · ${names}`, accounts: data.accounts || [] };
      dispatch({ type: 'BANK_LINK_ADDED', ...added });
      setTimeout(() => syncOne(itemId, { force: false, link: added }), 0);
      track('bank:simplefin');
      return true;
    } finally {
      mark('simplefin', false);
    }
  }, [api, dispatch, syncOne]);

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

  const connect = useCallback(async () => {
    const ok = await startLink(null);
    refreshLimits();
    return ok;
  }, [startLink, refreshLimits]);
  const connectTeller = useCallback(() => openTeller(null), [openTeller]);
  const reconnect = useCallback((itemId) => {
    const link = stateRef.current.bankLinks.find((l) => l.itemId === itemId);
    return link?.provider === 'teller' ? openTeller(link) : startLink(itemId);
  }, [startLink, openTeller]);

  const remove = useCallback(async (itemId) => {
    mark(itemId, true);
    const link = stateRef.current.bankLinks.find((l) => l.itemId === itemId);
    const { ok, data } = link?.provider === 'simplefin' || link?.provider === 'teller'
      ? await api('remove', { linkId: link.linkId }, `/api/${link.provider}`)
      : await api('remove', { itemId });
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
    <BankContext.Provider value={{ canConnect: canConnectBanks, tellerReady, limits, connect, connectTeller, connectSimplefin, reconnect, remove, syncAll, syncOne, busy, error, clearError: () => setError(null) }}>
      {children}
    </BankContext.Provider>
  );
}

export function useBank() {
  const ctx = useContext(BankContext);
  if (!ctx) throw new Error('useBank must be used within BankProvider');
  return ctx;
}
