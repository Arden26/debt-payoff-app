import { useCallback, useEffect, useState } from 'react';
import { Copy, Loader2, SmartphoneNfc } from 'lucide-react';
import { useFinance } from '../../context/FinanceContext.jsx';
import { walletApi } from '../../hooks/useWalletTaps.js';
import { notify } from '../../lib/notify.js';
import { inApp } from '../../lib/iosApp.js';
import { FoldRow } from '../Settings/FoldRow.jsx';

const SHORTCUT_URL = '/shortcuts/FinanceOS-Tap.shortcut';
const TAP_URL = 'https://debt-payoff-app.pages.dev/api/wallet-tap';

const when = (ms) => new Date(ms).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });

/** Copy text, keeping Safari's "the person tapped" permission while the key is still coming. */
async function copyText(textOrPromise) {
  try {
    if (typeof ClipboardItem !== 'undefined' && navigator.clipboard?.write && typeof textOrPromise !== 'string') {
      const blob = Promise.resolve(textOrPromise).then((t) => new Blob([t || ''], { type: 'text/plain' }));
      await navigator.clipboard.write([new ClipboardItem({ 'text/plain': blob })]);
      return true;
    }
    await navigator.clipboard.writeText(await textOrPromise);
    return true;
  } catch {
    return false;
  }
}

/** Is the signed shortcut file there? (Only the Mac mini release can make it.) */
async function shortcutReady() {
  try {
    const res = await fetch(SHORTCUT_URL, { method: 'HEAD', cache: 'no-store' });
    return res.ok && !String(res.headers.get('Content-Type') || '').includes('text/html');
  } catch {
    return false;
  }
}

/**
 * Settings → Apple Pay taps. Every Apple Pay tap is logged by an iPhone Shortcut automation
 * (scripts/shortcut/tapShortcut.mjs → /api/wallet-tap), and comes in when the app opens
 * (hooks/useWalletTaps.js). Apple only lets the person create that automation on the iPhone, so
 * this walks through it once.
 */
export function WalletTaps() {
  const { state, dispatch } = useFinance();
  const on = Boolean(state.settings?.walletTaps?.on);
  const [status, setStatus] = useState(null); // { on, lastUsed, lastSkipped }
  const [key, setKey] = useState(null); // shown only right after setup
  const [busy, setBusy] = useState(false);
  const [hasFile, setHasFile] = useState(false);

  const load = useCallback(async () => {
    const s = await walletApi();
    if (s) setStatus(s);
  }, []);
  useEffect(() => { if (on) load(); }, [on, load]);
  useEffect(() => { shortcutReady().then(setHasFile); }, []);

  const setUp = async () => {
    setBusy(true);
    const made = walletApi({ action: 'key' }).then((r) => r?.key || '');
    const copied = await copyText(made);
    const fresh = await made;
    setBusy(false);
    if (!fresh) {
      notify({ title: 'Couldn’t set up Apple Pay taps.', text: 'Check your connection and try again.', tone: 'error' });
      return;
    }
    setKey(fresh);
    dispatch({ type: 'UPDATE_SETTINGS', payload: { walletTaps: { on: true, since: Date.now() } } });
    if (copied) notify({ title: 'Key copied', text: 'Paste it when the shortcut asks.' });
    load();
  };

  const turnOff = async () => {
    setBusy(true);
    const r = await walletApi({ action: 'off' });
    setBusy(false);
    if (!r) {
      notify({ title: 'Couldn’t turn off Apple Pay taps.', text: 'Check your connection and try again.', tone: 'error' });
      return;
    }
    setKey(null);
    setStatus(null);
    dispatch({ type: 'UPDATE_SETTINGS', payload: { walletTaps: { on: false } } });
    notify({ title: 'Apple Pay taps are off' });
  };

  const copyKey = async () => {
    if (key && await copyText(key)) notify({ title: 'Key copied' });
  };

  const working = on && status?.lastUsed;
  const skippedLast = working && status?.lastSkipped;

  return (
    <section>
      <FoldRow className="card px-4 py-2" title="Apple Pay taps" value={!on ? 'Off' : working ? 'On' : 'Almost there'}>
      <div className="space-y-4 pb-2" data-testid="wallet-taps">
        <div className="flex items-start gap-3">
          <div className="w-9 h-9 rounded-xl bg-primary/10 text-primary flex items-center justify-center shrink-0">
            <SmartphoneNfc className="w-[18px] h-[18px]" />
          </div>
          <div className="flex-1 min-w-0 space-y-1">
            <div className="text-sm font-semibold text-foreground">
              {!on ? 'Log every tap on its own' : working ? 'On: every tap is logged' : 'Almost there'}
            </div>
            <p className="text-xs text-muted-foreground">
              {!on && 'Pay with Apple Pay and the purchase lands here by itself. When your bank sends the same charge, it fills in the final amount instead of counting it twice.'}
              {on && working && !skippedLast && `Last tap ${when(status.lastUsed)}. New taps show up when you open FinanceOS.`}
              {skippedLast && `The shortcut ran ${when(status.lastUsed)} but iPhone didn’t pass an amount. A real Apple Pay tap will.`}
              {on && !working && 'Finish the two steps below on your iPhone. Your next tap shows up here.'}
            </p>
          </div>
        </div>

        {!on && (
          <button onClick={setUp} disabled={busy} className="btn-primary w-full sm:w-auto flex items-center justify-center gap-2">
            {busy && <Loader2 className="w-4 h-4 animate-spin" />} Set it up on this iPhone
          </button>
        )}

        {on && !working && (
          <ol className="space-y-3 text-sm text-foreground list-none">
            <li className="flex gap-3">
              <span className="w-6 h-6 rounded-full bg-primary/15 text-primary text-xs font-bold flex items-center justify-center shrink-0">1</span>
              <div className="flex-1 min-w-0 space-y-2">
                {hasFile ? (
                  <>
                    <p>Add the shortcut. When it asks for your key, paste it.</p>
                    <a href={SHORTCUT_URL} className="btn-secondary inline-flex !py-1.5 !px-3 text-xs" {...(inApp() ? { target: '_blank' } : { download: 'FinanceOS Tap.shortcut' })}>Add FinanceOS Tap</a>
                  </>
                ) : (
                  <p>
                    In Shortcuts, make a shortcut called FinanceOS Tap with one action, Get Contents of URL:{' '}
                    <span className="font-mono text-xs break-all">{TAP_URL}</span>, method POST, header Authorization
                    {' '}= <span className="font-mono text-xs">Bearer</span> and your key, and a JSON body with amount, merchant
                    and card set to the Shortcut Input’s Amount, Merchant and Card or Pass.
                  </p>
                )}
                {key ? (
                  <div className="flex items-center gap-2">
                    <code className="flex-1 min-w-0 truncate rounded-lg bg-muted px-2 py-1 text-[11px]">{key}</code>
                    <button onClick={copyKey} aria-label="Copy key" className="p-2 rounded-lg text-muted-foreground hover:text-foreground hover:bg-muted">
                      <Copy className="w-4 h-4" />
                    </button>
                  </div>
                ) : (
                  <button onClick={setUp} disabled={busy} className="text-xs font-semibold text-primary">Copy a new key</button>
                )}
              </div>
            </li>
            <li className="flex gap-3">
              <span className="w-6 h-6 rounded-full bg-primary/15 text-primary text-xs font-bold flex items-center justify-center shrink-0">2</span>
              <div className="flex-1 min-w-0 space-y-2">
                <p>
                  Open Shortcuts, then Automation, +, Transaction. Pick your cards, choose Run Immediately, then FinanceOS Tap.
                  Apple only lets you make this one yourself.
                </p>
                <a href="shortcuts://" className="btn-secondary inline-flex !py-1.5 !px-3 text-xs">Open Shortcuts</a>
              </div>
            </li>
          </ol>
        )}

        {on && (
          <div className="flex items-center justify-between gap-3">
            {working ? (
              <button onClick={setUp} disabled={busy} className="text-xs font-semibold text-muted-foreground hover:text-foreground">
                Set up again
              </button>
            ) : <span />}
            <button onClick={turnOff} disabled={busy} className="text-xs font-semibold text-muted-foreground hover:text-foreground">
              Turn off
            </button>
          </div>
        )}
      </div>
      </FoldRow>
    </section>
  );
}
