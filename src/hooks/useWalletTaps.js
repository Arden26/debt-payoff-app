import { useCallback, useEffect, useRef } from 'react';
import { useFinance } from '../context/FinanceContext.jsx';
import { applyWalletTaps } from '../utils/walletTaps.js';
import { fmt } from '../utils/formatters.js';
import { notify } from '../lib/notify.js';
import { track } from '../lib/usage.js';

const EVERY_MS = 20 * 1000; // at most this often when the app comes back to the front

/** The app's side of /api/wallet. Returns the parsed JSON, or null when offline or refused. */
export async function walletApi(body) {
  try {
    const res = await fetch('/api/wallet', body
      ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }
      : { headers: { Accept: 'application/json' } });
    if (!res.ok) return null;
    return await res.json();
  } catch {
    return null;
  }
}

/**
 * Apple Pay taps logged by the iPhone Shortcut wait on the server until the app opens. While taps
 * are on (settings.walletTaps.on), bring them in every time the app opens or comes back to the
 * front, add them as expenses and claim them so no other device adds them again.
 */
export function useWalletTaps() {
  const { state, dispatch, synced } = useFinance();
  const on = Boolean(state.settings?.walletTaps?.on);
  const stateRef = useRef(state);
  stateRef.current = state;
  const last = useRef(0);
  const running = useRef(false);

  const pull = useCallback(async () => {
    if (running.current) return;
    running.current = true;
    last.current = Date.now();
    try {
      const data = await walletApi();
      const taps = data?.taps || [];
      if (!taps.length) return;
      const { added, ids } = applyWalletTaps(stateRef.current, taps, () => 'preview');
      dispatch({ type: 'WALLET_TAPS_APPLIED', taps });
      if (ids.length) await walletApi({ action: 'claim', ids });
      if (added) {
        track('wallet:tap');
        const one = taps.length === 1 ? taps[0] : null;
        notify({
          id: 'wallet-taps',
          title: added === 1 ? 'Apple Pay tap logged' : `${added} Apple Pay taps logged`,
          text: one ? `${fmt.currencyExact(one.amount)}${one.merchant ? ` at ${one.merchant}` : ''}` : undefined,
        });
      }
    } finally {
      running.current = false;
    }
  }, [dispatch]);

  useEffect(() => {
    if (!synced || !on) return;
    pull();
    const onVisible = () => {
      if (document.visibilityState === 'visible' && Date.now() - last.current > EVERY_MS) pull();
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => document.removeEventListener('visibilitychange', onVisible);
  }, [synced, on, pull]);

  return pull;
}
