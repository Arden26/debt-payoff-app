import { Suspense, useEffect, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { useTheme } from './hooks/useTheme.js';
import { useScrolledFlag, reducedMotion } from './lib/motion.js';
import { Loader2, ArrowRight, ShieldCheck, MailCheck } from 'lucide-react';
import { FinanceProvider, useFinance } from './context/FinanceContext.jsx';
import { notify } from './lib/notify.js';
import { track } from './lib/usage.js';
import { BankProvider } from './hooks/useBank.jsx';
import { useWalletTaps } from './hooks/useWalletTaps.js';
import { useEmailAlerts } from './hooks/useEmailAlerts.js';
import { Notices } from './components/ux/Notices.jsx';
import { ConfirmSheet } from './components/ux/ConfirmSheet.jsx';
import { SaveBanner } from './components/Sync/SaveBanner.jsx';
import { syncMessage } from './utils/syncStatus.js';
import { PaycheckPrompt, offerSplit } from './components/Split/Paycheck.jsx';
import { WhatsNewOnUpdate } from './components/WhatsNew/WhatsNew.jsx';
import { AuthProvider, useAuth, resetTokenFromHash, inviteTokenFromHash, checkInvite, REQUESTED } from './hooks/useAuth.jsx';
import { Tour } from './components/Guide/Tour.jsx';
import { RecoveryCodeSheet } from './components/Auth/RecoveryCodeSheet.jsx';
import { TrailheadButton, TrailheadForgot, TrailheadReset, TrailheadWelcome } from './components/Auth/TrailheadWelcome.jsx';
import { CombineSheet } from './components/Settings/CombineSheet.jsx';
import { RETURN_NOTICES, takeReturn } from './lib/trailhead.js';
import { InstallLink } from './components/Install/InstallSteps.jsx';
import { inApp } from './lib/iosApp.js';
import { OpenOutside } from './components/Shared/OpenOutside.jsx';
import { embedded } from './lib/embedded.js';
import { Button } from './components/ui/button.jsx';
import { Input } from './components/ui/input.jsx';
import { Card, CardContent } from './components/ui/card.jsx';
import { BrandMark, ThemeToggle } from './components/Layout/Brand.jsx';
import { AuraShell } from './aura/AuraShell.jsx';
import { Today as AuraToday } from './aura/Today.jsx';
import { Budget as AuraBudget } from './aura/Budget.jsx';
import { DebtHero } from './aura/DebtHero.jsx';
import { AddSheet } from './aura/common.jsx';
import { useAuraModel } from './aura/model.js';
import { PulseShell } from './pulse/PulseShell.jsx';
import { Today as PulseToday, Budget as PulseBudget, DebtHero as PulseDebtHero } from './pulse/Pulse.jsx';
import { PageBoundary } from './components/ux/PageBoundary.jsx';
import { page as lazyPage, preloadPages } from './lib/pages.jsx';
import { Assistant } from './components/AI/Assistant.jsx';
import { PageSwitch, TAB_PAGES, useRememberPage } from './aura/More.jsx';

// ─── Sign-in screen ───────────────────────────────────────────────────────────

const TransactionsView = lazyPage(() => import('./components/Transactions/TransactionsView.jsx'), 'TransactionsView');
const SavingsView = lazyPage(() => import('./components/Savings/SavingsView.jsx'), 'SavingsView');
const PlannedView = lazyPage(() => import('./components/Planned/PlannedView.jsx'), 'PlannedView');
const ComingInView = lazyPage(() => import('./components/ComingIn/ComingInView.jsx'), 'ComingInView');
const SubscriptionsView = lazyPage(() => import('./components/Subscriptions/SubscriptionsView.jsx'), 'SubscriptionsView');
const DebtView = lazyPage(() => import('./components/Debt/DebtView.jsx'), 'DebtView');
const CheckInView = lazyPage(() => import('./components/Freedom/CheckInView.jsx'), 'CheckInView');
const MonthEndView = lazyPage(() => import('./components/MonthEnd/MonthEndView.jsx'), 'MonthEndView');
const SplitView = lazyPage(() => import('./components/Split/SplitView.jsx'), 'SplitView');
const PlanView = lazyPage(() => import('./components/Split/IncomePlan.jsx'), 'PlanView');
const SettingsView = lazyPage(() => import('./components/Settings/SettingsView.jsx'), 'SettingsView');
const AdminView = lazyPage(() => import('./components/Admin/AdminView.jsx'), 'AdminView');

function LoginPage({ invite, returned }) {
  const { login, signup, signupMode } = useAuth();
  const [requested, setRequested] = useState(false);
  // Just back from Trailhead: 'new' (no account joined to it yet) or what went wrong.
  const [back, setBack] = useState(returned);
  const [mode, setMode] = useState(invite ? 'signup' : 'login'); // 'login' | 'signup' | 'recover' | 'forgot'
  // A dead link says so before anyone fills the form in.
  const [inviteOk, setInviteOk] = useState(null);
  useEffect(() => {
    if (!invite) return undefined;
    let cancelled = false;
    setInviteOk(null);
    setMode('signup');
    checkInvite(invite).then((ok) => { if (!cancelled) setInviteOk(ok); });
    return () => { cancelled = true; };
  }, [invite]);
  const [identifier, setIdentifier] = useState(''); // email or username (sign in) / email (sign up)
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  const ready = identifier.trim() && password && (mode === 'login' || username.trim());

  async function handleSubmit(e) {
    e.preventDefault();
    if (!ready) return;
    setLoading(true);
    setError('');
    const err = mode === 'login'
      ? await login(identifier.trim(), password)
      : await signup(identifier.trim(), username.trim(), password, invite);
    if (err === REQUESTED) { setRequested(true); setLoading(false); setPassword(''); return; }
    if (err) { setError(err); setLoading(false); }
  }

  // Without an invite link, signing up may only send a request (the owner's setting).
  const asking = mode === 'signup' && !invite && signupMode === 'approval';

  const switchMode = () => { setMode(mode === 'login' ? 'signup' : 'login'); setError(''); };
  const typing = (set) => (e) => { set(e.target.value); setError(''); };

  if (requested) {
    return (
      <AuthFrame>
        <div className="space-y-3 text-center">
          <h2 className="text-base font-semibold text-foreground">Request sent</h2>
          <p className="text-sm text-muted-foreground">Once it’s approved, sign in with the email and password you just chose. If you already have an account, sign in now.</p>
          <Button type="button" className="w-full" size="lg" onClick={() => { setRequested(false); setMode('login'); setError(''); }}>Back to sign in</Button>
        </div>
      </AuthFrame>
    );
  }
  if (back === 'new') return <AuthFrame><TrailheadWelcome onRequested={() => { setBack(null); setRequested(true); }} onBack={setBack} /></AuthFrame>;
  if (mode === 'recover') return <RecoverAccount initial={identifier.trim()} onBack={() => { setMode('login'); setError(''); }} onNoCode={() => setMode('forgot')} />;
  if (mode === 'forgot') return <ForgotPassword initial={identifier.includes('@') ? identifier.trim() : ''} onBack={() => { setMode('login'); setError(''); }} />;

  return (
    <AuthFrame>
            <form onSubmit={handleSubmit} className="space-y-3">
              <h2 className="text-base font-semibold text-foreground">
                {mode === 'login' ? 'Sign in' : asking ? 'Ask to join' : 'Create your account'}
              </h2>
              {asking && <p className="text-xs text-muted-foreground">Your account opens once it’s approved. Already invited? Use that email and you’re in right away.</p>}
              {mode === 'signup' && invite && (inviteOk === false
                ? <p role="alert" className="text-xs text-destructive">This invite link has expired or was already used. Ask for a new one.</p>
                : <p className="text-xs text-muted-foreground">You’ve been invited. Use any email you like.</p>)}
              <div className="space-y-1.5">
                <label htmlFor="identifier" className="text-sm font-medium text-foreground">
                  {mode === 'login' ? 'Email or username' : 'Email'}
                </label>
                <Input
                  id="identifier"
                  type={mode === 'login' ? 'text' : 'email'}
                  autoComplete={mode === 'login' ? 'username' : 'email'}
                  autoCapitalize="none"
                  autoCorrect="off"
                  spellCheck={false}
                  autoFocus={!inApp()} // the app would open with the keyboard already up
                  value={identifier}
                  onChange={typing(setIdentifier)}
                />
              </div>
              {mode === 'signup' && (
                <div className="space-y-1.5">
                  <label htmlFor="username" className="text-sm font-medium text-foreground">Username</label>
                  <Input
                    id="username"
                    autoComplete="username"
                    autoCapitalize="none"
                    autoCorrect="off"
                    spellCheck={false}
                    maxLength={20}
                    placeholder="e.g. penny.saver"
                    value={username}
                    onChange={typing(setUsername)}
                  />
                  <p className="text-xs text-muted-foreground">3–20 letters, numbers, dots or underscores. You can sign in with it.</p>
                </div>
              )}
              <div className="space-y-1.5">
                <div className="flex items-baseline justify-between gap-2">
                  <label htmlFor="password" className="text-sm font-medium text-foreground">Password</label>
                  {mode === 'login' && (
                    <button type="button" onClick={() => { setMode('recover'); setError(''); }} className="text-xs font-semibold text-primary hover:underline">
                      Forgot password?
                    </button>
                  )}
                </div>
                <Input
                  id="password"
                  type="password"
                  autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
                  minLength={mode === 'signup' ? 10 : undefined}
                  value={password}
                  onChange={typing(setPassword)}
                />
                {mode === 'signup' && <p className="text-xs text-muted-foreground">At least 10 characters.</p>}
              </div>
              {error && <p role="alert" className="text-xs text-destructive">{error}</p>}
              <Button type="submit" className="w-full" size="lg" disabled={loading || !ready}>
                {loading ? <><Loader2 className="w-4 h-4 animate-spin" /> One moment…</> : (
                  <>{mode === 'login' ? 'Sign in' : asking ? 'Send request' : 'Create account'} <ArrowRight className="w-4 h-4" /></>
                )}
              </Button>
            </form>
            <p className="text-center text-xs text-muted-foreground mt-4">
              {mode !== 'login' ? 'Already have an account? ' : signupMode === 'invite' || invite ? 'Been invited? ' : 'New here? '}
              <button type="button" onClick={switchMode} className="font-semibold text-primary hover:underline">
                {mode !== 'login' ? 'Sign in' : signupMode === 'approval' && !invite ? 'Ask to join' : 'Create your account'}
              </button>
            </p>
            <TrailheadButton invite={inviteOk === false ? null : invite} problem={back} />
    </AuthFrame>
  );
}

/** The sign-in screens' shared look: logo, one card, the privacy line. */
function AuthFrame({ children }) {
  return (
    <div className="min-h-screen flex flex-col items-center justify-center p-5 relative">
      <ThemeToggle className="absolute right-4" style={{ top: 'calc(1rem + env(safe-area-inset-top, 0px))' }} />
      <div className="w-full max-w-sm space-y-6">
        <div className="text-center space-y-4">
          <BrandMark className="mx-auto w-14 h-14" />
          <div>
            <h1 className="font-display text-4xl tracking-tight text-foreground">
              Finance<span className="font-hand text-[44px] text-peach-500 ml-0.5">OS</span>
            </h1>
            <p className="text-sm text-muted-foreground mt-2">
              Your money, <em className="font-display italic text-primary">quietly</em> in order.
            </p>
          </div>
        </div>

        <Card>
          <CardContent className="pt-5">{children}</CardContent>
        </Card>

        <p className="text-center text-xs"><InstallLink /></p>

        <p className="text-center text-xs text-muted-foreground flex items-center justify-center gap-1.5">
          <ShieldCheck className="w-3.5 h-3.5 text-income" /> Private. No ads, no third-party tracking.
        </p>
      </div>
    </div>
  );
}

/** "Forgot password?": the recovery code gets you back in, with no email needed. */
function RecoverAccount({ initial, onBack, onNoCode }) {
  const { recover, trailhead } = useAuth();
  const codeName = trailhead ? 'FinanceOS recovery code' : 'recovery code'; // Trailhead has a recovery key of its own
  const [login, setLogin] = useState(initial);
  const [code, setCode] = useState('');
  const [password, setPassword] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const ready = login.trim() && code.trim() && password.length >= 10;

  async function handleSubmit(e) {
    e.preventDefault();
    if (!ready) return;
    setLoading(true);
    setError('');
    const err = await recover(login.trim(), code.trim(), password);
    if (err) { setError(err); setLoading(false); return; }
    notify({ id: 'password-reset', title: 'New password saved.', text: 'You’re signed in here and signed out everywhere else.' });
  }

  const typing = (set) => (e) => { set(e.target.value); setError(''); };
  const plain = { autoCapitalize: 'none', autoCorrect: 'off', spellCheck: false };

  return (
    <AuthFrame>
      <form onSubmit={handleSubmit} className="space-y-3">
        <h2 className="text-base font-semibold text-foreground">Forgot your password?</h2>
        <p className="text-sm text-muted-foreground">Use the {codeName} you saved to choose a new one.</p>
        <div className="space-y-1.5">
          <label htmlFor="recover-login" className="text-sm font-medium text-foreground">Email or username</label>
          <Input id="recover-login" autoComplete="username" {...plain} autoFocus value={login} onChange={typing(setLogin)} />
        </div>
        <div className="space-y-1.5">
          <label htmlFor="recover-code" className="text-sm font-medium text-foreground">{codeName[0].toUpperCase() + codeName.slice(1)}</label>
          <Input id="recover-code" autoComplete="off" {...plain} placeholder="XXXX-XXXX-XXXX-XXXX" className="font-mono uppercase" value={code} onChange={typing(setCode)} />
        </div>
        <div className="space-y-1.5">
          <label htmlFor="recover-password" className="text-sm font-medium text-foreground">New password</label>
          <Input id="recover-password" type="password" autoComplete="new-password" minLength={10} value={password} onChange={typing(setPassword)} />
          <p className="text-xs text-muted-foreground">At least 10 characters.</p>
        </div>
        {error && <p role="alert" className="text-xs text-destructive">{error}</p>}
        <Button type="submit" className="w-full" size="lg" disabled={loading || !ready}>
          {loading ? <><Loader2 className="w-4 h-4 animate-spin" /> One moment…</> : <>Save and sign in <ArrowRight className="w-4 h-4" /></>}
        </Button>
        <p className="text-center text-xs text-muted-foreground">
          <button type="button" onClick={onNoCode} className="font-semibold text-primary hover:underline">No code?</button>
          {' · '}
          <button type="button" onClick={onBack} className="font-semibold text-primary hover:underline">Back to sign in</button>
        </p>
      </form>
      <TrailheadForgot />
    </AuthFrame>
  );
}

/** No recovery code: emails a one-time link. Never says whether the account exists. */
function ForgotPassword({ initial, onBack }) {
  const { forgotPassword } = useAuth();
  const [login, setLogin] = useState(initial);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [sent, setSent] = useState(null); // null | { email: boolean }

  async function handleSubmit(e) {
    e.preventDefault();
    if (!login.trim()) return;
    setLoading(true);
    setError('');
    const res = await forgotPassword(login.trim());
    setLoading(false);
    if (res.error) setError(res.error);
    else setSent(res);
  }

  return (
    <AuthFrame>
      {sent ? (
        <div className="space-y-3" role="status">
          <h2 className="text-base font-semibold text-foreground flex items-center gap-2">
            {sent.email ? <><MailCheck className="w-5 h-5 text-income" /> Check your email</> : 'Ask for a reset link'}
          </h2>
          <p className="text-sm text-muted-foreground">
            {sent.email
              ? 'If that account exists, a link to choose a new password is on its way. It works once, for 1 hour. Check spam too.'
              : 'Reset emails aren’t switched on yet. Ask the person who invited you for a reset link; it works once, for 24 hours.'}
          </p>
          <Button type="button" variant="outline" className="w-full" onClick={onBack}>Back to sign in</Button>
        </div>
      ) : (
        <form onSubmit={handleSubmit} className="space-y-3">
          <h2 className="text-base font-semibold text-foreground">Forgot your password?</h2>
          <p className="text-sm text-muted-foreground">Enter your email or username and we’ll email you a link to choose a new one.</p>
          <div className="space-y-1.5">
            <label htmlFor="forgot-login" className="text-sm font-medium text-foreground">Email or username</label>
            <Input
              id="forgot-login"
              type="text"
              autoComplete="username"
              autoCapitalize="none"
              autoCorrect="off"
              spellCheck={false}
              autoFocus
              value={login}
              onChange={(e) => { setLogin(e.target.value); setError(''); }}
            />
          </div>
          {error && <p role="alert" className="text-xs text-destructive">{error}</p>}
          <Button type="submit" className="w-full" size="lg" disabled={loading || !login.trim()}>
            {loading ? <><Loader2 className="w-4 h-4 animate-spin" /> One moment…</> : <>Send reset link <ArrowRight className="w-4 h-4" /></>}
          </Button>
          <p className="text-center text-xs text-muted-foreground">
            Remembered it?{' '}
            <button type="button" onClick={onBack} className="font-semibold text-primary hover:underline">Sign in</button>
          </p>
        </form>
      )}
    </AuthFrame>
  );
}

/** Opened from a reset link (/#reset=…): choose a new password, then you're signed in. */
function ResetPassword({ token, onDone }) {
  const { resetPassword } = useAuth();
  const [password, setPassword] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  async function handleSubmit(e) {
    e.preventDefault();
    if (password.length < 10) return;
    setLoading(true);
    setError('');
    const err = await resetPassword(token, password);
    if (err) { setError(err); setLoading(false); return; }
    notify({ id: 'password-reset', title: 'New password saved.', text: 'You’re signed in here and signed out everywhere else.' });
    onDone();
  }

  return (
    <AuthFrame>
      <form onSubmit={handleSubmit} className="space-y-3">
        <h2 className="text-base font-semibold text-foreground">Choose a new password</h2>
        <div className="space-y-1.5">
          <label htmlFor="new-password" className="text-sm font-medium text-foreground">New password</label>
          <Input
            id="new-password"
            type="password"
            autoComplete="new-password"
            minLength={10}
            autoFocus
            value={password}
            onChange={(e) => { setPassword(e.target.value); setError(''); }}
          />
          <p className="text-xs text-muted-foreground">At least 10 characters. Every other device gets signed out.</p>
        </div>
        {error && <p role="alert" className="text-xs text-destructive">{error}</p>}
        <Button type="submit" className="w-full" size="lg" disabled={loading || password.length < 10}>
          {loading ? <><Loader2 className="w-4 h-4 animate-spin" /> One moment…</> : <>Save and sign in <ArrowRight className="w-4 h-4" /></>}
        </Button>
        <p className="text-center text-xs text-muted-foreground">
          <button type="button" onClick={onDone} className="font-semibold text-primary hover:underline">Cancel</button>
        </p>
      </form>
    </AuthFrame>
  );
}

// ─── Main app shell ───────────────────────────────────────────────────────────

// Each page has its own address (#/debt, #/budget…) so refresh keeps your place and the
// browser / swipe-back gesture moves between pages.
const PAGES = ['dashboard', 'transactions', 'budget', 'savings', 'income', 'planned', 'subscriptions', 'debt', 'plan', 'split', 'checkin', 'recap', 'settings', 'admin'];
// The tab bar's pages. Like an iPhone app's tabs, each keeps its place, and in the home-screen app
// switching to one adds no history, so swiping back doesn't walk through every tab you tapped.
const isTouchDevice = () => document.documentElement.classList.contains('touch');
const inHomeScreenApp = () => isTouchDevice() && document.documentElement.classList.contains('standalone');
// Old addresses that moved: What you can afford is now part of the Plan page.
const MOVED = { afford: 'plan', 'admin/bugs': 'admin' };
const pageFromHash = () => {
  const raw = window.location.hash.replace(/^#\/?/, '');
  const id = MOVED[raw] ?? raw;
  return PAGES.includes(id) ? id : 'dashboard';
};

/** Holds the page's place for the moment its code takes to arrive. */
const PageLoading = () => <div className="min-h-[70vh]" aria-busy="true" />;

function AppShell({ returned }) {
  const [page, setPage] = useState(pageFromHash);
  const [quickAdd, setQuickAdd] = useState(false);
  const { layout } = useTheme();
  const { account } = useAuth();
  const { dbStatus, state, dispatch, synced } = useFinance();
  const [combining, setCombining] = useState(returned === 'merge');
  useScrolledFlag();
  useWalletTaps();
  useEmailAlerts();
  useEffect(() => { preloadPages(); }, []);

  // The sync dot is only a colour. Say it in words when it changes to something that matters.
  const lastSync = useRef(dbStatus);
  useEffect(() => {
    const was = lastSync.current;
    lastSync.current = dbStatus;
    const msg = syncMessage(dbStatus, was);
    if (!msg) return;
    const cut = msg.indexOf('. ');
    notify({
      id: 'sync',
      title: cut > 0 ? msg.slice(0, cut + 1) : msg,
      text: cut > 0 ? msg.slice(cut + 2) : undefined,
      tone: dbStatus === 'connected' ? 'done' : dbStatus === 'offline' ? 'info' : 'error',
      icon: dbStatus === 'connected' ? undefined : 'cloud-off',
    });
  }, [dbStatus]);

  // Accounts from before recovery codes: say so once on this device.
  useEffect(() => {
    if (account?.recovery !== false) return;
    try {
      if (localStorage.getItem('financeos_recovery_nudged')) return;
      localStorage.setItem('financeos_recovery_nudged', '1');
    } catch { return; }
    notify({
      id: 'recovery',
      title: 'Save a recovery code',
      text: 'It gets you back in if you forget your password.',
      tone: 'info',
      duration: 9000,
      action: { label: 'Make one', onClick: () => { window.location.hash = '/settings'; } },
    });
  }, [account?.recovery]);

  // Back from Trailhead after connecting in Settings.
  useEffect(() => {
    if (RETURN_NOTICES[returned]) notify({ id: 'trailhead', duration: 7000, ...RETURN_NOTICES[returned] });
  }, [returned]);

  // Said once per account, on whichever device opens first, and only after the owner turns it on.
  const tellTrailhead = synced && account?.trailhead?.notice && !account.trailhead.linked && !state.settings.trailheadTold && !returned;
  useEffect(() => {
    if (!tellTrailhead) return;
    notify({
      id: 'trailhead',
      title: 'New: Trailhead Connect',
      text: 'Sign in with one tap. Set it up now, or any time in Settings.',
      tone: 'info',
      duration: 0,
      action: { label: 'Connect', onClick: () => { window.location.hash = '/settings'; } },
      onClose: () => dispatch({ type: 'UPDATE_SETTINGS', payload: { trailheadTold: true } }),
    });
  }, [tellTrailhead, dispatch]);

  // The owner hears about people waiting to join as soon as the app opens.
  useEffect(() => {
    const n = account?.requests;
    if (!n) return;
    notify({
      id: 'join-requests',
      title: n === 1 ? 'Someone wants to join' : `${n} people want to join`,
      tone: 'info',
      duration: 9000,
      action: { label: 'Review', onClick: () => { window.location.hash = '/admin'; } },
    });
  }, [account?.requests]);

  // The admin panel is only for the owner (the server checks too); anyone else lands on Settings.
  const shown = page === 'admin' && !account?.admin ? 'settings' : page;

  useRememberPage(shown);

  // Count page visits for the owner's "most used" list (page names only).
  useEffect(() => { if (shown !== 'admin') track(`page:${shown}`); }, [shown]);

  const scrolls = useRef({});
  const current = useRef(page);
  useEffect(() => {
    const onHash = () => {
      const next = pageFromHash();
      scrolls.current[current.current] = window.scrollY;
      current.current = next;
      const top = isTouchDevice() && TAB_PAGES.includes(next) ? scrolls.current[next] ?? 0 : 0;
      const scroll = () => window.scrollTo({ top, behavior: 'instant' });
      // Again a frame later: a page can still be growing to its full height as it appears.
      const go = () => { flushSync(() => setPage(next)); scroll(); if (top) requestAnimationFrame(scroll); };
      // Pages morph into each other (the header band reshapes, the content slides) where the
      // browser supports view transitions.
      if (document.documentElement.dataset.theme && document.startViewTransition && !reducedMotion()) {
        // Tapping tabs quickly skips the transition still running. That's expected, so its
        // promises' "Transition was skipped" rejections are not errors.
        let went = false;
        const once = () => { if (!went) { went = true; go(); } };
        const vt = document.startViewTransition(once);
        const ignore = () => {};
        vt.ready?.catch(ignore);
        vt.finished?.catch(ignore);
        vt.updateCallbackDone?.catch(ignore);
        // Safari can stall one, and no tap gets through until it ends. Then change the page without it.
        const stalled = setTimeout(() => { vt.skipTransition(); if (current.current === next) once(); }, 1000);
        vt.finished?.then(() => clearTimeout(stalled), ignore);
      } else go();
    };
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, []);

  // Today, Budget and Debt's top are each style's own; the other pages are shared.
  const views = {
    transactions:  <TransactionsView />,
    savings:       <SavingsView />,
    income:        <ComingInView />,
    planned:       <PlannedView onNavigate={(id) => navigate(id)} />,
    subscriptions: <SubscriptionsView />,
    debt:          <DebtView />,
    plan:          <PlanView />,
    split:         <SplitView />,
    checkin:       <CheckInView onNavigate={(id) => navigate(id)} />,
    recap:         <MonthEndView onNavigate={(id) => navigate(id)} />,
    settings:      <SettingsView onNavigate={(id) => navigate(id)} />,
    admin:         embedded() ? <OpenOutside className="card" title="Admin panel" page="admin" />
      : <Suspense fallback={null}><AdminView onBack={() => navigate('settings')} /></Suspense>,
  };

  function navigate(id) {
    if (id === page) { window.scrollTo({ top: 0, behavior: 'smooth' }); return; }
    const hash = id === 'dashboard' ? '' : `/${id}`;
    // hashchange updates the page either way
    if (inHomeScreenApp() && TAB_PAGES.includes(id)) window.location.replace(`#${hash}`);
    else window.location.hash = hash;
  }

  const props = { page: shown, navigate, quickAdd, setQuickAdd, views };
  const app = layout === 'pulse' ? <PulseApp {...props} />
    : <AuraApp {...props} />;
  return <>{app}<Assistant page={shown} /><SaveBanner /><PaycheckPrompt /><WhatsNewOnUpdate />{combining && <CombineSheet onClose={() => setCombining(false)} />}<ConfirmSheet /><Notices /></>;
}

/** The app in the Aura style: its own frame, its own Today, Budget and Debt hero, its own add sheet. */
function AuraApp({ page, navigate, quickAdd, setQuickAdd, views }) {
  const model = useAuraModel();
  const tone = page === 'debt' ? 'debt'
    : page === 'budget' ? (model.budget.overCats.length ? 'over' : 'ok')
    : page === 'dashboard' ? model.status
    : 'calm';
  const view = page === 'dashboard' ? <AuraToday model={model} go={navigate} onAdd={(preset) => setQuickAdd(preset && preset.type ? preset : true)} />
    : page === 'budget' ? <AuraBudget />
    : page === 'debt' ? <DebtView header={(openAdd) => <DebtHero model={model} onAddDebt={openAdd} />} />
    : views[page];
  return (
    <AuraShell page={page} onNavigate={navigate} onAdd={() => setQuickAdd(true)} tone={tone}>
      <PageSwitch page={page} onGo={navigate} />
      <div key={page} className={`au-view au-view-${page}`}><PageBoundary><Suspense fallback={<PageLoading />}>{view}</Suspense></PageBoundary></div>
      {quickAdd && (
        <div className="au">
          <AddSheet
            preset={typeof quickAdd === 'object' ? quickAdd : undefined}
            onClose={() => setQuickAdd(false)}
            onSaved={(t) => { if (t.type === 'income') offerSplit(Number(t.amount)); }}
            savedText="Logged"
          />
        </div>
      )}
    </AuraShell>
  );
}

/** The app in the Pulse style: a rolling balance, live interest, charts you can scrub. */
function PulseApp({ page, navigate, quickAdd, setQuickAdd, views }) {
  const model = useAuraModel();
  const add = (preset) => setQuickAdd(preset && preset.type ? preset : true);
  const view = page === 'dashboard' ? <PulseToday model={model} go={navigate} onAdd={add} />
    : page === 'budget' ? <PulseBudget />
    : page === 'debt' ? <DebtView header={(openAdd) => <PulseDebtHero model={model} onAddDebt={openAdd} />} />
    : views[page];
  return (
    <PulseShell page={page} onNavigate={navigate} onAdd={() => setQuickAdd(true)}>
      <PageSwitch page={page} onGo={navigate} />
      <div key={page} className={`ps-view ps-view-${page}`}><PageBoundary><Suspense fallback={<PageLoading />}>{view}</Suspense></PageBoundary></div>
      {quickAdd && (
        <div className="au">
          <AddSheet
            preset={typeof quickAdd === 'object' ? quickAdd : undefined}
            onClose={() => setQuickAdd(false)}
            onSaved={(t) => { if (t.type === 'income') offerSplit(Number(t.amount)); }}
            savedText="Logged"
          />
        </div>
      )}
    </PulseShell>
  );
}

function AppRouter() {
  const { status } = useAuth();
  // Back from Trailhead: /?trailhead=<what happened>.
  const [returned] = useState(takeReturn);
  const [choosing, setChoosing] = useState(returned === 'reset');
  // A password reset link wins over everything, even when this device is signed in to another account.
  const [resetToken, setResetToken] = useState(() => resetTokenFromHash());
  const endReset = () => {
    // Take the token out of the address bar and history so it isn't left behind.
    try { window.history.replaceState(null, '', `${window.location.pathname}${window.location.search}#/dashboard`); } catch { /* ignore */ }
    setResetToken(null);
  };
  // An invite link (/#invite=…) opens "Create your account"; it can also arrive in an open tab.
  const [invite, setInvite] = useState(() => inviteTokenFromHash());
  useEffect(() => {
    const onHash = () => { const t = inviteTokenFromHash(); if (t) setInvite(t); };
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, []);
  useEffect(() => {
    if (status !== 'signedIn' || !invite) return;
    // Take the token out of the address bar. After signing up with it there's nothing to say.
    const unused = inviteTokenFromHash() === invite;
    if (unused) {
      try { window.history.replaceState(null, '', `${window.location.pathname}${window.location.search}#/dashboard`); } catch { /* ignore */ }
      notify({ id: 'invite-signed-in', title: 'You’re already signed in.', text: 'That invite link is for someone new, so it wasn’t used.' });
    }
    setInvite(null);
  }, [status, invite]);
  if (resetToken && status !== 'loading') return <ResetPassword token={resetToken} onDone={endReset} />;
  if (status === 'loading') {
    return (
      <div className="min-h-screen flex items-center justify-center">
        <BrandMark className="w-12 h-12 animate-pulse" />
      </div>
    );
  }
  if (choosing) return <AuthFrame><TrailheadReset onDone={() => setChoosing(false)} /></AuthFrame>;
  if (status !== 'signedIn') return <LoginPage invite={invite} returned={returned} />;
  return (
    <FinanceProvider>
      <BankProvider><AppShell returned={returned} /></BankProvider>
      <RecoveryCodeSheet />
      <Tour />
    </FinanceProvider>
  );
}

export default function App() {
  return (
    <AuthProvider>
      <AppRouter />
    </AuthProvider>
  );
}
