import { useCallback, useEffect, useRef } from 'react';
import { useFinance } from '../context/FinanceContext.jsx';
import { applyWalletTaps } from '../utils/walletTaps.js';
import { fmt } from '../utils/formatters.js';
import { notify } from '../lib/notify.js';
import { track } from '../lib/usage.js';

const EVERY_MS = 60 * 1000; // at most this often when the app comes back to the front
const OPEN_MS = 5 * 60 * 1000; // while it stays on screen (each check is a request against the free plan)

/** The app's side of /api/mail. Returns the JSON (with `error` when refused), or null offline. */
export async function mailApi(body) {
  try {
    const res = await fetch('/api/mail', body
      ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }
      : { headers: { Accept: 'application/json' } });
    return await res.json();
  } catch {
    return null;
  }
}

/**
 * While an inbox is connected (settings.emailAlerts.on), look for new bank alerts when the app
 * opens, when it comes back to the front and every 5 minutes it stays there.
 */
export function useEmailAlerts() {
  const { state, dispatch, synced } = useFinance();
  const on = Boolean(state.settings?.emailAlerts?.on);
  const stateRef = useRef(state);
  stateRef.current = state;
  const last = useRef(0);
  const running = useRef(false);

  const pull = useCallback(async () => {
    if (running.current) return;
    running.current = true;
    last.current = Date.now();
    try {
      const items = ((await mailApi({ action: 'sync' }))?.items || []).map((i) => ({ ...i, source: 'email' }));
      if (!items.length) return;
      const { added, ids } = applyWalletTaps(stateRef.current, items, () => 'preview');
      dispatch({ type: 'WALLET_TAPS_APPLIED', taps: items });
      if (ids.length) await mailApi({ action: 'claim', ids });
      if (added) {
        track('email:alert');
        const one = items.length === 1 ? items[0] : null;
        notify({
          id: 'email-alerts',
          title: added === 1 ? 'Added from your email' : `${added} added from your email`,
          text: one ? `${fmt.currencyExact(one.amount)} · ${one.merchant}` : undefined,
        });
      }
    } finally {
      running.current = false;
    }
  }, [dispatch]);

  useEffect(() => {
    if (!synced || !on) return undefined;
    pull();
    const check = () => {
      if (document.visibilityState === 'visible' && Date.now() - last.current > EVERY_MS) pull();
    };
    document.addEventListener('visibilitychange', check);
    const timer = setInterval(check, OPEN_MS);
    return () => { document.removeEventListener('visibilitychange', check); clearInterval(timer); };
  }, [synced, on, pull]);
}
