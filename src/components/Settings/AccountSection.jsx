import { useState } from 'react';
import { CircleHelp, LogOut, Loader2, ShieldCheck, MessageSquarePlus, ChevronRight, KeyRound, LifeBuoy, MonitorSmartphone, Trash2 } from 'lucide-react';
import { FeedbackSheet } from '../Feedback/FeedbackSheet.jsx';
import { InstallLink, installPlatform } from '../Install/InstallSteps.jsx';
import { GuideSheet } from '../Guide/GuideSheet.jsx';
import { TrailheadRow } from './TrailheadRow.jsx';
import { useAuth } from '../../hooks/useAuth.jsx';
import { FoldRow } from './FoldRow.jsx';
import { OpenOutside } from '../Shared/OpenOutside.jsx';
import { embedded } from '../../lib/embedded.js';

/**
 * Settings → Account: who's signed in, sign out, change password, sign out other devices,
 * delete account, send feedback, and (owner only) the admin panel, where invites, accounts,
 * usage and feedback live.
 */
export function AccountSection({ onNavigate }) {
  const { account, logout, offline } = useAuth();
  const isAdmin = account?.role === 'admin';
  const [feedback, setFeedback] = useState(false);
  const [guide, setGuide] = useState(false);
  const framed = embedded(); // the sensitive rows then open in their own tab (lib/embedded.js)

  return (
    <section className="space-y-3">
      <h2 className="eyebrow !font-mono px-1">Account</h2>
      <div className="card divide-y divide-border">
        <div className="p-4 flex items-center gap-3">
          <div className="w-9 h-9 rounded-full bg-primary/15 text-primary flex items-center justify-center font-semibold shrink-0 uppercase">
            {account?.email?.[0] ?? '?'}
          </div>
          <div className="flex-1 min-w-0">
            <div className="text-sm font-semibold text-foreground truncate">
              {account?.username ? `@${account.username}` : account?.email}
            </div>
            {account?.username && <div className="text-xs text-muted-foreground truncate">{account.email}</div>}
            <div className="text-xs text-muted-foreground">
              {isAdmin ? 'Admin' : 'Member'}{offline ? ' · offline' : ''} · sign in with your email or username on other devices
            </div>
          </div>
          <button onClick={logout} className="btn-secondary !py-1.5 !px-3 text-xs flex items-center gap-1.5 shrink-0">
            <LogOut className="w-3.5 h-3.5" /> Sign out
          </button>
        </div>
        {!offline && !framed && <UsernameRow />}
        {!framed && <TrailheadRow />}
        {framed && <OpenOutside title="Password & security" />}
        {!offline && !framed && (
          <FoldRow className="px-4 py-2" title="Password & security"
            value={account?.recovery === false ? 'Recovery code not set up yet' : 'Password, recovery code, other devices'}>
            <div className="-mx-4 -mb-2 border-t border-border divide-y divide-border"><SecurityRows /></div>
          </FoldRow>
        )}
        {!framed && installPlatform() && (
          <div className="px-4 py-3 text-sm"><InstallLink /></div>
        )}
        {account?.admin && framed && <OpenOutside title="Admin panel" page="admin" />}
        {account?.admin && !framed && (
          <RowLink
            Icon={ShieldCheck}
            title="Admin panel"
            sub="Accounts, sign-ins, most-used features, feedback"
            onClick={() => onNavigate?.('admin')}
          />
        )}
        <RowLink
          Icon={CircleHelp}
          title="How it works"
          sub="What each page does, in a few lines"
          onClick={() => setGuide(true)}
        />
        <RowLink
          Icon={MessageSquarePlus}
          title="Send feedback"
          sub="Report a problem or suggest an idea"
          onClick={() => setFeedback(true)}
        />
      </div>
      {guide && <GuideSheet onClose={() => setGuide(false)} onNavigate={onNavigate} />}
      {feedback && <FeedbackSheet onClose={() => setFeedback(false)} />}
    </section>
  );
}

/** Choose a username (accounts made before usernames existed) or change it. */
function UsernameRow() {
  const { account, setUsername } = useAuth();
  const [editing, setEditing] = useState(!account?.username);
  const [value, setValue] = useState(account?.username ?? '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  if (!editing) {
    return (
      <div className="px-4 py-3 flex items-center justify-between gap-3">
        <span className="text-xs text-muted-foreground">
          Username <b className="text-foreground font-semibold">@{account.username}</b>
        </span>
        <button onClick={() => setEditing(true)} className="text-xs font-semibold text-primary hover:underline">Change</button>
      </div>
    );
  }

  async function save(e) {
    e.preventDefault();
    setBusy(true);
    setError('');
    const err = await setUsername(value.trim());
    setBusy(false);
    if (err) setError(err); else setEditing(false);
  }

  return (
    <form onSubmit={save} className="p-4 space-y-2">
      <label htmlFor="new-username" className="block text-sm font-semibold text-foreground">
        {account?.username ? 'Change your username' : 'Choose a username'}
      </label>
      <p className="text-xs text-muted-foreground">Sign in with it instead of your email. 3–20 letters, numbers, dots or underscores.</p>
      <div className="flex gap-2">
        <input
          id="new-username"
          className="input flex-1 min-w-0 text-sm"
          autoCapitalize="none"
          autoCorrect="off"
          spellCheck={false}
          maxLength={21}
          placeholder="e.g. penny.saver"
          value={value}
          onChange={(e) => { setValue(e.target.value); setError(''); }}
        />
        <button type="submit" disabled={busy || !value.trim()} className="btn-primary text-sm shrink-0 flex items-center gap-1.5">
          {busy && <Loader2 className="w-4 h-4 animate-spin" />} Save
        </button>
        {account?.username && (
          <button type="button" onClick={() => { setEditing(false); setValue(account.username); setError(''); }} className="text-xs text-muted-foreground px-2">
            Cancel
          </button>
        )}
      </div>
      {error && <p role="alert" className="text-xs text-destructive">{error}</p>}
    </form>
  );
}

/** Change password, sign out other devices, delete account. One opens at a time. */
function SecurityRows() {
  const { account } = useAuth();
  const [open, setOpen] = useState(null); // 'password' | 'recovery' | 'devices' | 'delete'
  const [note, setNote] = useState('');
  const toggle = (k) => { setOpen((o) => (o === k ? null : k)); setNote(''); };
  const done = (msg) => { setOpen(null); setNote(msg); };
  return (
    <>
      <RowLink Icon={KeyRound} title={account?.password === false ? 'Set a password' : 'Change password'} sub={account?.password === false ? 'So you can also sign in without Trailhead' : 'Your other devices will be signed out'} onClick={() => toggle('password')} />
      {open === 'password' && account?.password === false && <FirstPasswordForm onDone={done} onCancel={() => toggle('password')} />}
      {open === 'password' && account?.password !== false && <PasswordForm onDone={done} onCancel={() => toggle('password')} />}
      <RowLink
        Icon={LifeBuoy}
        title="Recovery code"
        sub={account?.recovery === false ? 'Not set up yet: get one now' : 'Gets you back in if you forget your password'}
        onClick={() => toggle('recovery')}
      />
      {open === 'recovery' && <RecoveryForm onDone={() => done('')} onCancel={() => toggle('recovery')} />}
      <RowLink Icon={MonitorSmartphone} title="Sign out other devices" sub="Keeps you signed in here only" onClick={() => toggle('devices')} />
      {open === 'devices' && <SignOutOthers onDone={done} onCancel={() => toggle('devices')} />}
      {!account?.admin && (
        <>
          <RowLink Icon={Trash2} title="Delete account" sub="Removes your account and all your data" onClick={() => toggle('delete')} />
          {open === 'delete' && <DeleteForm onCancel={() => toggle('delete')} />}
        </>
      )}
      {note && <p role="status" className="px-4 py-3 text-xs text-muted-foreground">{note}</p>}
    </>
  );
}

const devicesNote = (n) => (n ? ` ${n} other ${n === 1 ? 'device was' : 'devices were'} signed out.` : '');

function PasswordForm({ onDone, onCancel }) {
  const { changePassword } = useAuth();
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function save(e) {
    e.preventDefault();
    if (next.length < 10) { setError('Use at least 10 characters for your new password.'); return; }
    setBusy(true);
    setError('');
    const res = await changePassword(current, next);
    setBusy(false);
    if (res.error) setError(res.error); else onDone(`Password changed.${devicesNote(res.ended)}`);
  }
  return (
    <form onSubmit={save} className="p-4 space-y-2">
      <label htmlFor="pw-current" className="block text-xs font-semibold text-foreground">Current password</label>
      <input id="pw-current" type="password" autoComplete="current-password" className="input w-full text-sm" value={current}
        onChange={(e) => { setCurrent(e.target.value); setError(''); }} />
      <label htmlFor="pw-new" className="block text-xs font-semibold text-foreground">New password</label>
      <input id="pw-new" type="password" autoComplete="new-password" minLength={10} maxLength={200} className="input w-full text-sm" value={next}
        onChange={(e) => { setNext(e.target.value); setError(''); }} />
      <p className="text-xs text-muted-foreground">At least 10 characters.</p>
      {error && <p role="alert" className="text-xs text-destructive">{error}</p>}
      <div className="flex gap-2">
        <button type="submit" disabled={busy || !current || !next} className="btn-primary text-sm flex items-center gap-1.5">
          {busy && <Loader2 className="w-4 h-4 animate-spin" />} Change password
        </button>
        <button type="button" onClick={onCancel} className="text-xs text-muted-foreground px-2">Cancel</button>
      </div>
    </form>
  );
}

/** For an account made with Trailhead: its recovery code is what it can prove itself with. */
function FirstPasswordForm({ onDone, onCancel }) {
  const { account, recover } = useAuth();
  const [code, setCode] = useState('');
  const [next, setNext] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function save(e) {
    e.preventDefault();
    if (next.length < 10) { setError('Use at least 10 characters for your password.'); return; }
    setBusy(true);
    setError('');
    const err = await recover(account.email, code.trim(), next);
    setBusy(false);
    if (err) setError(err); else onDone('Password set. You can sign in with it or with Trailhead.');
  }
  return (
    <form onSubmit={save} className="p-4 space-y-2">
      <label htmlFor="fp-code" className="block text-xs font-semibold text-foreground">Your recovery code</label>
      <input id="fp-code" autoComplete="off" autoCapitalize="none" autoCorrect="off" spellCheck={false} placeholder="XXXX-XXXX-XXXX-XXXX" className="input w-full text-sm font-mono uppercase" value={code}
        onChange={(e) => { setCode(e.target.value); setError(''); }} />
      <label htmlFor="fp-new" className="block text-xs font-semibold text-foreground">New password</label>
      <input id="fp-new" type="password" autoComplete="new-password" minLength={10} maxLength={200} className="input w-full text-sm" value={next}
        onChange={(e) => { setNext(e.target.value); setError(''); }} />
      <p className="text-xs text-muted-foreground">At least 10 characters. You get a new recovery code too.</p>
      {error && <p role="alert" className="text-xs text-destructive">{error}</p>}
      <div className="flex gap-2">
        <button type="submit" disabled={busy || !code.trim() || !next} className="btn-primary text-sm flex items-center gap-1.5">
          {busy && <Loader2 className="w-4 h-4 animate-spin" />} Set password
        </button>
        <button type="button" onClick={onCancel} className="text-xs text-muted-foreground px-2">Cancel</button>
      </div>
    </form>
  );
}

function RecoveryForm({ onDone, onCancel }) {
  const { account, newRecovery } = useAuth();
  // Joined with Trailhead: no password to ask for. The first code is free, a later one isn't.
  const noPassword = account?.password === false;
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function go(e) {
    e.preventDefault();
    setBusy(true);
    setError('');
    const err = await newRecovery(password);
    setBusy(false);
    if (err) setError(err); else onDone();
  }
  return (
    <form onSubmit={go} className="p-4 space-y-2">
      <p className="text-xs text-muted-foreground">
        {!noPassword ? 'A new code replaces any you saved before.' : account.recovery ? 'You have a code already. To replace it, set a password first.' : 'Save it somewhere safe. It’s also how you set a password.'}
      </p>
      {!noPassword && (
        <>
          <label htmlFor="rec-password" className="block text-xs font-semibold text-foreground">Your password</label>
          <input id="rec-password" type="password" autoComplete="current-password" className="input w-full text-sm" value={password}
            onChange={(e) => { setPassword(e.target.value); setError(''); }} />
        </>
      )}
      {error && <p role="alert" className="text-xs text-destructive">{error}</p>}
      <div className="flex gap-2">
        <button type="submit" disabled={busy || (noPassword ? account.recovery : !password)} className="btn-primary text-sm flex items-center gap-1.5">
          {busy && <Loader2 className="w-4 h-4 animate-spin" />} Show my new code
        </button>
        <button type="button" onClick={onCancel} className="text-xs text-muted-foreground px-2">Cancel</button>
      </div>
    </form>
  );
}

function SignOutOthers({ onDone, onCancel }) {
  const { signOutOthers } = useAuth();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function go() {
    setBusy(true);
    const res = await signOutOthers();
    setBusy(false);
    if (res.error) setError(res.error);
    else onDone(res.ended ? `Done.${devicesNote(res.ended)}` : 'You weren’t signed in anywhere else.');
  }
  return (
    <div className="p-4 space-y-2">
      <p className="text-xs text-muted-foreground">Every other phone, tablet or computer signed in to this account will need your password again.</p>
      {error && <p role="alert" className="text-xs text-destructive">{error}</p>}
      <div className="flex gap-2">
        <button type="button" onClick={go} disabled={busy} className="btn-primary text-sm flex items-center gap-1.5">
          {busy && <Loader2 className="w-4 h-4 animate-spin" />} Sign out other devices
        </button>
        <button type="button" onClick={onCancel} className="text-xs text-muted-foreground px-2">Cancel</button>
      </div>
    </div>
  );
}

function DeleteForm({ onCancel }) {
  const { account, deleteAccount } = useAuth();
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function go(e) {
    e.preventDefault();
    setBusy(true);
    setError('');
    const err = await deleteAccount(password);
    setBusy(false);
    if (err) setError(err);
  }
  if (account?.password === false) return <p className="p-4 text-xs text-muted-foreground">Set a password first, so we know it’s really you.</p>;
  return (
    <form onSubmit={go} className="p-4 space-y-2">
      <p className="text-xs text-muted-foreground">
        This permanently deletes your account, your budgets, debts, transactions and goals, your backups,
        and any connected banks. It can’t be undone. Export your data first if you want a copy.
      </p>
      <label htmlFor="del-password" className="block text-xs font-semibold text-foreground">Enter your password to confirm</label>
      <input id="del-password" type="password" autoComplete="current-password" className="input w-full text-sm" value={password}
        onChange={(e) => { setPassword(e.target.value); setError(''); }} />
      {error && <p role="alert" className="text-xs text-destructive">{error}</p>}
      <div className="flex gap-2">
        <button type="submit" disabled={busy || !password} className="btn-primary !bg-destructive text-sm flex items-center gap-1.5">
          {busy && <Loader2 className="w-4 h-4 animate-spin" />} Delete my account
        </button>
        <button type="button" onClick={onCancel} className="text-xs text-muted-foreground px-2">Cancel</button>
      </div>
    </form>
  );
}

function RowLink({ Icon, title, sub, onClick }) {
  return (
    <button onClick={onClick} className="w-full px-4 py-3 min-h-[56px] flex items-center gap-3 text-left hover:bg-muted/40 transition-colors">
      <span className="w-9 h-9 rounded-full bg-primary/10 text-primary flex items-center justify-center shrink-0">
        <Icon className="w-[18px] h-[18px]" />
      </span>
      <span className="flex-1 min-w-0">
        <span className="block text-sm font-semibold text-foreground">{title}</span>
        <span className="block text-xs text-muted-foreground truncate">{sub}</span>
      </span>
      <ChevronRight className="w-4 h-4 text-muted-foreground shrink-0" />
    </button>
  );
}
