/**
 * The browser's side of Sign in with Trailhead (functions/api/auth/trailhead/[step].js).
 * Coming back, the address says what happened: /?trailhead=<code>.
 */
const PARAM = 'trailhead';

export const startUrl = (invite) => `/api/auth/trailhead/start${invite ? `?invite=${invite}` : ''}`;

/** What happened at Trailhead, if this page load is the way back. Takes it out of the address bar. */
export function takeReturn() {
  const url = new URL(window.location.href);
  const what = url.searchParams.get(PARAM);
  if (!what) return null;
  url.searchParams.delete(PARAM);
  try { window.history.replaceState(null, '', url.pathname + url.search + url.hash); } catch { /* it just stays in the address */ }
  return what;
}

/** Said on the sign-in screen when the trip didn't end signed in. */
export const RETURN_ERRORS = {
  expired: 'That took too long or was opened twice. Try again.',
  denied: 'Trailhead didn’t let you in, or you cancelled. You can still sign in with your password.',
  blocked: 'Trailhead says this account can’t use FinanceOS.',
  error: 'Trailhead didn’t answer properly. Try again, or sign in with your password.',
  waiting: 'Your request to join is still waiting for approval.',
};

/** The same, said as a notice in the app after connecting from Settings. */
export const RETURN_NOTICES = {
  connected: { title: 'Trailhead Connect is on', text: 'You can now sign in with one tap.' },
  combined: { title: 'Accounts combined', text: 'Everything is here now. You can undo it in Settings for 30 days.' },
  split: { title: 'Two accounts again', text: 'Both are back to how they were before you combined them.' },
  other: { title: 'Not connected', text: 'This account already has another Trailhead account.', tone: 'error' },
  expired: { title: 'Trailhead Connect didn’t finish', text: 'That took too long. Try again.', tone: 'error' },
  denied: { title: 'Trailhead Connect didn’t finish', text: 'You cancelled, or Trailhead said no. Nothing changed.', tone: 'info' },
  blocked: { title: 'Trailhead Connect didn’t finish', text: 'Trailhead says this account can’t use FinanceOS.', tone: 'error' },
  error: { title: 'Trailhead Connect didn’t finish', text: 'It didn’t answer properly. Try again.', tone: 'error' },
};

const ERRORS = {
  wrong_password: 'That isn’t your password.',
  wrong_proof: 'That isn’t the other account’s password or recovery code.',
  locked: 'Too many tries. Wait 15 minutes and try again.',
  already_connected: 'This account is already connected.',
  set_password_first: 'Set a password first, or you couldn’t get back in.',
  merge_gone: 'That took too long. Use Trailhead Connect again to start over.',
  merge_owner: 'The owner’s account has to be the one you keep.',
  merge_changed: 'Something changed in one of the accounts. Check the list again.',
  merge_too_large: 'Together the two accounts hold too much. Nothing was changed.',
  merge_failed: 'That didn’t finish. Nothing is lost: try again.',
  offline: 'Can’t reach the server. Check your connection.',
};

/** Calls one step. Resolves to its answer, or { error (code), message }. Never throws. */
export async function trailheadStep(step, body) {
  try {
    const res = await fetch(`/api/auth/trailhead/${step}`, body
      ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }
      : undefined);
    const data = await res.json().catch(() => ({}));
    if (res.ok) return data;
    return { error: data.error || 'failed', message: ERRORS[data.error] || 'Something went wrong. Please try again.' };
  } catch {
    return { error: 'offline', message: ERRORS.offline };
  }
}
