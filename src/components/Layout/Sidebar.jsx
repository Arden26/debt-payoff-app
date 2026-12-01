import { useState } from 'react';
import {
  Home, ArrowUpDown, PieChart, PiggyBank,
  CreditCard, RefreshCw, Bell, Settings2,
  Download, Upload, Trash2, Loader2,
  Smartphone, Copy, Check, ChevronRight, Plus, Menu
} from 'lucide-react';
import { useFinance } from '../../context/FinanceContext.jsx';
import { Sheet, SheetContent, SheetHeader, SheetTitle } from '../ui/sheet.jsx';
import { Button } from '../ui/button.jsx';
import { ReminderSettings } from '../Shared/ReminderSettings.jsx';
import { Brand, ThemeToggle } from './Brand.jsx';
import { cn } from '../../lib/utils.js';

// ── Mobile bottom bar: two either side of the centre "add" button ─────────────
const BOTTOM_LEFT = [
  { id: 'dashboard',    label: 'Today',    Icon: Home },
  { id: 'transactions', label: 'Activity', Icon: ArrowUpDown },
];
const BOTTOM_RIGHT = [
  { id: 'budget', label: 'Budget', Icon: PieChart },
  { id: 'debt',   label: 'Debt',   Icon: CreditCard },
];

// ── Secondary nav (in "More" sheet) ──────────────────────────────────────────
const SECONDARY_NAV = [
  { id: 'savings',       label: 'Savings Goals', Icon: PiggyBank,    desc: 'Track savings targets' },
  { id: 'subscriptions', label: 'Recurring',     Icon: RefreshCw,    desc: 'Bills & subscriptions' },
];

// ── Desktop sidebar nav (all items) ──────────────────────────────────────────
const ALL_NAV = [
  { id: 'dashboard',     label: 'Today',        Icon: Home },
  { id: 'transactions',  label: 'Activity',     Icon: ArrowUpDown },
  { id: 'budget',        label: 'Budget',       Icon: PieChart },
  { id: 'debt',          label: 'Debt Payoff',  Icon: CreditCard },
  { id: 'savings',       label: 'Savings',      Icon: PiggyBank },
  { id: 'subscriptions', label: 'Recurring',    Icon: RefreshCw },
];

// ── Sync status: motion means busy, stillness means settled ──────────────────
function SyncBadge({ status, compact = false }) {
  const map = {
    connected:  { dot: 'bg-income', text: 'Synced' },
    connecting: { dot: 'bg-attention animate-breathe', text: 'Syncing' },
  };
  const { dot, text } = map[status] ?? { dot: 'border border-muted-foreground/60', text: 'Offline' };
  return (
    <span
      className="inline-flex items-center gap-1.5 font-mono text-[10px] uppercase tracking-[0.12em] text-muted-foreground"
      title={text}
      aria-label={`Sync: ${text}`}
    >
      <span className={cn('w-1.5 h-1.5 rounded-full', dot)} />
      {!compact && text}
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
            <code className="flex-1 text-sm bg-muted border border-border rounded-full px-4 py-2.5 font-mono text-foreground tracking-wider truncate">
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
        <span className="eyebrow">Data & Backup</span>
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
export function Sidebar({ current, onChange, onQuickAdd }) {
  const [moreOpen, setMoreOpen] = useState(false);
  const [dataOpen, setDataOpen] = useState(false);
  const [remindersOpen, setRemindersOpen] = useState(false);
  const { dbStatus } = useFinance();

  const isMoreActive = SECONDARY_NAV.some(n => n.id === current);

  function handleNavChange(id) {
    onChange(id);
    setMoreOpen(false);
  }

  const bottomItem = ({ id, label, Icon }) => (
    <button
      key={id}
      onClick={() => onChange(id)}
      aria-current={current === id ? 'page' : undefined}
      className={cn(
        'flex-1 flex flex-col items-center gap-1 pt-2.5 pb-2 px-1 transition-colors min-h-[56px] justify-center',
        current === id ? 'text-foreground' : 'text-muted-foreground/80'
      )}
    >
      <Icon className="w-[18px] h-[18px]" strokeWidth={current === id ? 2.2 : 1.8} />
      <span className={cn('text-[10px] leading-none', current === id ? 'font-semibold' : 'font-medium')}>{label}</span>
    </button>
  );

  return (
    <>
      {/* ── Desktop sidebar ─────────────────────────────────────── */}
      <aside className="hidden lg:flex flex-col w-64 bg-card/40 backdrop-blur border-r border-border shrink-0 h-screen sticky top-0">
        <div className="flex items-center justify-between px-5 pt-6 pb-5">
          <Brand sub="private · no ads" />
          <ThemeToggle />
        </div>

        <div className="eyebrow px-6 pb-2">Your money</div>
        <nav className="flex-1 px-3 space-y-0.5 overflow-y-auto">
          {ALL_NAV.map(({ id, label, Icon }) => (
            <button
              key={id}
              onClick={() => onChange(id)}
              aria-current={current === id ? 'page' : undefined}
              className={cn(
                'w-full flex items-center gap-3 px-3 py-2.5 rounded-full text-sm transition-all',
                current === id
                  ? 'bg-foreground/[0.07] text-foreground font-semibold'
                  : 'text-muted-foreground font-medium hover:bg-accent/60 hover:text-foreground'
              )}
            >
              <Icon className="w-4 h-4 shrink-0" />
              {label}
              {current === id && <span className="ml-auto w-1.5 h-1.5 rounded-full bg-primary" />}
            </button>
          ))}
          <div className="pt-4 px-1">
            <Button className="w-full" onClick={onQuickAdd}>
              <Plus className="w-4 h-4" /> Add transaction
            </Button>
          </div>
        </nav>

        <div className="p-3 border-t border-border space-y-0.5">
          <button
            onClick={() => setRemindersOpen(true)}
            className="w-full flex items-center gap-3 px-3 py-2.5 rounded-full text-sm text-muted-foreground hover:bg-accent/60 hover:text-foreground transition-colors"
          >
            <Bell className="w-4 h-4 shrink-0" />
            Reminders
          </button>
          <button
            onClick={() => setDataOpen(true)}
            className="w-full flex items-center gap-3 px-3 py-2.5 rounded-full text-sm text-muted-foreground hover:bg-accent/60 hover:text-foreground transition-colors"
          >
            <Settings2 className="w-4 h-4 shrink-0" />
            Backup & Sync
          </button>
          <div className="px-3 pt-2 pb-1">
            <SyncBadge status={dbStatus} />
          </div>
        </div>
      </aside>

      {/* ── Mobile top bar ───────────────────────────────────────── */}
      <header
        className="lg:hidden fixed top-0 inset-x-0 z-40 bg-background/80 backdrop-blur-md border-b border-border/60"
        style={{ paddingTop: 'env(safe-area-inset-top, 0px)' }}
      >
        <div className="flex items-center justify-between h-14 px-4">
          <Brand />
          <div className="flex items-center gap-2">
            <SyncBadge status={dbStatus} compact />
            <ThemeToggle />
            <button
              onClick={() => setMoreOpen(true)}
              aria-label="More"
              className={cn(
                'w-9 h-9 rounded-full border flex items-center justify-center transition-colors',
                isMoreActive ? 'border-primary/50 text-primary' : 'border-border text-muted-foreground hover:text-foreground'
              )}
            >
              <Menu className="w-4 h-4" />
            </button>
          </div>
        </div>
      </header>

      {/* ── Mobile bottom nav ────────────────────────────────────── */}
      <nav className="lg:hidden fixed bottom-0 left-0 right-0 z-40 bg-card/90 backdrop-blur-md border-t border-border">
        <div className="flex items-stretch" style={{ paddingBottom: 'env(safe-area-inset-bottom, 0px)' }}>
          {BOTTOM_LEFT.map(bottomItem)}
          <div className="flex-1 flex justify-center">
            <button
              onClick={onQuickAdd}
              aria-label="Add transaction"
              className="-mt-5 w-14 h-14 rounded-full bg-primary text-primary-foreground flex items-center justify-center shadow-lg shadow-primary/30 ring-4 ring-background active:scale-95 transition-transform"
            >
              <Plus className="w-6 h-6" strokeWidth={2.2} />
            </button>
          </div>
          {BOTTOM_RIGHT.map(bottomItem)}
        </div>
      </nav>

      {/* ── "More" bottom sheet (mobile) ─────────────────────────── */}
      <Sheet open={moreOpen} onOpenChange={setMoreOpen}>
        <SheetContent side="bottom" title="More options">
          <SheetHeader>
            <SheetTitle>More</SheetTitle>
          </SheetHeader>

          <div className="px-5 pb-4 space-y-2">
            {SECONDARY_NAV.map(({ id, label, Icon, desc }) => (
              <button
                key={id}
                onClick={() => handleNavChange(id)}
                className={cn(
                  'w-full flex items-center gap-4 px-4 py-3.5 rounded-2xl border transition-all text-left',
                  current === id
                    ? 'border-primary/40 bg-primary/10 text-foreground'
                    : 'border-border bg-background/50 text-foreground hover:bg-muted'
                )}
              >
                <div className={cn(
                  'w-10 h-10 rounded-full flex items-center justify-center shrink-0',
                  current === id ? 'bg-primary/15' : 'bg-muted'
                )}>
                  <Icon className={cn('w-5 h-5', current === id ? 'text-primary' : 'text-muted-foreground')} />
                </div>
                <div>
                  <div className="font-semibold text-sm">{label}</div>
                  <div className="text-xs text-muted-foreground">{desc}</div>
                </div>
                <ChevronRight className="w-4 h-4 text-muted-foreground ml-auto opacity-50" />
              </button>
            ))}
          </div>

          <div className="mx-5 mb-4 rounded-2xl border border-border p-4">
            <ReminderSettings inline />
          </div>

          <div className="mx-5 mb-5 rounded-2xl border border-border overflow-hidden" style={{ marginBottom: 'calc(1.25rem + env(safe-area-inset-bottom, 0px))' }}>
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
