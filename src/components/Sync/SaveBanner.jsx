import { useEffect, useState } from 'react';
import { CloudOff } from 'lucide-react';
import { useFinance } from '../../context/FinanceContext.jsx';

/**
 * Says plainly when changes aren't reaching the cloud, instead of only a small "offline" dot.
 * Waits a few seconds first, so a slow save doesn't flash it.
 */
export function SaveBanner() {
  const { unsaved, dbStatus, synced, retrySave } = useFinance();
  const failing = synced && unsaved && (dbStatus === 'offline' || dbStatus === 'server_error' || dbStatus === 'too_large');
  const [show, setShow] = useState(false);

  useEffect(() => {
    if (!failing) { setShow(false); return undefined; }
    const t = setTimeout(() => setShow(true), 5000);
    return () => clearTimeout(t);
  }, [failing]);

  if (!show) return null;
  const tooLarge = dbStatus === 'too_large';
  return (
    <div role="status" className="mb-5 flex items-start gap-3 rounded-2xl border border-attention/40 bg-attention/10 px-4 py-3 text-sm">
      <CloudOff className="w-4 h-4 mt-0.5 shrink-0 text-attention" aria-hidden="true" />
      <div className="min-w-0 flex-1">
        <p className="font-semibold text-foreground">Your latest changes aren’t saved to the cloud yet</p>
        <p className="text-muted-foreground">
          {tooLarge
            ? 'Your data is over the 4 MB the cloud accepts. Your changes are kept on this device. Export a backup from Settings → Backup & sync to be safe.'
            : dbStatus === 'server_error'
              ? 'They’re kept on this device. The FinanceOS server isn’t responding right now, so we’ll keep trying. Your other devices won’t see them until then.'
              : 'They’re kept on this device and will be saved when the connection comes back. Your other devices won’t see them until then.'}
        </p>
      </div>
      {!tooLarge && (
        <button onClick={retrySave} className="shrink-0 text-sm font-semibold text-primary hover:underline">Try again</button>
      )}
    </div>
  );
}
