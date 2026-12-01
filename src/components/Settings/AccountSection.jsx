import { useCallback, useEffect, useState } from 'react';
import { LogOut, UserPlus, X, Loader2 } from 'lucide-react';
import { useAuth } from '../../hooks/useAuth.jsx';

/** Settings → Account: who's signed in, sign out, and (admin only) invite people. */
export function AccountSection() {
  const { account, logout, offline } = useAuth();
  const isAdmin = account?.role === 'admin';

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
        {!offline && <UsernameRow />}
        {isAdmin && !offline && <Invites />}
      </div>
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

function Invites() {
  const [data, setData] = useState(null);
  const [email, setEmail] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const refresh = useCallback(async () => {
    try {
      const res = await fetch('/api/admin');
      if (res.ok) setData(await res.json());
    } catch { /* offline */ }
  }, []);
  useEffect(() => { refresh(); }, [refresh]);

  async function send(action, target) {
    setBusy(true);
    setError('');
    try {
      const res = await fetch('/api/admin', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action, email: target }),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(body.error === 'exists' ? 'That email already has an account.' : body.error === 'bad_email' ? 'Enter a valid email.' : 'Couldn’t save. Try again.');
      } else if (action === 'invite') {
        setEmail('');
      }
      await refresh();
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="p-4 space-y-3">
      <div>
        <div className="text-sm font-semibold text-foreground">Invite someone</div>
        <p className="text-xs text-muted-foreground mt-0.5">
          Only invited emails can create an account. Each person gets their own private data.
        </p>
      </div>
      <form
        onSubmit={(e) => { e.preventDefault(); if (email.trim()) send('invite', email.trim()); }}
        className="flex gap-2"
      >
        <input
          type="email"
          className="input flex-1 min-w-0 text-sm"
          placeholder="name@example.com"
          value={email}
          onChange={(e) => { setEmail(e.target.value); setError(''); }}
        />
        <button type="submit" disabled={busy || !email.trim()} className="btn-primary text-sm flex items-center gap-1.5 shrink-0">
          {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <UserPlus className="w-4 h-4" />} Invite
        </button>
      </form>
      {error && <p role="alert" className="text-xs text-destructive">{error}</p>}

      {data && (data.invites.length > 0 || data.accounts.length > 0) && (
        <ul className="space-y-1.5">
          {data.invites.map((i) => (
            <li key={`i-${i.email}`} className="flex items-center gap-2 rounded-lg bg-muted/50 px-3 py-2">
              <span className="text-sm text-foreground truncate flex-1">{i.email}</span>
              <span className="font-mono text-[10px] uppercase tracking-wider text-attention">Invited</span>
              <button onClick={() => send('uninvite', i.email)} aria-label={`Cancel invite for ${i.email}`} className="p-1 text-muted-foreground hover:text-destructive">
                <X className="w-3.5 h-3.5" />
              </button>
            </li>
          ))}
          {data.accounts.map((a) => (
            <li key={`a-${a.email}`} className="flex items-center gap-2 rounded-lg bg-muted/50 px-3 py-2">
              <span className="text-sm text-foreground truncate flex-1">
                {a.username && <b className="font-semibold">@{a.username} </b>}
                <span className="text-muted-foreground">{a.email}</span>
              </span>
              <span className="font-mono text-[10px] uppercase tracking-wider text-muted-foreground">{a.role === 'admin' ? 'Admin' : 'Member'}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
