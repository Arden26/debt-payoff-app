/**
 * Counts which parts of the app get used, for the owner's admin panel. Only feature names from
 * the fixed list on the server (server/usage.js FEATURES) are kept: no amounts, no names, no
 * bank or debt details. Counts are batched and sent at most every 30 seconds, and when the app
 * goes to the background.
 */

let pending = {};
let timer = null;
const FLUSH_MS = 30000;

export function track(feature) {
  if (typeof window === 'undefined' || !feature) return;
  pending[feature] = (pending[feature] || 0) + 1;
  if (!timer) timer = setTimeout(flushUsage, FLUSH_MS);
}

export function flushUsage() {
  clearTimeout(timer);
  timer = null;
  const counts = pending;
  if (!Object.keys(counts).length) return;
  pending = {};
  try {
    fetch('/api/usage', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ counts }),
      keepalive: true,
    }).catch(() => { /* offline: these few counts are dropped, that's fine */ });
  } catch { /* ignore */ }
}

if (typeof document !== 'undefined') {
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') flushUsage();
  });
}
