import { useEffect, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { useTheme } from './hooks/useTheme.js';
import { useScrolledFlag, reducedMotion } from './lib/motion.js';
import { Loader2, ArrowRight, ShieldCheck } from 'lucide-react';
import { FinanceProvider, useFinance } from './context/FinanceContext.jsx';
import { notify } from './lib/notify.js';
import { TransactionsView } from './components/Transactions/TransactionsView.jsx';
import { SavingsView } from './components/Savings/SavingsView.jsx';
import { PlannedView } from './components/Planned/PlannedView.jsx';
import { ComingInView } from './components/ComingIn/ComingInView.jsx';
import { SubscriptionsView } from './components/Subscriptions/SubscriptionsView.jsx';
import { DebtView } from './components/Debt/DebtView.jsx';
import { CheckInView } from './components/Freedom/CheckInView.jsx';
import { MonthEndView } from './components/MonthEnd/MonthEndView.jsx';
import { SplitView } from './components/Split/SplitView.jsx';
import { PlanView } from './components/Split/IncomePlan.jsx';
import { SettingsView } from './components/Settings/SettingsView.jsx';
import { AdminView } from './components/Admin/AdminView.jsx';
import { track } from './lib/usage.js';
import { BankProvider } from './hooks/useBank.jsx';
import { Notices } from './components/ux/Notices.jsx';
import { SaveBanner } from './components/Sync/SaveBanner.jsx';
import { syncMessage } from './utils/syncStatus.js';
import { PaycheckPrompt, offerSplit } from './components/Split/Paycheck.jsx';
import { WhatsNewOnUpdate } from './components/WhatsNew/WhatsNew.jsx';
import { AuthProvider, useAuth } from './hooks/useAuth.jsx';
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
import { EnvelopeShell } from './envelope/EnvelopeShell.jsx';
import { Today as EnvToday, Budget as EnvBudget, DebtHero as EnvDebtHero } from './envelope/Envelope.jsx';
import { TideShell } from './tide/TideShell.jsx';
import { PulseShell } from './pulse/PulseShell.jsx';
import { Today as PulseToday, Budget as PulseBudget, DebtHero as PulseDebtHero } from './pulse/Pulse.jsx';
import { Today as TideToday, Budget as TideBudget, DebtHero as TideDebtHero } from './tide/Tide.jsx';
import { PageBoundary } from './components/ux/PageBoundary.jsx';
import { Assistant } from './components/AI/Assistant.jsx';

// ─── Sign-in screen ───────────────────────────────────────────────────────────

function LoginPage() {
  const { login, signup } = useAuth();
  const [mode, setMode] = useState('login'); // 'login' | 'signup'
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
      : await signup(identifier.trim(), username.trim(), password);
    if (err) { setError(err); setLoading(false); }
  }

  const switchMode = () => { setMode(mode === 'login' ? 'signup' : 'login'); setError(''); };
  const typing = (set) => (e) => { set(e.target.value); setError(''); };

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
          <CardContent className="pt-5">
            <form onSubmit={handleSubmit} className="space-y-3">
              <h2 className="text-base font-semibold text-foreground">
                {mode === 'login' ? 'Sign in' : 'Create your account'}
              </h2>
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
                  autoFocus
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
                <label htmlFor="password" className="text-sm font-medium text-foreground">Password</label>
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
                  <>{mode === 'login' ? 'Sign in' : 'Create account'} <ArrowRight className="w-4 h-4" /></>
                )}
              </Button>
            </form>
            <p className="text-center text-xs text-muted-foreground mt-4">
              {mode === 'login' ? 'Been invited? ' : 'Already have an account? '}
              <button type="button" onClick={switchMode} className="font-semibold text-primary hover:underline">
                {mode === 'login' ? 'Create your account' : 'Sign in'}
              </button>
            </p>
          </CardContent>
        </Card>

        <p className="text-center text-xs text-muted-foreground flex items-center justify-center gap-1.5">
          <ShieldCheck className="w-3.5 h-3.5 text-income" /> Private. No ads, no third-party tracking.
        </p>
      </div>
    </div>
  );
}

// ─── Main app shell ───────────────────────────────────────────────────────────

// Each page has its own address (#/debt, #/budget…) so refresh keeps your place and the
// browser / swipe-back gesture moves between pages.
const PAGES = ['dashboard', 'transactions', 'budget', 'savings', 'income', 'planned', 'subscriptions', 'debt', 'plan', 'split', 'checkin', 'recap', 'settings', 'admin'];
// Old addresses that moved: What you can afford is now part of the Plan page.
const MOVED = { afford: 'plan' };
const pageFromHash = () => {
  const raw = window.location.hash.replace(/^#\/?/, '');
  const id = MOVED[raw] ?? raw;
  return PAGES.includes(id) ? id : 'dashboard';
};

function AppShell() {
  const [page, setPage] = useState(pageFromHash);
  const [quickAdd, setQuickAdd] = useState(false);
  const { layout } = useTheme();
  const { account } = useAuth();
  const { dbStatus } = useFinance();
  useScrolledFlag();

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

  // The admin panel is only for the owner (the server checks too); anyone else lands on Settings.
  const shown = page === 'admin' && !account?.admin ? 'settings' : page;

  // Count page visits for the owner's "most used" list (page names only).
  useEffect(() => { if (shown !== 'admin') track(`page:${shown}`); }, [shown]);

  useEffect(() => {
    const onHash = () => {
      const go = () => { setPage(pageFromHash()); window.scrollTo({ top: 0 }); };
      // Pages morph into each other (the header band reshapes, the content slides) where the
      // browser supports view transitions.
      if (document.documentElement.dataset.theme && document.startViewTransition && !reducedMotion()) {
        // Tapping tabs quickly skips the transition still running. That's expected, so its
        // promises' "Transition was skipped" rejections are not errors.
        const vt = document.startViewTransition(() => flushSync(go));
        const ignore = () => {};
        vt.ready?.catch(ignore);
        vt.finished?.catch(ignore);
        vt.updateCallbackDone?.catch(ignore);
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
    admin:         <AdminView onBack={() => navigate('settings')} />,
  };

  function navigate(id) {
    if (id === page) { window.scrollTo({ top: 0, behavior: 'smooth' }); return; }
    window.location.hash = id === 'dashboard' ? '' : `/${id}`; // hashchange updates the page
  }

  const props = { page: shown, navigate, quickAdd, setQuickAdd, views };
  const app = layout === 'envelope' ? <EnvelopeApp {...props} />
    : layout === 'tide' ? <TideApp {...props} />
    : layout === 'pulse' ? <PulseApp {...props} />
    : <AuraApp {...props} />;
  return <>{app}<Assistant page={shown} /><SaveBanner /><PaycheckPrompt /><WhatsNewOnUpdate /><Notices /></>;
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
      <div key={page} className={`au-view au-view-${page}`}><PageBoundary>{view}</PageBoundary></div>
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

/** The app in the Tide style: glass frame, the water tank on Today, its own Budget and Debt top. */
function TideApp({ page, navigate, quickAdd, setQuickAdd, views }) {
  const model = useAuraModel();
  const add = (preset) => setQuickAdd(preset && preset.type ? preset : true);
  const status = page === 'dashboard' ? model.status
    : page === 'budget' ? (model.budget.overCats.length ? 'over' : 'ok')
    : 'ok';
  const view = page === 'dashboard' ? <TideToday model={model} go={navigate} onAdd={add} />
    : page === 'budget' ? <TideBudget />
    : page === 'debt' ? <DebtView header={(openAdd) => <TideDebtHero model={model} onAddDebt={openAdd} />} />
    : views[page];
  return (
    <TideShell page={page} onNavigate={navigate} onAdd={() => setQuickAdd(true)} status={status}>
      <div key={page} className={`td-view td-view-${page}`}><PageBoundary>{view}</PageBoundary></div>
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
    </TideShell>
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
      <div key={page} className={`ps-view ps-view-${page}`}><PageBoundary>{view}</PageBoundary></div>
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

/** The app in the Envelope style: the dark rail, the month in a sentence, envelopes you open. */
function EnvelopeApp({ page, navigate, quickAdd, setQuickAdd, views }) {
  const model = useAuraModel();
  const view = page === 'dashboard' ? <EnvToday model={model} go={navigate} onAdd={(preset) => setQuickAdd(preset && preset.type ? preset : true)} />
    : page === 'budget' ? <EnvBudget />
    : page === 'debt' ? <DebtView header={(openAdd) => <EnvDebtHero model={model} onAddDebt={openAdd} />} />
    : views[page];
  return (
    <EnvelopeShell page={page} onNavigate={navigate} onAdd={() => setQuickAdd(true)}>
      <div key={page} className={`ev-view ev-view-${page}`}><PageBoundary>{view}</PageBoundary></div>
      {quickAdd && (
        <div className="au">
          <AddSheet
            preset={typeof quickAdd === 'object' ? quickAdd : undefined}
            onClose={() => setQuickAdd(false)}
            onSaved={(t) => { if (t.type === 'income') offerSplit(Number(t.amount)); }}
            savedText="In the envelope"
          />
        </div>
      )}
    </EnvelopeShell>
  );
}

function AppRouter() {
  const { status } = useAuth();
  if (status === 'loading') {
    return (
      <div className="min-h-screen flex items-center justify-center">
        <BrandMark className="w-12 h-12 animate-pulse" />
      </div>
    );
  }
  if (status !== 'signedIn') return <LoginPage />;
  return (
    <FinanceProvider>
      <BankProvider><AppShell /></BankProvider>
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
