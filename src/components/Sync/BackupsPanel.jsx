import { useEffect, useState } from 'react';
import { History, Loader2 } from 'lucide-react';
import { useFinance } from '../../context/FinanceContext.jsx';
import { MAX_SAVE_BYTES } from '../../hooks/useStorage.js';
import { confirmSheet } from '../../lib/confirm.js';

const mb = (bytes) => (bytes < 1024 * 1024 ? `${Math.max(1, Math.round(bytes / 1024))} KB` : `${(bytes / 1024 / 1024).toFixed(1)} MB`);
const when = (ms) => new Date(ms).toLocaleString('en-US', { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });

/** How much of the cloud's size limit the data uses. */
export function DataSize() {
  const { state } = useFinance();
  const [bytes, setBytes] = useState(0);
  useEffect(() => {
    const t = setTimeout(() => setBytes(new Blob([JSON.stringify(state)]).size), 300);
    return () => clearTimeout(t);
  }, [state]);
  const share = bytes / MAX_SAVE_BYTES;
  return (
    <div className="px-4 py-3 space-y-1.5">
      <div className="flex items-center justify-between text-sm">
        <span className="text-foreground">Data size</span>
        <span className="tabular-nums text-muted-foreground">{mb(bytes)} of {MAX_SAVE_BYTES / 1024 / 1024} MB</span>
      </div>
      <div className="h-1.5 rounded-full bg-muted overflow-hidden" aria-hidden="true">
        <div className={share > 0.75 ? 'h-full bg-attention' : 'h-full bg-primary'} style={{ width: `${Math.min(100, share * 100)}%` }} />
      </div>
      {share > 0.75 && (
        <p className="text-xs text-muted-foreground">Getting close to the limit. Export a backup to keep a copy of everything.</p>
      )}
    </div>
  );
}

/**
 * The cloud keeps a copy of your data every day for 30 days, and one just before an import,
 * restore or erase. Restoring replaces everything (and is itself backed up first).
 */
export function BackupsPanel() {
  const { replaceAll } = useFinance();
  const [list, setList] = useState(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState('');

  useEffect(() => {
    let cancelled = false;
    fetch('/api/backups')
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error())))
      .then((j) => { if (!cancelled) setList(j.backups || []); })
      .catch(() => { if (!cancelled) setError('Couldn’t load backups. Check your connection.'); });
    return () => { cancelled = true; };
  }, []);

  async function restore(b) {
    const yes = await confirmSheet({
      message: `Go back to your data as it was on ${when(b.createdAt)}? Everything since then is replaced. What you have now is kept as a backup first.`,
      confirmLabel: 'Restore this backup',
      destructive: true,
    });
    if (!yes) return;
    setBusy(b.day);
    try {
      const res = await fetch(`/api/backups?day=${encodeURIComponent(b.day)}`);
      if (!res.ok) throw new Error();
      const { data } = await res.json();
      replaceAll(data);
    } catch {
      setError('Couldn’t restore that backup. Try again.');
    }
    setBusy('');
  }

  return (
    <div className="px-4 py-3 space-y-2">
      <div className="flex items-center gap-2 text-sm text-foreground">
        <History className="w-4 h-4 text-muted-foreground" /> Automatic backups
      </div>
      <p className="text-xs text-muted-foreground">
        A copy is kept every day for 30 days, and just before you import or restore a backup or erase everything.
      </p>
      {error && <p className="text-xs text-expense">{error}</p>}
      {!list && !error && <Loader2 className="w-4 h-4 animate-spin text-muted-foreground" />}
      {list && list.length === 0 && <p className="text-xs text-muted-foreground">The first one is made the next time you change something.</p>}
      {list && list.length > 0 && (
        <ul className="max-h-56 overflow-y-auto divide-y divide-border rounded-xl border border-border">
          {list.map((b) => (
            <li key={b.day} className="flex items-center gap-3 px-3 py-2 text-sm">
              <span className="min-w-0 flex-1 truncate text-foreground">
                {when(b.createdAt)}
                {b.day.includes('T') && <span className="ml-1.5 text-xs text-muted-foreground">before a big change</span>}
              </span>
              <button
                onClick={() => restore(b)}
                disabled={Boolean(busy)}
                className="shrink-0 text-xs font-semibold text-primary hover:underline disabled:opacity-50"
              >
                {busy === b.day ? 'Restoring…' : 'Restore'}
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
