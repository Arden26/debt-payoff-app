import { useState } from 'react';
import { Download, Upload, Trash2, LogOut } from 'lucide-react';
import { useFinance } from '../../context/FinanceContext.jsx';
import { useAuth } from '../../hooks/useAuth.jsx';
import { Button } from '../ui/button.jsx';
import { BackupsPanel, DataSize } from '../Sync/BackupsPanel.jsx';
import { cn } from '../../lib/utils.js';

// ── Sync status: motion means busy, stillness means settled ──────────────────
export function SyncBadge({ status, compact = false }) {
  const map = {
    connected:  { dot: 'bg-income', text: 'Synced' },
    connecting: { dot: 'bg-attention animate-breathe', text: 'Syncing' },
    too_large:  { dot: 'bg-expense', text: 'Not saved' },
    server_error: { dot: 'bg-attention', text: 'Server unavailable' },
  };
  const { dot, text } = map[status] ?? { dot: 'border border-muted-foreground/60', text: 'Offline' };
  return (
    <span
      className="inline-flex items-center gap-1.5 font-mono text-[11px] uppercase tracking-[0.12em] text-muted-foreground"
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
