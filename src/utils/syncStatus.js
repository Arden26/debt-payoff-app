/**
 * What to call a cloud load/save that didn't work.
 *
 * "offline" means this device has no connection, so only say it when the browser says so.
 * Anything else (a 500, a 503, a timeout, a server we can't reach while the device is online)
 * is "server_error": the server is the problem, not the user's Wi-Fi.
 */
export function failureStatus({ online = typeof navigator === 'undefined' ? true : navigator.onLine } = {}) {
  return online === false ? 'offline' : 'server_error';
}

/** Statuses where changes are kept on this device and saving is retried. */
export const RETRY_STATUSES = ['offline', 'server_error'];

/** How often to retry a save that failed while changes are still waiting. */
export const RETRY_EVERY_MS = 30_000;

/** The short message shown when the sync status changes, or null for none. */
export function syncMessage(status, was) {
  if (status === was) return null;
  if (status === 'offline') return 'Offline. Changes are kept on this device until you’re back.';
  if (status === 'server_error') return 'Can’t reach the FinanceOS server right now. Changes are kept on this device and we’ll keep trying.';
  if (status === 'too_large') return 'Not saved: your data is too big to sync.';
  if (status === 'connected') {
    if (was === 'offline') return 'Back online and saved.';
    if (was === 'server_error' || was === 'too_large') return 'Saved. Your changes are in the cloud again.';
  }
  return null;
}
