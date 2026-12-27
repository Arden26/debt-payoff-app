import { useCallback, useEffect, useState } from 'react';
import { Loader2, Mail } from 'lucide-react';
import { useFinance } from '../../context/FinanceContext.jsx';
import { mailApi } from '../../hooks/useEmailAlerts.js';
import { providerFor, isEmail } from '../../../server/mail/providers.js';
import { notify } from '../../lib/notify.js';
import { Why } from '../ux/Why.jsx';
import { inApp } from '../../lib/iosApp.js';
import { FoldRow } from '../Settings/FoldRow.jsx';

const WHY = {
  bad_login: 'That password didn’t work. Use an app password, not your normal one.',
  bad_email: 'Check the email address.',
  unsupported: 'That email provider isn’t supported yet.',
  unreachable: 'Couldn’t reach your mail. Try again in a minute.',
  link_limit: 'That’s the most inboxes you can connect.',
};
const when = (ms) => new Date(ms).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });

/** Settings → Bank emails: connect an inbox so bank alerts are added as they arrive. */
export function EmailAlerts() {
  const { state, dispatch } = useFinance();
  const [info, setInfo] = useState(null); // { google, links }
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState('');

  const links = info?.links || [];
  const on = Boolean(state.settings?.emailAlerts?.on);
  const setOn = useCallback((value) => dispatch({ type: 'UPDATE_SETTINGS', payload: { emailAlerts: { on: value } } }), [dispatch]);

  useEffect(() => {
    mailApi().then((r) => {
      if (!r?.links) return;
      setInfo(r);
      // Back from Google's sign-in page.
      const result = new URLSearchParams(window.location.search).get('mail');
      if (!result) return;
      window.history.replaceState(null, '', `${window.location.pathname}${window.location.hash}`);
      if (result === 'connected') notify({ title: 'Email connected' });
      else notify({ title: 'Couldn’t connect Google.', text: 'Please try again.', tone: 'error' });
    });
  }, []);
  // The server is the truth: an inbox connected on another device turns checking on here too.
  useEffect(() => { if (info && links.length > 0 !== on) setOn(links.length > 0); }, [info, links.length, on, setOn]);

  if (!info) return null;
  const address = email.trim().toLowerCase();
  const provider = isEmail(address) ? providerFor(address) : null;
  // Google doesn't allow its sign-in inside an app's own pages; there Gmail uses an app password.
  const googleHere = info.google && !inApp();
  const useGoogle = provider?.id === 'gmail' && googleHere;

  const google = async () => {
    setBusy(true);
    const r = await mailApi({ action: 'google' });
    if (r?.url) window.location.assign(r.url);
    else { setBusy(false); setProblem(WHY.unreachable); }
  };

  const connect = async (e) => {
    e.preventDefault();
    setBusy(true);
    setProblem('');
    const r = await mailApi({ action: 'connect', email: address, password });
    setBusy(false);
    if (!r?.links) { setProblem(WHY[r?.error] || WHY.unreachable); return; }
    setInfo({ ...info, links: r.links });
    setEmail('');
    setPassword('');
    notify({ title: 'Email connected', text: 'Bank alerts will be added as they arrive.' });
  };

  const remove = async (a) => {
    const r = await mailApi({ action: 'remove', address: a });
    if (!r?.links) { notify({ title: 'Couldn’t disconnect.', text: 'Check your connection and try again.', tone: 'error' }); return; }
    setInfo({ ...info, links: r.links });
    notify({ title: 'Email disconnected' });
  };

  return (
    <section>
      <FoldRow className="card px-4 py-2" title="Bank emails" defaultOpen={links.some((l) => l.error === 'bad_login')}
        value={links.some((l) => l.error === 'bad_login') ? 'Sign-in stopped working' : links.length ? links.map((l) => l.address).join(', ') : 'Off'}>
      <div className="space-y-4 pb-2" data-testid="email-alerts">
        <div className="flex items-start gap-3">
          <div className="w-9 h-9 rounded-xl bg-primary/10 text-primary flex items-center justify-center shrink-0">
            <Mail className="w-[18px] h-[18px]" />
          </div>
          <div className="flex-1 min-w-0 space-y-1">
            <div className="text-sm font-semibold text-foreground">{links.length ? 'Reading your bank alerts' : 'Add purchases from your email'}</div>
            <p className="text-xs text-muted-foreground">
              Turn on alerts at your bank and they’re added as they arrive, never twice. Only bank mail is read.
            </p>
          </div>
        </div>

        {links.map((l) => (
          <div key={l.address} className="flex items-center justify-between gap-3 text-sm">
            <div className="min-w-0">
              <div className="truncate text-foreground">{l.address}</div>
              {!l.error && l.lastSync && (
                <div className="text-xs font-semibold text-foreground">
                  {l.lastAlert ? `Last alert ${when(l.lastAlert)}`
                    : l.bankMail === 0 ? 'No mail from a bank in the last month'
                      : l.skipped > 0 ? 'Bank mail arrived, but no purchases yet'
                        : 'No alert yet'}
                </div>
              )}
              <div className="text-xs text-muted-foreground">
                {l.error === 'bad_login' ? 'Sign-in stopped working. Connect it again below.'
                  : l.error ? 'Couldn’t check just now. It will try again.'
                    : l.lastSync ? `Checked ${when(l.lastSync)}` : 'Connected'}
              </div>
            </div>
            <button onClick={() => remove(l.address)} className="text-xs font-semibold text-muted-foreground hover:text-foreground shrink-0">Disconnect</button>
          </div>
        ))}

        {links.length > 0 && (
          <Why label="Turn on your bank’s alerts">
            <p>Bank of America, in its app: mailbox icon, Alerts, Manage Alert settings, Account Activity. Turn on direct deposits and debit card payments, choose Email, and set the lowest amount.</p>
            <p><a href="https://info.bankofamerica.com/en/digital-banking/alerts" target="_blank" rel="noreferrer" className="font-semibold text-primary">Bank of America’s alert steps</a></p>
            <p>Revolut may not email each card payment. Apple Pay taps and the bank sync cover those.</p>
            <p>Alerts are read with the app closed. Turn on Payment reminders to be told about each one.</p>
          </Why>
        )}

        <form onSubmit={connect} className="space-y-2">
          <input type="email" autoComplete="email" autoCapitalize="none" className="input w-full" placeholder="Your email address" aria-label="Your email address"
            value={email} onChange={(e) => { setEmail(e.target.value); setProblem(''); }} />
          {googleHere && !address && (
            <button type="button" onClick={google} disabled={busy} className="btn-secondary w-full sm:w-auto">Continue with Google</button>
          )}
          {useGoogle && (
            <button type="button" onClick={google} disabled={busy} className="btn-primary w-full sm:w-auto">Continue with Google</button>
          )}
          {provider?.unsupported && <p className="text-xs text-muted-foreground">Outlook and Hotmail aren’t supported yet.</p>}
          {isEmail(address) && !provider && <p className="text-xs text-muted-foreground">Works with Apple Mail (iCloud), Gmail, Yahoo, AOL and Fastmail.</p>}
          {provider && !provider.unsupported && !useGoogle && (
            <>
              <p className="text-xs text-muted-foreground">
                {provider.name} needs an app password: a one-off password just for FinanceOS.{' '}
                <a href={provider.help} target="_blank" rel="noreferrer" className="font-semibold text-primary">Make one</a>, then paste it here.
              </p>
              <input type="password" autoComplete="off" autoCapitalize="none" className="input w-full" placeholder="App password" aria-label="App password"
                value={password} onChange={(e) => { setPassword(e.target.value); setProblem(''); }} />
              <button type="submit" disabled={busy || !password} className="btn-primary w-full sm:w-auto flex items-center justify-center gap-2">
                {busy && <Loader2 className="w-4 h-4 animate-spin" />} Connect
              </button>
            </>
          )}
          {problem && <p className="text-xs text-destructive" role="alert">{problem}</p>}
        </form>
      </div>
      </FoldRow>
    </section>
  );
}
