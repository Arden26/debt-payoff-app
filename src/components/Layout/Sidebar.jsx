import { useRef, useState } from 'react';
import { useNavIndicator } from '../../lib/motion.js';
import { useSwipeToClose } from '../../lib/native.js';
import { useTheme } from '../../hooks/useTheme.js';
import {
  Home, ArrowUpDown, PieChart, PiggyBank,
  CreditCard, RefreshCw, Settings2, Scale,
  Download, Upload, Trash2, LogOut, ChevronRight, Plus, Menu, Divide
} from 'lucide-react';
import { useFinance } from '../../context/FinanceContext.jsx';
import { useAuth } from '../../hooks/useAuth.jsx';
import { Sheet, SheetContent, SheetHeader, SheetTitle } from '../ui/sheet.jsx';
import { Button } from '../ui/button.jsx';
import { Brand, BrandMark, ThemeToggle } from './Brand.jsx';
import { cn } from '../../lib/utils.js';
import { BackupsPanel, DataSize } from '../Sync/BackupsPanel.jsx';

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
  { id: 'plan',          label: 'Your plan',     Icon: Scale,        desc: 'What you can afford, healthy debt, AI coach' },
  { id: 'split',         label: 'Split calculator', Icon: Divide,    desc: 'Split any amount by percentages' },
  { id: 'settings',      label: 'Settings',      Icon: Settings2,    desc: 'Look & feel, AI, reminders, backup' },
];

// ── Desktop sidebar nav (all items) ──────────────────────────────────────────
const ALL_NAV = [
  { id: 'dashboard',     label: 'Today',        Icon: Home },
  { id: 'transactions',  label: 'Activity',     Icon: ArrowUpDown },
  { id: 'budget',        label: 'Budget',       Icon: PieChart },
  { id: 'debt',          label: 'Debt Payoff',  Icon: CreditCard },
  { id: 'savings',       label: 'Savings',      Icon: PiggyBank },
  { id: 'subscriptions', label: 'Recurring',    Icon: RefreshCw },
  { id: 'plan',          label: 'Plan',         Icon: Scale },
  { id: 'split',         label: 'Split',        Icon: Divide },
];

// ── Sync status: motion means busy, stillness means settled ──────────────────
export function SyncBadge({ status, compact = false }) {
  const map = {
    connected:  { dot: 'bg-income', text: 'Synced' },
    connecting: { dot: 'bg-attention animate-breathe', text: 'Syncing' },
    too_large:  { dot: 'bg-expense', text: 'Not saved' },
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
/** `full` (Settings): also lists the automatic backups and the data size. */
export function DataPanel({ onClose, full = false }) {
  const { exportData, exportTransactionsCSV, importData, resetAll, dbStatus } = useFinance();
  const { account, logout } = useAuth();
  const [view, setView] = useState('menu'); // 'menu' | 'erase'

  if (view === 'erase') {
    return (
      <div className="p-5 space-y-4">
        <div className="text-center space-y-2">
          <div className="mx-auto w-12 h-12 rounded-full bg-destructive/10 flex items-center justify-center">
            <Trash2 className="w-5 h-5 text-destructive" />
          </div>
          <h3 className="font-semibold text-foreground">Erase all data?</h3>
          <p className="text-sm text-muted-foreground">This deletes all your transactions, debts, and settings on every device. A copy is kept in Automatic backups for 30 days.</p>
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
      {full && <BackupsPanel />}
      {full && <DataSize />}
      <div className="px-4 py-3.5 flex items-center justify-between gap-3">
        <span className="min-w-0">
          <span className="block text-xs text-muted-foreground">Signed in as</span>
          <span className="block text-sm text-foreground truncate">{account?.username ? `@${account.username}` : account?.email}</span>
        </span>
        <button
          onClick={() => { onClose(); logout(); }}
          className="flex items-center gap-1.5 text-sm font-semibold text-primary hover:underline shrink-0"
        >
          <LogOut className="w-4 h-4" /> Sign out
        </button>
      </div>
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
  const moreSheetRef = useSwipeToClose(() => setMoreOpen(false), { enabled: moreOpen });
  const { dbStatus } = useFinance();

  const isMoreActive = SECONDARY_NAV.some(n => n.id === current);
  const { style } = useTheme();
  const barRef = useRef(null);
  const railRef = useRef(null);
  useNavIndicator(barRef, '.nav-item[aria-current="page"]', [current, style]);
  useNavIndicator(railRef, '.rail-item[aria-current="page"]', [current, style]);

  function handleNavChange(id) {
    onChange(id);
    setMoreOpen(false);
  }

  const bottomItem = ({ id, label, Icon }) => (
    <button
      key={id}
      onClick={() => onChange(id)}
      aria-current={current === id ? 'page' : undefined}
      aria-label={label}
      className={cn(
        'nav-item flex-1 flex flex-col items-center gap-1 pt-2.5 pb-2 px-1 transition-colors min-h-[56px] justify-center',
        current === id ? 'text-foreground' : 'text-muted-foreground/80'
      )}
    >
      <span className="nav-icon flex items-center justify-center"><Icon className="w-[18px] h-[18px]" strokeWidth={current === id ? 2.2 : 1.8} /></span>
      <span className={cn('nav-label text-[10px] leading-none', current === id ? 'font-semibold' : 'font-medium')}>{label}</span>
    </button>
  );

  return (
    <>
      {/* ── Sidebar: icon rail on tablets (md), full on laptops (lg+) ── */}
      <aside
        className="app-sidebar hidden md:flex flex-col w-[84px] lg:w-60 bg-card/40 backdrop-blur border-r border-border shrink-0 h-screen sticky top-0"
        style={{ paddingTop: 'env(safe-area-inset-top, 0px)' }}
      >
        <div className="flex flex-col lg:flex-row items-center lg:justify-between gap-3 px-3 lg:px-5 pt-6 pb-5">
          <span className="lg:hidden"><BrandMark className="w-8 h-8" /></span>
          <span className="hidden lg:block"><Brand sub="private · no ads" /></span>
          <ThemeToggle />
        </div>

        <div className="hidden lg:block eyebrow px-6 pb-2">Your money</div>
        <nav ref={railRef} className="app-rail relative flex-1 px-2 lg:px-3 space-y-1 lg:space-y-0.5 overflow-y-auto">
          <span className="rail-indicator" aria-hidden />
          {ALL_NAV.map(({ id, label, Icon }) => (
            <RailItem key={id} id={id} label={label} Icon={Icon} current={current} onChange={onChange} />
          ))}
          <div className="pt-4 flex justify-center lg:block lg:px-1">
            <Button className="rail-add hidden lg:flex w-full" onClick={onQuickAdd}>
              <Plus className="w-4 h-4" /> Add transaction
            </Button>
            <button
              onClick={onQuickAdd}
              aria-label="Add transaction"
              title="Add transaction"
              className="lg:hidden w-12 h-12 rounded-full bg-primary text-primary-foreground flex items-center justify-center shadow-lg active:scale-95 transition-transform"
            >
              <Plus className="w-5 h-5" strokeWidth={2.2} />
            </button>
          </div>
        </nav>

        <div className="p-2 lg:p-3 border-t border-border space-y-0.5">
          <RailItem id="settings" label="Settings" Icon={Settings2} current={current} onChange={onChange} />
          <div className="px-3 pt-2 pb-1 flex justify-center lg:justify-start">
            <span className="lg:hidden"><SyncBadge status={dbStatus} compact /></span>
            <span className="hidden lg:inline"><SyncBadge status={dbStatus} /></span>
          </div>
        </div>
      </aside>

      {/* ── Phone top bar ───────────────────────────────────────── */}
      <header
        className="app-topbar md:hidden fixed top-0 inset-x-0 z-40 bg-background/80 backdrop-blur-md border-b border-border/60"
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
      <nav className="app-bottomnav md:hidden fixed bottom-0 left-0 right-0 z-40 bg-card/90 backdrop-blur-md border-t border-border">
        <div ref={barRef} className="app-bottomnav-inner relative flex items-stretch" style={{ paddingBottom: 'env(safe-area-inset-bottom, 0px)' }}>
          <span className="nav-indicator" aria-hidden />
          {BOTTOM_LEFT.map(bottomItem)}
          <div className="flex-1 flex justify-center">
            <button
              onClick={onQuickAdd}
              aria-label="Add transaction"
              className="nav-add -mt-5 w-14 h-14 rounded-full bg-primary text-primary-foreground flex items-center justify-center shadow-lg shadow-primary/30 ring-4 ring-background active:scale-95 transition-transform"
            >
              <Plus className="w-6 h-6" strokeWidth={2.2} />
            </button>
          </div>
          {BOTTOM_RIGHT.map(bottomItem)}
        </div>
      </nav>

      {/* ── "More" bottom sheet (mobile) ─────────────────────────── */}
      <Sheet open={moreOpen} onOpenChange={setMoreOpen}>
        <SheetContent ref={moreSheetRef} side="bottom" title="More options">
          <SheetHeader>
            <SheetTitle>More</SheetTitle>
          </SheetHeader>

          <div className="px-5 space-y-2" style={{ paddingBottom: 'calc(1.5rem + env(safe-area-inset-bottom, 0px))' }}>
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

        </SheetContent>
      </Sheet>

    </>
  );
}

/** Sidebar link: icon with a small label underneath on the tablet rail, a row on laptops. */
function RailItem({ id, label, Icon, current, onChange }) {
  const active = current === id;
  return (
    <button
      onClick={() => onChange(id)}
      aria-current={active ? 'page' : undefined}
      title={label}
      className={cn(
        'rail-item w-full flex flex-col lg:flex-row items-center gap-1 lg:gap-3 px-1 lg:px-3 py-2 lg:py-2.5 rounded-xl lg:rounded-full transition-all',
        active
          ? 'bg-foreground/[0.07] text-foreground font-semibold'
          : 'text-muted-foreground font-medium hover:bg-accent/60 hover:text-foreground'
      )}
    >
      <Icon className="w-5 h-5 lg:w-4 lg:h-4 shrink-0" />
      <span className="text-[10px] leading-tight text-center lg:text-sm lg:text-left">{label}</span>
      {active && <span className="hidden lg:block ml-auto w-1.5 h-1.5 rounded-full bg-primary" />}
    </button>
  );
}
