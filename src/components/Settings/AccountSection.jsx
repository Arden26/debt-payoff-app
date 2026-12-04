import { useState } from 'react';
import { LogOut, Loader2, ShieldCheck, MessageSquarePlus, ChevronRight } from 'lucide-react';
import { FeedbackSheet } from '../Feedback/FeedbackSheet.jsx';
import { useAuth } from '../../hooks/useAuth.jsx';

/**
 * Settings → Account: who's signed in, sign out, send feedback, and (owner only) the admin panel,
 * where invites, accounts, usage and feedback live.
 */
export function AccountSection({ onNavigate }) {
  const { account, logout, offline } = useAuth();
  const isAdmin = account?.role === 'admin';
  const [feedback, setFeedback] = useState(false);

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
        {account?.admin && (
          <RowLink
            Icon={ShieldCheck}
            title="Admin panel"
            sub="Accounts, sign-ins, most-used features, feedback"
            onClick={() => onNavigate?.('admin')}
          />
        )}
        <RowLink
          Icon={MessageSquarePlus}
          title="Send feedback"
          sub="Report a problem or suggest an idea"
          onClick={() => setFeedback(true)}
        />
      </div>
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
