import { useEffect, useState } from 'react';
import { ArrowRight, Compass, Loader2 } from 'lucide-react';
import { REQUESTED, useAuth } from '../../hooks/useAuth.jsx';
import { RETURN_ERRORS, startUrl, trailheadStep } from '../../lib/trailhead.js';
import { embedded } from '../../lib/embedded.js';
import { Button } from '../ui/button.jsx';
import { Input } from '../ui/input.jsx';

// Trailhead's sign-in page refuses to be shown in a frame, so from inside one it gets its own tab.
// This page notices when you're back and signed in (useAuth).
const openTrailhead = (url) => { if (embedded()) window.open(url, '_blank', 'noopener'); else window.location.assign(url); };

/** "Sign in with Trailhead", under the sign-in form. Only there once the server has it set up. */
export function TrailheadButton({ invite, problem }) {
  const { trailhead } = useAuth();
  const [going, setGoing] = useState(false);
  if (!trailhead) return null;
  return (
    <div className="mt-4 space-y-3">
      <div className="flex items-center gap-3 text-xs text-muted-foreground" aria-hidden="true">
        <span className="h-px flex-1 bg-border" />or<span className="h-px flex-1 bg-border" />
      </div>
      {RETURN_ERRORS[problem] && <p role="alert" className="text-xs text-destructive">{RETURN_ERRORS[problem]}</p>}
      <Button type="button" variant="outline" size="lg" className="w-full" disabled={going}
        onClick={() => { setGoing(true); setTimeout(() => setGoing(false), 8000); openTrailhead(startUrl(invite)); }}>
        {going ? <Loader2 className="w-4 h-4 animate-spin" /> : <Compass className="w-4 h-4" />} Sign in with Trailhead
      </Button>
    </div>
  );
}

const plain = { autoCapitalize: 'none', autoCorrect: 'off', spellCheck: false };

/**
 * Back from Trailhead, and no FinanceOS account is joined to it: sign in to the one you have
 * (which joins them), or make a new one if you may.
 */
export function TrailheadWelcome({ onRequested, onBack }) {
  const { login, signup, signupMode } = useAuth();
  const [person, setPerson] = useState(null);
  const [mode, setMode] = useState('have'); // 'have' | 'new'
  const [identifier, setIdentifier] = useState('');
  const [email, setEmail] = useState('');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    let gone = false;
    trailheadStep('person').then((p) => {
      if (gone) return;
      if (p.error) { onBack('expired'); return; }
      setPerson(p);
      setEmail(p.email || '');
    });
    return () => { gone = true; };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  if (!person) return <p className="py-6 flex justify-center" role="status" aria-label="One moment"><Loader2 className="w-5 h-5 animate-spin text-muted-foreground" /></p>;

  const have = mode === 'have';
  const asking = signupMode === 'approval' && !person.invite;
  const ready = have ? identifier.trim() && password : email.trim() && username.trim();
  const typing = (set) => (e) => { set(e.target.value); setError(''); };

  async function submit(e) {
    e.preventDefault();
    if (!ready || busy) return;
    setBusy(true);
    setError('');
    const err = have
      ? await login(identifier.trim(), password, { trailhead: true })
      : await signup(email.trim(), username.trim(), null, person.invite, { trailhead: true });
    if (err === REQUESTED) { onRequested(); return; }
    if (err) { setError(err); setBusy(false); }
  }

  return (
    <form onSubmit={submit} className="space-y-3">
      <h2 className="text-base font-semibold text-foreground">{have ? 'Connect your FinanceOS account' : asking ? 'Ask to join' : 'Create your account'}</h2>
      <p className="text-xs text-muted-foreground">
        {person.email ? <>Signed in to Trailhead as <b className="text-foreground break-all">{person.email}</b>. </> : 'You’re signed in to Trailhead. '}
        {have ? 'Sign in to FinanceOS this once, and next time Trailhead is enough.' : 'No password needed.'}
      </p>
      {have ? (
        <>
          <div className="space-y-1.5">
            <label htmlFor="th-login" className="text-sm font-medium text-foreground">Email or username</label>
            <Input id="th-login" autoComplete="username" {...plain} value={identifier} onChange={typing(setIdentifier)} />
          </div>
          <div className="space-y-1.5">
            <label htmlFor="th-password" className="text-sm font-medium text-foreground">FinanceOS password</label>
            <Input id="th-password" type="password" autoComplete="current-password" value={password} onChange={typing(setPassword)} />
          </div>
        </>
      ) : (
        <>
          <div className="space-y-1.5">
            <label htmlFor="th-email" className="text-sm font-medium text-foreground">Email</label>
            <Input id="th-email" type="email" autoComplete="email" {...plain} value={email} onChange={typing(setEmail)} />
          </div>
          <div className="space-y-1.5">
            <label htmlFor="th-username" className="text-sm font-medium text-foreground">Username</label>
            <Input id="th-username" autoComplete="username" {...plain} maxLength={20} placeholder="e.g. penny.saver" value={username} onChange={typing(setUsername)} />
            <p className="text-xs text-muted-foreground">3–20 letters, numbers, dots or underscores.</p>
          </div>
        </>
      )}
      {error && <p role="alert" className="text-xs text-destructive">{error}</p>}
      <Button type="submit" size="lg" className="w-full" disabled={busy || !ready}>
        {busy ? <><Loader2 className="w-4 h-4 animate-spin" /> One moment…</> : <>{have ? 'Connect and sign in' : asking ? 'Send request' : 'Create account'} <ArrowRight className="w-4 h-4" /></>}
      </Button>
      <p className="text-center text-xs text-muted-foreground">
        {!person.existingOnly && (
          <>
            <button type="button" onClick={() => { setMode(have ? 'new' : 'have'); setError(''); }} className="font-semibold text-primary hover:underline">
              {have ? 'I’m new here' : 'I have an account'}
            </button>
            {' · '}
          </>
        )}
        <button type="button" onClick={() => onBack(null)} className="font-semibold text-primary hover:underline">Back to sign in</button>
      </p>
    </form>
  );
}
