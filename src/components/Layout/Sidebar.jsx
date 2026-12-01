import { useState } from 'react';
import {
  LayoutDashboard, ArrowUpDown, PieChart, PiggyBank,
  CreditCard, RefreshCw, Bell, Settings2,
  Download, Upload, Trash2, Wifi, WifiOff, Loader2,
  Smartphone, Copy, Check, ChevronRight, X
} from 'lucide-react';
import { useFinance } from '../../context/FinanceContext.jsx';
import { Sheet, SheetContent, SheetHeader, SheetTitle } from '../ui/sheet.jsx';
import { Button } from '../ui/button.jsx';
import { ReminderSettings } from '../Shared/ReminderSettings.jsx';
import { cn } from '../../lib/utils.js';

// ── Primary nav (always visible in bottom bar) ────────────────────────────────
const PRIMARY_NAV = [
  { id: 'dashboard',     label: 'Home',         Icon: LayoutDashboard },
  { id: 'transactions',  label: 'Transactions', Icon: ArrowUpDown },
  { id: 'budget',        label: 'Budget',       Icon: PieChart },
  { id: 'debt',          label: 'Debt',         Icon: CreditCard },
];

// ── Secondary nav (in "More" sheet) ──────────────────────────────────────────
const SECONDARY_NAV = [
  { id: 'savings',       label: 'Savings Goals', Icon: PiggyBank,    desc: 'Track savings targets' },
  { id: 'subscriptions', label: 'Recurring',     Icon: RefreshCw,    desc: 'Bills & subscriptions' },
];

// ── Desktop sidebar nav (all items) ──────────────────────────────────────────
const ALL_NAV = [
  { id: 'dashboard',     label: 'Dashboard',    Icon: LayoutDashboard },
  { id: 'transactions',  label: 'Transactions', Icon: ArrowUpDown },
  { id: 'budget',        label: 'Budget',       Icon: PieChart },
  { id: 'debt',          label: 'Debt Payoff',  Icon: CreditCard },
  { id: 'savings',       label: 'Savings',      Icon: PiggyBank },
  { id: 'subscriptions', label: 'Recurring',    Icon: RefreshCw },
];

// ── Sync status indicator ─────────────────────────────────────────────────────
function SyncBadge({ status, compact = false }) {
  if (status === 'connected') {
    return (
      <span className={cn('flex items-center gap-1.5 text-emerald-600', compact ? 'text-[10px]' : 'text-xs')}>
        <Wifi className="w-3 h-3" />
        {!compact && 'Synced'}
      </span>
    );
  }
  if (status === 'connecting') {
    return (
      <span className={cn('flex items-center gap-1.5 text-amber-500', compact ? 'text-[10px]' : 'text-xs')}>
        <Loader2 className="w-3 h-3 animate-spin" />
        {!compact && 'Syncing…'}
      </span>
    );
  }
  return (
    <span className={cn('flex items-center gap-1.5 text-muted-foreground', compact ? 'text-[10px]' : 'text-xs')}>
      <WifiOff className="w-3 h-3" />
      {!compact && 'Offline'}
    </span>
  );
}

// ── Data & Sync panel (used in both sidebar and More sheet) ───────────────────
function DataPanel({ onClose }) {
  const { exportData, exportTransactionsCSV, importData, resetAll, sessionId, switchSession, dbStatus } = useFinance();
  const [view, setView] = useState('menu'); // 'menu' | 'sync' | 'erase'
  const [newCode, setNewCode] = useState('');
  const [syncStatus, setSyncStatus] = useState(''); // '' | 'loading' | 'ok' | 'notfound' | 'error'
  const [copied, setCopied] = useState(false);

  function handleCopy() {
    if (!sessionId) return;
    navigator.clipboard?.writeText(sessionId).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    });
  }

  async function handleSwitch() {
    const code = newCode.trim().toLowerCase();
    if (!code) return;
    setSyncStatus('loading');
    try {
      const res = await fetch(`/api/load?sessionId=${encodeURIComponent(code)}`);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const { data } = await res.json();
      if (data && Object.keys(data).length > 0) {
        if (!window.confirm('Replace the data on this device with the data from the other device?')) {
          setSyncStatus('');
          return;
        }
        switchSession(code);
        setSyncStatus('ok');
        setTimeout(onClose, 600);
      } else {
        setSyncStatus('notfound');
      }
    } catch {
      setSyncStatus('error');
    }
  }

  if (view === 'sync') {
    return (
      <div className="p-5 space-y-5">
        <div className="flex items-center justify-between">
          <h3 className="font-semibold text-foreground">Sync Across Devices</h3>
          <SyncBadge status={dbStatus} />
        </div>

        {/* Your code */}
        <div className="space-y-2">
          <p className="text-sm font-medium text-foreground">Your sync code</p>
          <p className="text-xs text-muted-foreground">Enter this code on another device to access your data.</p>
          <div className="flex gap-2">
            <code className="flex-1 text-sm bg-muted border border-border rounded-xl px-3 py-2.5 font-mono text-foreground tracking-wider truncate">
              {sessionId ?? '—'}
            </code>
            <Button variant="outline" size="icon" onClick={handleCopy} className="shrink-0">
              {copied ? <Check className="w-4 h-4 text-emerald-600" /> : <Copy className="w-4 h-4" />}
            </Button>
          </div>
        </div>

        {/* Switch session */}
        <div className="space-y-2">
          <p className="text-sm font-medium text-foreground">Load from another device</p>
          <input
            className="input font-mono text-sm"
            placeholder="e.g. pqr-048271"
            value={newCode}
            onChange={e => { setNewCode(e.target.value); setSyncStatus(''); }}
            onKeyDown={e => e.key === 'Enter' && handleSwitch()}
          />
          {syncStatus === 'notfound' && <p className="text-xs text-amber-600">No data found for that code.</p>}
          {syncStatus === 'error' && <p className="text-xs text-destructive">Connection error. Try again.</p>}
          {syncStatus === 'ok' && <p className="text-xs text-emerald-600">✓ Switching…</p>}
          <Button
            className="w-full"
            onClick={handleSwitch}
            disabled={syncStatus === 'loading' || !newCode.trim()}
          >
            {syncStatus === 'loading' ? <><Loader2 className="w-4 h-4 animate-spin" /> Loading…</> : 'Load data'}
          </Button>
        </div>

        <Button variant="ghost" className="w-full" onClick={() => setView('menu')}>
          ← Back
        </Button>
      </div>
    );
  }

  if (view === 'erase') {
    return (
      <div className="p-5 space-y-4">
        <div className="text-center space-y-2">
          <div className="mx-auto w-12 h-12 rounded-full bg-destructive/10 flex items-center justify-center">
            <Trash2 className="w-5 h-5 text-destructive" />
          </div>
          <h3 className="font-semibold text-foreground">Erase all data?</h3>
          <p className="text-sm text-muted-foreground">This permanently deletes all your transactions, debts, and settings. This cannot be undone.</p>
        </div>
        <div className="grid grid-cols-2 gap-2">
          <Button variant="outline" onClick={() => setView('menu')}>Cancel</Button>
          <Button variant="destructive" onClick={() => { resetAll(); onClose(); }}>Yes, erase</Button>
        </div>
      </div>
    );
  }

  return (
    <div className="divide-y divide-border">
      <div className="px-4 py-3 flex items-center justify-between">
        <span className="text-xs font-semibold text-muted-foreground uppercase tracking-wide">Data & Backup</span>
        <SyncBadge status={dbStatus} />
      </div>
      {[
        { Icon: Download, label: 'Export transactions (.csv)', action: () => { exportTransactionsCSV(); onClose(); } },
        { Icon: Download, label: 'Export backup (.json)', action: () => { exportData(); onClose(); } },
        { Icon: Upload, label: 'Import backup (.json)', action: () => { importData(); onClose(); } },
      ].map(({ Icon, label, action }) => (
        <button
          key={label}
          onClick={action}
          className="w-full flex items-center gap-3 px-4 py-3.5 text-sm text-foreground hover:bg-muted transition-colors text-left"
        >
          <Icon className="w-4 h-4 text-muted-foreground shrink-0" />
          {label}
        </button>
      ))}
      <button
        onClick={() => setView('sync')}
        className="w-full flex items-center justify-between gap-3 px-4 py-3.5 text-sm text-primary hover:bg-primary/5 transition-colors"
      >
        <span className="flex items-center gap-3">
          <Smartphone className="w-4 h-4 shrink-0" />
          Sync code / link device
        </span>
        <ChevronRight className="w-4 h-4 opacity-50" />
      </button>
      <button
        onClick={() => setView('erase')}
        className="w-full flex items-center gap-3 px-4 py-3.5 text-sm text-destructive hover:bg-destructive/5 transition-colors"
      >
        <Trash2 className="w-4 h-4 shrink-0" />
        Erase all data
      </button>
    </div>
  );
}

// ── Main Sidebar export ───────────────────────────────────────────────────────
export function Sidebar({ current, onChange }) {
  const [moreOpen, setMoreOpen] = useState(false);
  const [dataOpen, setDataOpen] = useState(false);
  const [remindersOpen, setRemindersOpen] = useState(false);
  const { dbStatus } = useFinance();

  const isMoreActive = SECONDARY_NAV.some(n => n.id === current);

  function handleNavChange(id) {
    onChange(id);
    setMoreOpen(false);
  }

  return (
    <>
      {/* ── Desktop sidebar ─────────────────────────────────────── */}
      <aside className="hidden lg:flex flex-col w-60 bg-card border-r border-border shrink-0 h-screen sticky top-0">
        {/* Logo */}
        <div className="flex items-center gap-3 px-5 py-5 border-b border-border">
          <div className="w-8 h-8 rounded-xl bg-primary flex items-center justify-center shrink-0">
            <span className="text-primary-foreground text-sm font-bold">F</span>
          </div>
          <div>
            <div className="font-bold text-foreground leading-none">FinanceOS</div>
            <div className="text-[10px] text-muted-foreground mt-0.5">No tracking · No ads</div>
          </div>
        </div>

        {/* Nav items */}
        <nav className="flex-1 p-3 space-y-0.5 overflow-y-auto">
          {ALL_NAV.map(({ id, label, Icon }) => (
            <button
              key={id}
              onClick={() => onChange(id)}
              className={cn(
                'w-full flex items-center gap-3 px-3 py-2.5 rounded-xl text-sm font-medium transition-all',
                current === id
                  ? 'bg-primary text-primary-foreground shadow-sm'
                  : 'text-muted-foreground hover:bg-accent hover:text-accent-foreground'
              )}
            >
              <Icon className="w-4 h-4 shrink-0" />
              {label}
            </button>
          ))}
        </nav>

        {/* Footer / Data */}
        <div className="p-3 border-t border-border space-y-0.5">
          <button
            onClick={() => setRemindersOpen(true)}
            className="w-full flex items-center gap-3 px-3 py-2.5 rounded-xl text-sm text-muted-foreground hover:bg-accent hover:text-accent-foreground transition-colors"
          >
            <Bell className="w-4 h-4 shrink-0" />
            Reminders
          </button>
          <button
            onClick={() => setDataOpen(true)}
            className="w-full flex items-center gap-3 px-3 py-2.5 rounded-xl text-sm text-muted-foreground hover:bg-accent hover:text-accent-foreground transition-colors"
          >
            <Settings2 className="w-4 h-4 shrink-0" />
            Backup & Sync
          </button>
          <div className="px-3 py-1">
            <SyncBadge status={dbStatus} />
          </div>
        </div>
      </aside>

      {/* ── Mobile bottom nav ────────────────────────────────────── */}
      <nav className="lg:hidden fixed bottom-0 left-0 right-0 z-40 bg-card/95 backdrop-blur border-t border-border">
        <div className="flex items-stretch" style={{ paddingBottom: 'env(safe-area-inset-bottom, 0px)' }}>
          {PRIMARY_NAV.map(({ id, label, Icon }) => (
            <button
              key={id}
              onClick={() => onChange(id)}
              className={cn(
                'flex-1 flex flex-col items-center gap-1 py-2.5 px-1 transition-colors min-h-[56px] justify-center',
                current === id ? 'text-primary' : 'text-muted-foreground'
              )}
            >
              <div className={cn(
                'w-9 h-7 rounded-lg flex items-center justify-center transition-colors',
                current === id ? 'bg-primary/10' : ''
              )}>
                <Icon className="w-5 h-5" />
              </div>
              <span className="text-[10px] font-medium leading-none">{label}</span>
            </button>
          ))}

          {/* More button */}
          <button
            onClick={() => setMoreOpen(true)}
            className={cn(
              'flex-1 flex flex-col items-center gap-1 py-2.5 px-1 transition-colors min-h-[56px] justify-center',
              isMoreActive ? 'text-primary' : 'text-muted-foreground'
            )}
          >
            <div className={cn(
              'w-9 h-7 rounded-lg flex items-center justify-center transition-colors',
              isMoreActive ? 'bg-primary/10' : ''
            )}>
              <Settings2 className="w-5 h-5" />
            </div>
            <span className="text-[10px] font-medium leading-none">More</span>
          </button>
        </div>
      </nav>

      {/* ── "More" bottom sheet (mobile) ─────────────────────────── */}
      <Sheet open={moreOpen} onOpenChange={setMoreOpen}>
        <SheetContent side="bottom" title="More options">
          <SheetHeader>
            <SheetTitle>More</SheetTitle>
          </SheetHeader>

          {/* Secondary nav items */}
          <div className="px-5 pb-4 space-y-2">
            {SECONDARY_NAV.map(({ id, label, Icon, desc }) => (
              <button
                key={id}
                onClick={() => handleNavChange(id)}
                className={cn(
                  'w-full flex items-center gap-4 px-4 py-3.5 rounded-2xl border transition-all text-left',
                  current === id
                    ? 'border-primary/30 bg-primary/5 text-primary'
                    : 'border-border bg-background text-foreground hover:bg-muted'
                )}
              >
                <div className={cn(
                  'w-10 h-10 rounded-xl flex items-center justify-center shrink-0',
                  current === id ? 'bg-primary/10' : 'bg-muted'
                )}>
                  <Icon className={cn('w-5 h-5', current === id ? 'text-primary' : 'text-muted-foreground')} />
                </div>
                <div>
                  <div className="font-medium text-sm">{label}</div>
                  <div className="text-xs text-muted-foreground">{desc}</div>
                </div>
                <ChevronRight className="w-4 h-4 text-muted-foreground ml-auto opacity-50" />
              </button>
            ))}
          </div>

          <div className="mx-5 mb-4 rounded-2xl border border-border p-4">
            <ReminderSettings inline />
          </div>

          {/* Data section */}
          <div className="mx-5 mb-5 rounded-2xl border border-border overflow-hidden">
            <DataPanel onClose={() => setMoreOpen(false)} />
          </div>
        </SheetContent>
      </Sheet>

      {/* ── Reminders sheet (desktop) ─────────────────────────────── */}
      <Sheet open={remindersOpen} onOpenChange={setRemindersOpen}>
        <SheetContent side="right" title="Reminders">
          <SheetHeader>
            <SheetTitle>Reminders</SheetTitle>
          </SheetHeader>
          <div className="rounded-2xl border border-border mx-5 mb-5 p-4">
            <ReminderSettings inline />
          </div>
        </SheetContent>
      </Sheet>

      {/* ── Data sheet (desktop) ──────────────────────────────────── */}
      <Sheet open={dataOpen} onOpenChange={setDataOpen}>
        <SheetContent side="right" title="Backup & Sync">
          <SheetHeader>
            <SheetTitle>Backup & Sync</SheetTitle>
          </SheetHeader>
          <div className="rounded-2xl border border-border mx-5 mb-5 overflow-hidden">
            <DataPanel onClose={() => setDataOpen(false)} />
          </div>
        </SheetContent>
      </Sheet>
    </>
  );
}
