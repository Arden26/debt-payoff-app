/**
 * Reminders that arrive when the app is closed (Web Push). The service worker (src/sw.js) shows
 * them; the server (server/push.js) decides what to send and when. See docs/REMINDERS.md.
 *
 * On iPhone this only works in the app added to the Home Screen (iOS 16.4 or later), and the
 * permission prompt must come from a tap.
 */

import { stopAppReminders } from './appReminders.js';

const KEY = 'financeos_push_endpoint'; // this device's push address, once the server has it
const REFRESH_KEY = 'financeos_push_refreshed';
const REFRESH_MS = 24 * 3600 * 1000;

export function pushSupported() {
  return typeof window !== 'undefined' && 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
}

/** Does this device get reminders from the server (so the app shouldn't show its own too)? */
export function pushActiveHere() {
  try { return Boolean(localStorage.getItem(KEY)); } catch { return false; }
}

const timeZone = () => {
  try { return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC'; } catch { return 'UTC'; }
};

async function registration() {
  if (!pushSupported()) return null;
  const now = await navigator.serviceWorker.getRegistration('/').catch(() => null);
  if (now) return now;
  return Promise.race([navigator.serviceWorker.ready, new Promise((r) => { setTimeout(() => r(null), 3000); })]);
}

function keyBytes(b64u) {
  const b64 = b64u.replace(/-/g, '+').replace(/_/g, '/');
  const bin = atob(b64 + '='.repeat((4 - (b64.length % 4)) % 4));
  return Uint8Array.from(bin, (c) => c.charCodeAt(0));
}

async function api(body) {
  const res = await fetch('/api/push', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  const out = await res.json().catch(() => ({}));
  return res.ok ? out : { error: out.error || 'failed' };
}

/**
 * Turns on server reminders for this device. Notification permission must already be granted.
 * Returns 'ok' | 'unsupported' | 'not_configured' | 'failed'.
 */
export async function enablePush() {
  const reg = await registration();
  if (!reg) return 'unsupported';
  try {
    const info = await fetch('/api/push', { cache: 'no-store' }).then((r) => (r.ok ? r.json() : null));
    if (!info?.configured || !info.publicKey) return 'not_configured';
    const applicationServerKey = keyBytes(info.publicKey);
    let sub = await reg.pushManager.getSubscription();
    // Made with an older server key: start over with the current one.
    const old = sub?.options?.applicationServerKey;
    if (sub && old && !sameBytes(new Uint8Array(old), applicationServerKey)) {
      await sub.unsubscribe().catch(() => {});
      sub = null;
    }
    if (!sub) sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey });
    const saved = await api({ action: 'subscribe', subscription: sub.toJSON(), tz: timeZone() });
    if (saved.error) return 'failed';
    try {
      localStorage.setItem(KEY, sub.endpoint);
      localStorage.setItem(REFRESH_KEY, String(Date.now()));
    } catch { /* private mode */ }
    return 'ok';
  } catch {
    return 'failed';
  }
}

const sameBytes = (a, b) => a.length === b.length && a.every((v, i) => v === b[i]);

/** Stops server reminders on this device. `server: false` when signed out already. */
export async function disablePush({ server = true } = {}) {
  stopAppReminders();
  let endpoint = null;
  try { endpoint = localStorage.getItem(KEY); localStorage.removeItem(KEY); localStorage.removeItem(REFRESH_KEY); } catch { /* private mode */ }
  const reg = await registration().catch(() => null);
  const sub = await reg?.pushManager.getSubscription().catch(() => null);
  endpoint = endpoint || sub?.endpoint || null;
  if (server && endpoint) await api({ action: 'unsubscribe', endpoint }).catch(() => {});
  // A dead address: the server forgets it the next time it tries (even after sign-out).
  await sub?.unsubscribe().catch(() => {});
}

/**
 * On app open while reminders are on: make sure the server has this device (and its current
 * time zone, for travel). At most once a day unless something's missing.
 */
export async function syncPush() {
  if (!pushSupported() || Notification.permission !== 'granted') return;
  let last = 0;
  try { last = Number(localStorage.getItem(REFRESH_KEY)) || 0; } catch { /* private mode */ }
  if (pushActiveHere() && Date.now() - last < REFRESH_MS) return;
  await enablePush();
}

/** Sends "Reminders are on" to this device now. Returns 'ok' or an error code. */
export async function sendTestPush() {
  let endpoint = null;
  try { endpoint = localStorage.getItem(KEY); } catch { /* private mode */ }
  const out = await api({ action: 'test', endpoint }).catch(() => ({ error: 'failed' }));
  return out.error || 'ok';
}
