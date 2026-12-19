import { useEffect, useState } from 'react';
import { useFinance } from '../../context/FinanceContext.jsx';
import { notify, dismissNotice, currentNotices } from '../../lib/notify.js';

/**
 * Says plainly when changes aren't reaching the cloud, instead of only a small "offline" dot.
 * Waits a few seconds first, so a slow save doesn't flash it. A notice (lib/notify.js) that
 * stays until saving works again; it shares the 'sync' id with the short sync messages, so
 * "Back online and saved." replaces it in place.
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

  useEffect(() => {
    if (!show) {
      // Only take away our own (staying) notice, not a "Back online" message that replaced it.
      if (currentNotices().some((n) => n.id === 'sync' && n.duration === 0)) dismissNotice('sync');
      return;
    }
    const tooLarge = dbStatus === 'too_large';
    notify({
      id: 'sync',
      tone: 'error',
      icon: 'cloud-off',
      title: 'Not saved to the cloud yet',
      text: tooLarge
        ? 'Your data is over the 4 MB the cloud takes. It’s kept here; export a backup in Settings.'
        : dbStatus === 'server_error'
          ? 'Kept on this device. The server isn’t responding, so we’ll keep trying.'
          : 'Kept on this device, and saved when the connection comes back.',
      action: tooLarge ? undefined : { label: 'Try again', onClick: retrySave },
      duration: 0,
    });
  }, [show, dbStatus, retrySave]);

  return null;
}
