import { useEffect, useState } from 'react';
import { ChevronRight, Compass, Loader2, Undo2 } from 'lucide-react';
import { useAuth } from '../../hooks/useAuth.jsx';
import { useFinance } from '../../context/FinanceContext.jsx';
import { confirmSheet } from '../../lib/confirm.js';
import { trailheadStep } from '../../lib/trailhead.js';
import { TrailheadElsewhere } from '../Auth/TrailheadWelcome.jsx';
import { CombineSheet } from './CombineSheet.jsx';

const day = (ms) => new Date(ms).toLocaleDateString('en-US', { month: 'short', day: 'numeric' });

/**
 * Settings → Account → Trailhead Connect: connect or disconnect one-tap sign-in, combine another
 * account of yours into this one, and undo that for 30 days. Not shown until the server has Trailhead set up.
 */
export function TrailheadRow() {
  const { account, offline } = useAuth();
  const { unsaved, holdSaves } = useFinance();
  const shown = Boolean(account?.trailhead) && !offline;
  const [status, setStatus] = useState(null);
  const [open, setOpen] = useState(false);
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [other, setOther] = useState(null); // 'form' | 'combine': "I have another account"

  useEffect(() => {
    if (!shown || account?.trailhead?.elsewhere) return undefined;
    let gone = false;
    trailheadStep('status').then((s) => { if (!gone && !s.error) setStatus(s); });
    return () => { gone = true; };
  }, [shown, account?.trailhead?.elsewhere]);

  if (!shown) return null;
  if (account.trailhead.elsewhere) return <TrailheadElsewhere className="px-4 py-3" />;
  const linked = status?.linked ?? account.trailhead.linked;

  async function go(e) {
    e.preventDefault();
    setBusy(true);
    setError('');
    const res = await trailheadStep(linked ? 'disconnect' : 'connect', { password });
    if (res.url) { window.location.assign(res.url); return; }
    setBusy(false);
    if (res.error) { setError(res.message); return; }
    setStatus((s) => ({ ...s, linked: false, email: null }));
    setOpen(false);
    setPassword('');
  }

  async function undo() {
    const { id, name } = status.merge;
    if (unsaved) { setError('Your latest changes are still saving. Try again in a moment.'); return; }
    const yes = await confirmSheet({
      message: `Split ${name} off again? Both accounts go back to how they were on ${day(status.merge.at)}. Anything you added since stays in Settings → Backups.`,
      confirmLabel: 'Undo combining',
      destructive: true,
    });
    if (!yes) return;
    setBusy(true);
    holdSaves(true);
    const res = await trailheadStep('merge_undo', { id });
    if (!res.error) { window.location.replace('/?trailhead=split#/settings'); return; }
    holdSaves(false);
    setBusy(false);
    setError(res.message);
  }

  return (
    <>
      <button onClick={() => { setOpen((o) => !o); setError(''); }} aria-expanded={open}
        className="w-full px-4 py-3 min-h-[56px] flex items-center gap-3 text-left hover:bg-muted/40 transition-colors">
        <span className="w-9 h-9 rounded-full bg-primary/10 text-primary flex items-center justify-center shrink-0"><Compass className="w-[18px] h-[18px]" /></span>
        <span className="flex-1 min-w-0">
          <span className="block text-sm font-semibold text-foreground">Trailhead Connect</span>
          <span className="block text-xs text-muted-foreground truncate">{linked ? `On${status?.email ? ` · ${status.email}` : ': you can sign in with one tap'}` : 'Sign in with one tap. Your password still works.'}</span>
        </span>
        <ChevronRight className="w-4 h-4 text-muted-foreground shrink-0" />
      </button>
      {open && (linked && account.password === false ? (
        <p className="p-4 text-xs text-muted-foreground">Trailhead is how you sign in. To disconnect it, set a password first.</p>
      ) : (
        <form onSubmit={go} className="p-4 space-y-2">
          <p className="text-xs text-muted-foreground">
            {linked
              ? `After this you sign in with your FinanceOS password only${account.admin ? '' : ', and Trailhead can’t get you back in if you forget it'}.`
              // The owner's account is never reset through Trailhead (docs/TRAILHEAD.md), so it isn't promised that.
              : `${account.admin ? 'Trailhead can’t reset the owner’s password, so keep your FinanceOS recovery code.' : 'Connect Trailhead and one recovery key gets you back in here too.'} If your Trailhead already has another FinanceOS account, you’ll choose which to keep and see everything before it’s combined.`}
          </p>
          <label htmlFor="th-current" className="block text-xs font-semibold text-foreground">Your FinanceOS password</label>
          <input id="th-current" type="password" autoComplete="current-password" className="input w-full text-sm" value={password}
            onChange={(e) => { setPassword(e.target.value); setError(''); }} />
          <div className="flex gap-2">
            <button type="submit" disabled={busy || !password} className="btn-primary text-sm flex items-center gap-1.5">
              {busy && <Loader2 className="w-4 h-4 animate-spin" />} {linked ? 'Disconnect' : 'Continue to Trailhead'}
            </button>
            <button type="button" onClick={() => setOpen(false)} className="text-xs text-muted-foreground px-2">Cancel</button>
          </div>
        </form>
      ))}
      {open && linked && other !== 'form' && (
        <p className="px-4 pb-4 text-xs">
          <button type="button" onClick={() => setOther('form')} className="font-semibold text-primary hover:underline">I have another account</button>
        </p>
      )}
      {open && linked && other === 'form' && <OtherAccount hasPassword={account.password !== false} onReady={() => setOther('combine')} onCancel={() => setOther(null)} />}
      {other === 'combine' && <CombineSheet proven onClose={() => setOther(null)} />}
      {status?.merge && (
        <div className="px-4 py-3 flex items-center justify-between gap-3">
          <span className="text-xs text-muted-foreground min-w-0">
            <b className="text-foreground break-all">{status.merge.name}</b> was combined into this account. Undo until {day(status.merge.until)}; then it’s deleted.
          </span>
          <button type="button" onClick={undo} disabled={busy} className="btn-secondary !py-1.5 !px-3 text-xs flex items-center gap-1.5 shrink-0"><Undo2 className="w-3.5 h-3.5" /> Undo</button>
        </div>
      )}
      {error && <p role="alert" className="px-4 py-3 text-xs text-destructive">{error}</p>}
    </>
  );
}

/** Another FinanceOS account of yours: prove both, then pick which to keep (CombineSheet). */
function OtherAccount({ hasPassword, onReady, onCancel }) {
  const [form, setForm] = useState({ proof: '', login: '', password: '' });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const field = (name) => ({ value: form[name], onChange: (e) => { setForm({ ...form, [name]: e.target.value }); setError(''); }, className: 'input w-full text-sm' });
  async function go(e) {
    e.preventDefault();
    setBusy(true);
    setError('');
    const res = await trailheadStep('merge_other', form);
    setBusy(false);
    if (res.error) setError(res.error === 'wrong_password' && !hasPassword ? 'That isn’t this account’s FinanceOS recovery code.' : res.message); else onReady();
  }
  return (
    <form onSubmit={go} className="px-4 pb-4 space-y-2">
      <p className="text-xs text-muted-foreground">Combine it with this one. You’ll choose which to keep and see everything first.</p>
      <label htmlFor="oa-login" className="block text-xs font-semibold text-foreground">The other account’s email or username</label>
      <input id="oa-login" autoComplete="off" autoCapitalize="none" autoCorrect="off" spellCheck={false} {...field('login')} />
      <label htmlFor="oa-password" className="block text-xs font-semibold text-foreground">The other account’s password</label>
      <input id="oa-password" type="password" autoComplete="off" {...field('password')} />
      <label htmlFor="oa-proof" className="block text-xs font-semibold text-foreground">{hasPassword ? 'This account’s password' : 'This account’s FinanceOS recovery code'}</label>
      <input id="oa-proof" type={hasPassword ? 'password' : 'text'} autoComplete={hasPassword ? 'current-password' : 'off'} {...field('proof')} />
      {error && <p role="alert" className="text-xs text-destructive">{error}</p>}
      <div className="flex gap-2">
        <button type="submit" disabled={busy || !form.login.trim() || !form.password || !form.proof} className="btn-primary text-sm flex items-center gap-1.5">
          {busy && <Loader2 className="w-4 h-4 animate-spin" />} Continue
        </button>
        <button type="button" onClick={onCancel} className="text-xs text-muted-foreground px-2">Cancel</button>
      </div>
    </form>
  );
}
