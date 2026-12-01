import { useEffect, useState } from 'react';
import { Loader2, ArrowRight, Smartphone, ShieldCheck } from 'lucide-react';
import { FinanceProvider } from './context/FinanceContext.jsx';
import { useFinance } from './context/FinanceContext.jsx';
import { Sidebar } from './components/Layout/Sidebar.jsx';
import { Dashboard } from './components/Dashboard/Dashboard.jsx';
import { TransactionsView } from './components/Transactions/TransactionsView.jsx';
import { BudgetView } from './components/Budget/BudgetView.jsx';
import { SavingsView } from './components/Savings/SavingsView.jsx';
import { SubscriptionsView } from './components/Subscriptions/SubscriptionsView.jsx';
import { DebtView } from './components/Debt/DebtView.jsx';
import { SettingsView } from './components/Settings/SettingsView.jsx';
import { BankProvider } from './hooks/useBank.jsx';
import { Button } from './components/ui/button.jsx';
import { Input } from './components/ui/input.jsx';
import { Card, CardContent } from './components/ui/card.jsx';
import { Modal } from './components/Shared/Modal.jsx';
import { TransactionForm } from './components/Shared/TransactionForm.jsx';
import { BrandMark, ThemeToggle } from './components/Layout/Brand.jsx';

// ─── First-launch setup screen ────────────────────────────────────────────────

function SyncSetup() {
  const { createSession, switchSession } = useFinance();
  const [mode, setMode] = useState(null); // null | 'join'
  const [code, setCode] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  async function handleJoin() {
    const c = code.trim().toLowerCase();
    if (!c) return;
    setLoading(true);
    setError('');
    try {
      const res = await fetch(`/api/load?sessionId=${encodeURIComponent(c)}`);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const { data } = await res.json();
      if (data && Object.keys(data).length > 0) {
        switchSession(c);
      } else {
        setError('No data found for that code. Double-check it and try again.');
        setLoading(false);
      }
    } catch {
      setError('Connection error. Check your internet and try again.');
      setLoading(false);
    }
  }

  return (
    <div className="min-h-screen flex flex-col items-center justify-center p-5 relative">
      <ThemeToggle className="absolute right-4" style={{ top: 'calc(1rem + env(safe-area-inset-top, 0px))' }} />
      <div className="w-full max-w-sm space-y-6">
        {/* Brand mark */}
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

        {/* Privacy pill */}
        <div className="flex items-center justify-center gap-4 text-xs text-muted-foreground">
          <span className="flex items-center gap-1.5"><ShieldCheck className="w-3.5 h-3.5 text-income" /> No account needed</span>
          <span className="flex items-center gap-1.5"><Smartphone className="w-3.5 h-3.5 text-primary" /> Syncs across devices</span>
        </div>

        {/* Action card */}
        <Card>
          <CardContent className="pt-5 space-y-3">
            {!mode ? (
              <>
                <Button className="w-full" size="lg" onClick={createSession}>
                  Start fresh
                  <ArrowRight className="w-4 h-4" />
                </Button>
                <Button className="w-full" size="lg" variant="outline" onClick={() => setMode('join')}>
                  I have a sync code
                </Button>
              </>
            ) : (
              <div className="space-y-3">
                <div className="space-y-1.5">
                  <label className="text-sm font-medium text-foreground">Enter your sync code</label>
                  <p className="text-xs text-muted-foreground">
                    Find it under More → Backup & Sync on your other device.
                  </p>
                  <Input
                    autoFocus
                    className="font-mono"
                    placeholder="e.g. pqr-048271"
                    value={code}
                    onChange={e => { setCode(e.target.value); setError(''); }}
                    onKeyDown={e => e.key === 'Enter' && handleJoin()}
                  />
                  {error && <p className="text-xs text-destructive">{error}</p>}
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <Button variant="outline" onClick={() => { setMode(null); setError(''); setCode(''); }}>
                    Back
                  </Button>
                  <Button onClick={handleJoin} disabled={loading || !code.trim()}>
                    {loading ? <><Loader2 className="w-4 h-4 animate-spin" /> Loading…</> : 'Load my data'}
                  </Button>
                </div>
              </div>
            )}
          </CardContent>
        </Card>

        <p className="text-center eyebrow !normal-case !tracking-normal !text-[11px]">
          Your data stays private. No tracking, no ads, no account required.
        </p>
      </div>
    </div>
  );
}

// ─── Main app shell ───────────────────────────────────────────────────────────

// Each page has its own address (#/debt, #/budget…) so refresh keeps your place and the
// browser / swipe-back gesture moves between pages.
const PAGES = ['dashboard', 'transactions', 'budget', 'savings', 'subscriptions', 'debt', 'settings'];
const pageFromHash = () => {
  const id = window.location.hash.replace(/^#\/?/, '');
  return PAGES.includes(id) ? id : 'dashboard';
};

function AppShell() {
  const [page, setPage] = useState(pageFromHash);
  const [quickAdd, setQuickAdd] = useState(false);
  const { dispatch } = useFinance();

  useEffect(() => {
    const onHash = () => { setPage(pageFromHash()); window.scrollTo({ top: 0 }); };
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
    settings:      <SettingsView />,
  };

  function navigate(id) {
    if (id === page) { window.scrollTo({ top: 0, behavior: 'smooth' }); return; }
    window.location.hash = id === 'dashboard' ? '' : `/${id}`; // hashchange updates the page
  }

  return (
    <div className="flex min-h-screen">
      <Sidebar current={page} onChange={navigate} onQuickAdd={() => setQuickAdd(true)} />
      <main
        className="flex-1 min-w-0 pb-28 md:pb-0 pt-[calc(3.5rem+env(safe-area-inset-top,0px))] md:pt-0"
      >
        <div className="max-w-[1320px] mx-auto px-4 sm:px-6 lg:px-8 xl:px-10 py-6 md:py-8 lg:py-10">
          <div key={page} className="animate-fade-in">
            {views[page] ?? views.dashboard}
          </div>
        </div>
      </main>

      {quickAdd && (
        <Modal title="Add transaction" onClose={() => setQuickAdd(false)}>
          <TransactionForm
            onSave={(data) => { dispatch({ type: 'ADD_TRANSACTION', payload: data }); setQuickAdd(false); }}
            onCancel={() => setQuickAdd(false)}
          />
        </Modal>
      )}
    </div>
  );
}

function AppRouter() {
  const { sessionId } = useFinance();
  if (!sessionId) return <SyncSetup />;
  return <BankProvider><AppShell /></BankProvider>;
}

export default function App() {
  return (
    <FinanceProvider>
      <AppRouter />
    </FinanceProvider>
  );
}
