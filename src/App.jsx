import { useEffect, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { useTheme } from './hooks/useTheme.js';
import { useReveal, useScrolledFlag, reducedMotion } from './lib/motion.js';
import { Loader2, ArrowRight, ShieldCheck } from 'lucide-react';
import { FinanceProvider } from './context/FinanceContext.jsx';
import { useFinance } from './context/FinanceContext.jsx';
import { Sidebar } from './components/Layout/Sidebar.jsx';
import { Dashboard } from './components/Dashboard/Dashboard.jsx';
import { TransactionsView } from './components/Transactions/TransactionsView.jsx';
import { BudgetView } from './components/Budget/BudgetView.jsx';
import { SavingsView } from './components/Savings/SavingsView.jsx';
import { SubscriptionsView } from './components/Subscriptions/SubscriptionsView.jsx';
import { DebtView } from './components/Debt/DebtView.jsx';
import { SplitView } from './components/Split/SplitView.jsx';
import { PlanView } from './components/Split/IncomePlan.jsx';
import { SettingsView } from './components/Settings/SettingsView.jsx';
import { BankProvider } from './hooks/useBank.jsx';
import { SaveBanner } from './components/Sync/SaveBanner.jsx';
import { PaycheckPrompt, offerSplit } from './components/Split/Paycheck.jsx';
import { WhatsNewOnUpdate } from './components/WhatsNew/WhatsNew.jsx';
import { AuthProvider, useAuth } from './hooks/useAuth.jsx';
import { Button } from './components/ui/button.jsx';
import { Input } from './components/ui/input.jsx';
import { Card, CardContent } from './components/ui/card.jsx';
import { Modal } from './components/Shared/Modal.jsx';
import { TransactionForm } from './components/Shared/TransactionForm.jsx';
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
import { Today as TideToday, Budget as TideBudget, DebtHero as TideDebtHero } from './tide/Tide.jsx';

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
          <ShieldCheck className="w-3.5 h-3.5 text-income" /> Private. No tracking, no ads.
        </p>
      </div>
    </div>
  );
}

// ─── Main app shell ───────────────────────────────────────────────────────────

// Each page has its own address (#/debt, #/budget…) so refresh keeps your place and the
// browser / swipe-back gesture moves between pages.
const PAGES = ['dashboard', 'transactions', 'budget', 'savings', 'subscriptions', 'debt', 'plan', 'split', 'settings'];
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
  const { dispatch } = useFinance();
  const { layout } = useTheme();
  const designed = layout !== 'classic';
  const pageRef = useRef(null);
  useReveal(pageRef, page, designed);
  useScrolledFlag();

  useEffect(() => {
    const onHash = () => {
      const go = () => { setPage(pageFromHash()); window.scrollTo({ top: 0 }); };
      // Styles with their own layout morph between pages (the header band reshapes, the
      // content slides) where the browser supports view transitions.
      if (document.documentElement.dataset.theme && document.startViewTransition && !reducedMotion()
        && document.documentElement.dataset.layout !== 'classic') {
        document.startViewTransition(() => flushSync(go));
      } else go();
    };
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, []);

  const views = {
    dashboard:     <Dashboard onNavigate={(id) => navigate(id)} onQuickAdd={() => setQuickAdd(true)} />,
    transactions:  <TransactionsView />,
    budget:        <BudgetView />,
    savings:       <SavingsView />,
    subscriptions: <SubscriptionsView />,
    debt:          <DebtView />,
    plan:          <PlanView />,
    split:         <SplitView />,
    settings:      <SettingsView />,
  };

  function navigate(id) {
    if (id === page) { window.scrollTo({ top: 0, behavior: 'smooth' }); return; }
    window.location.hash = id === 'dashboard' ? '' : `/${id}`; // hashchange updates the page
  }

  if (layout === 'envelope') {
    return <EnvelopeApp page={page} navigate={navigate} quickAdd={quickAdd} setQuickAdd={setQuickAdd} views={views} />;
  }
  if (layout === 'tide') {
    return <TideApp page={page} navigate={navigate} quickAdd={quickAdd} setQuickAdd={setQuickAdd} views={views} />;
  }
  if (layout === 'aura') {
    return <AuraApp page={page} navigate={navigate} quickAdd={quickAdd} setQuickAdd={setQuickAdd} views={views} />;
  }

  return (
    <div className="flex min-h-screen">
      <Sidebar current={page} onChange={navigate} onQuickAdd={() => setQuickAdd(true)} />
      <main
        className="app-main flex-1 min-w-0 pb-28 md:pb-0 pt-[calc(3.5rem+env(safe-area-inset-top,0px))] md:pt-0"
      >
        <div ref={pageRef} className="app-page max-w-[1320px] mx-auto px-4 sm:px-6 lg:px-8 xl:px-10 py-6 md:py-8 lg:py-10">
          <SaveBanner />
          <div key={page} className="animate-fade-in">
            {views[page] ?? views.dashboard}
          </div>
        </div>
      </main>

      <WhatsNewOnUpdate />
      <PaycheckPrompt />

      {quickAdd && (
        <Modal title="Add transaction" onClose={() => setQuickAdd(false)}>
          <TransactionForm
            onSave={(data) => {
              dispatch({ type: 'ADD_TRANSACTION', payload: data });
              setQuickAdd(false);
              if (data.type === 'income') offerSplit(Number(data.amount));
            }}
            onCancel={() => setQuickAdd(false)}
          />
        </Modal>
      )}
    </div>
  );
}

/** The app in the Aura style: its own frame, its own Today, Budget and Debt hero, its own add sheet. */
function AuraApp({ page, navigate, quickAdd, setQuickAdd, views }) {
  const model = useAuraModel();
  const tone = page === 'debt' ? 'debt'
    : page === 'budget' ? (model.budget.overCats.length ? 'over' : 'ok')
    : page === 'dashboard' ? model.status
    : 'calm';
  const view = page === 'dashboard' ? <AuraToday model={model} go={navigate} />
    : page === 'budget' ? <AuraBudget />
    : page === 'debt' ? <DebtView header={(openAdd) => <DebtHero model={model} onAddDebt={openAdd} />} />
    : views[page] ?? views.dashboard;
  return (
    <AuraShell page={page} onNavigate={navigate} onAdd={() => setQuickAdd(true)} tone={tone}>
      <SaveBanner />
      <div key={page} className={`au-view au-view-${page}`}>{view}</div>
      <WhatsNewOnUpdate />
      <PaycheckPrompt />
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
    : views[page] ?? views.dashboard;
  return (
    <TideShell page={page} onNavigate={navigate} onAdd={() => setQuickAdd(true)} status={status}>
      <SaveBanner />
      <div key={page} className={`td-view td-view-${page}`}>{view}</div>
      <WhatsNewOnUpdate />
      <PaycheckPrompt />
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

/** The app in the Envelope style: the dark rail, the month in a sentence, envelopes you open. */
function EnvelopeApp({ page, navigate, quickAdd, setQuickAdd, views }) {
  const model = useAuraModel();
  const view = page === 'dashboard' ? <EnvToday model={model} go={navigate} />
    : page === 'budget' ? <EnvBudget />
    : page === 'debt' ? <DebtView header={(openAdd) => <EnvDebtHero model={model} onAddDebt={openAdd} />} />
    : views[page] ?? views.dashboard;
  return (
    <EnvelopeShell page={page} onNavigate={navigate} onAdd={() => setQuickAdd(true)}>
      <SaveBanner />
      <div key={page} className={`ev-view ev-view-${page}`}>{view}</div>
      <WhatsNewOnUpdate />
      <PaycheckPrompt />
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
