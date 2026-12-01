import { useState } from 'react';
import { Loader2, ArrowRight, Smartphone, ShieldCheck } from 'lucide-react';
import { FinanceProvider } from './context/FinanceContext.jsx';
import { useFinance } from './context/FinanceContext.jsx';
import { Sidebar } from './components/Layout/Sidebar.jsx';
import { Dashboard } from './components/Dashboard/Dashboard.jsx';
import { TransactionsView } from './components/Transactions/TransactionsView.jsx';
import { BudgetView } from './components/Budget/BudgetView.jsx';
import { SavingsView } from './components/Savings/SavingsView.jsx';
import { SubscriptionsView } from './components/Subscriptions/SubscriptionsView.jsx';
import { CalendarView } from './components/Calendar/CalendarView.jsx';
import { DebtView } from './components/Debt/DebtView.jsx';
import { Button } from './components/ui/button.jsx';
import { Input } from './components/ui/input.jsx';
import { Card, CardContent } from './components/ui/card.jsx';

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
    <div className="min-h-screen bg-background flex flex-col items-center justify-center p-5">
      <div className="w-full max-w-sm space-y-6">
        {/* Brand mark */}
        <div className="text-center space-y-3">
          <div className="mx-auto w-16 h-16 rounded-2xl bg-primary flex items-center justify-center shadow-lg">
            <span className="text-primary-foreground text-2xl font-bold">F</span>
          </div>
          <div>
            <h1 className="text-2xl font-bold text-foreground">FinanceOS</h1>
            <p className="text-sm text-muted-foreground mt-1">
              Personal finance, privately managed.
            </p>
          </div>
        </div>

        {/* Privacy pill */}
        <div className="flex items-center justify-center gap-4 text-xs text-muted-foreground">
          <span className="flex items-center gap-1.5"><ShieldCheck className="w-3.5 h-3.5 text-emerald-500" /> No account needed</span>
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

        <p className="text-center text-[11px] text-muted-foreground">
          Your data stays private. No tracking, no ads, no account required.
        </p>
      </div>
    </div>
  );
}

// ─── Main app shell ───────────────────────────────────────────────────────────

function AppShell() {
  const [page, setPage] = useState('dashboard');

  const views = {
    dashboard:     <Dashboard onNavigate={setPage} />,
    transactions:  <TransactionsView />,
    budget:        <BudgetView />,
    savings:       <SavingsView />,
    subscriptions: <SubscriptionsView />,
    calendar:      <CalendarView />,
    debt:          <DebtView />,
  };

  return (
    <div className="flex min-h-screen bg-background">
      <Sidebar current={page} onChange={setPage} />
      <main className="flex-1 min-w-0 pb-24 lg:pb-0">
        <div className="max-w-4xl mx-auto px-4 sm:px-6 py-5 lg:py-6">
          {views[page] ?? views.dashboard}
        </div>
      </main>
    </div>
  );
}

function AppRouter() {
  const { sessionId } = useFinance();
  if (!sessionId) return <SyncSetup />;
  return <AppShell />;
}

export default function App() {
  return (
    <FinanceProvider>
      <AppRouter />
    </FinanceProvider>
  );
}
