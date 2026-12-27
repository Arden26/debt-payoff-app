import { createContext, useCallback, useContext, useEffect, useState } from 'react';
import { disablePush } from '../lib/push.js';
import { notify } from '../lib/notify.js';

/**
 * Sign-in state. The session itself is an HttpOnly cookie the page can't read; this only keeps
 * a copy of who's signed in so the app still opens offline.
 */

const LS_ACCOUNT = 'financeos_account';
// Everything on this device that holds the account's money data or who it is, cleared on
// sign-out so nothing is left behind on a shared computer. Look and feel (style, theme) stays.
export const LS_CLEAR_ON_SIGNOUT = [
  'financeos_v1', // the data itself
  'financeos_base_v1', // the last cloud copy (a full copy of the data, for merging)
  'financeos_cache_owner',
  'financeos_session_id', // older builds' typed sync code
  'financeos_plaid_pending',
  'financeos_split_amount',
  'financeos_notified_reminders',
  'financeos_push_endpoint', // this device's reminder address (src/lib/push.js)
  'financeos_push_refreshed',
  'financeos_tour',
  'financeos_recovery_nudged', // the next account on this device gets its own reminder
  'financeos_ai_engine', // which AI answers on this device (src/hooks/useAiEngine.js)
  LS_ACCOUNT,
];
/** Fired on sign-out so in-memory things (the assistant chat) forget too. */
export const SIGNED_OUT_EVENT = 'financeos:signedout';

const ERRORS = {
  wrong: 'That email or username and password don’t match.',
  bad_username: 'Usernames are 3–20 letters, numbers, dots or underscores.',
  username_taken: 'That username is taken. Try another one.',
  locked: 'Too many attempts. Wait 15 minutes and try again.',
  not_invited: 'This email hasn’t been invited. Ask the admin for an invite.',
  exists: 'There’s already an account for this email. Sign in instead.',
  weak_password: 'Use at least 10 characters for your password.',
  bad_email: 'Enter a valid email address.',
  wrong_password: 'That isn’t your current password.',
  owner_cannot_delete: 'The owner’s account can’t be deleted from the app.',
  delete_failed: 'Couldn’t delete everything just now. Nothing was removed from your account; try again.',
  offline: 'Can’t reach the server. Check your connection.',
  bad_link: 'This reset link has expired or was already used. Ask for a new one.',
  bad_code: 'That email or username and recovery code don’t match. A code works only once.',
  pending: 'Your request is still waiting for approval.',
  signups_full: 'Sign-ups are full for today. Try again tomorrow.',
  requests_full: 'Too many people are waiting right now. Try again later.',
  trailhead_expired: 'Your Trailhead sign-in ran out. Go back and try again.',
  trailhead_other: 'That account is already connected to a different Trailhead account.',
  trailhead_existing_only: 'Trailhead says you need an invite to join. If you have an account, sign in to it.',
  bad_invite: 'This invite link has expired or was already used. Ask for a new one.',
};
/** Where a password reset link puts its one-time token: /#reset=<64 hex>. */
export const resetTokenFromHash = (hash = window.location.hash) => (/^#reset=([0-9a-f]{64})$/.exec(hash) || [])[1] || null;

/** Where an invite link puts its one-time token: /#invite=<64 hex>. */
export const inviteTokenFromHash = (hash = window.location.hash) => (/^#invite=([0-9a-f]{64})$/.exec(hash) || [])[1] || null;

/** Whether an invite link still works: true, false, or null when the server couldn't be asked. */
export async function checkInvite(token) {
  try {
    const res = await fetch('/api/auth/invite', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ token }),
    });
    if (res.ok) return true;
    return res.status === 400 ? false : null;
  } catch {
    return null;
  }
}

/** What signup() resolves to when the account now waits for the owner's approval. */
export const REQUESTED = 'requested';

function readCached() {
  try { return JSON.parse(localStorage.getItem(LS_ACCOUNT) || 'null'); } catch { return null; }
}

const AuthContext = createContext(null);

export function AuthProvider({ children }) {
  // 'loading' | 'signedOut' | 'signedIn'
  const [status, setStatus] = useState('loading');
  const [account, setAccount] = useState(null);
  const [offline, setOffline] = useState(false);
  // Who can join, as the server says when nobody is signed in: 'invite' | 'approval' | 'open'.
  const [signupMode, setSignupMode] = useState('invite');
  // Sign in with Trailhead, as the server says when nobody is signed in: true, 'elsewhere' (only at
  // the app's main address) or false.
  const [trailhead, setTrailhead] = useState(false);
  // A recovery code just made, waiting to be saved. Only ever in memory.
  const [recoveryCode, setRecoveryCode] = useState(null);

  const signedIn = useCallback((acc) => {
    try { localStorage.setItem(LS_ACCOUNT, JSON.stringify(acc)); } catch { /* ignore */ }
    setAccount(acc);
    setOffline(false);
    setStatus('signedIn');
  }, []);

  const signedOut = useCallback(() => {
    // Signed out elsewhere or expired: drop this device's push address so no reminders follow.
    disablePush({ server: false }).catch(() => {});
    try { LS_CLEAR_ON_SIGNOUT.forEach((k) => localStorage.removeItem(k)); } catch { /* ignore */ }
    try { window.dispatchEvent(new Event(SIGNED_OUT_EVENT)); } catch { /* ignore */ }
    setAccount(null);
    setRecoveryCode(null);
    setStatus('signedOut');
  }, []);

  useEffect(() => {
    let cancelled = false;
    fetch('/api/auth/me', { signal: AbortSignal.timeout(8000) })
      .then(async (res) => {
        if (cancelled) return;
        if (res.ok) { signedIn((await res.json()).account); return; }
        if (res.status === 401) {
          const body = await res.json().catch(() => ({}));
          if (body.signup) setSignupMode(body.signup);
          setTrailhead(body.trailhead || false);
          signedOut();
          return;
        }
        throw new Error(`HTTP ${res.status}`);
      })
      .catch(() => {
        if (cancelled) return;
        // Offline or server trouble: open with the last signed-in account and its cached data.
        const cached = readCached();
        if (cached) { setAccount(cached); setOffline(true); setStatus('signedIn'); } else setStatus('signedOut');
      });
    return () => { cancelled = true; };
  }, [signedIn, signedOut]);

  const submit = useCallback(async (action, fields) => {
    let res;
    try {
      res = await fetch(`/api/auth/${action}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(fields),
      });
    } catch {
      return ERRORS.offline;
    }
    const data = await res.json().catch(() => ({}));
    if (data.error === 'merged') return `This account was combined into ${data.into}. Sign in with that one.`;
    if (!res.ok) return ERRORS[data.error] || 'Something went wrong. Please try again.';
    if (data.requested) return REQUESTED;
    if (data.recovery) setRecoveryCode(data.recovery);
    // Whoever had the old password could have connected their own Trailhead, which still opens the account.
    if (data.account?.trailhead?.linked && (action === 'recover' || (action === 'reset' && fields.token))) {
      notify({
        id: 'trailhead-check',
        title: 'Trailhead can still sign in here',
        text: 'If that isn’t your Trailhead, disconnect it in Settings.',
        tone: 'info',
        duration: 0,
        action: { label: 'Check', onClick: () => { window.location.hash = '/settings'; } },
      });
    }
    if (action === 'signup') { try { localStorage.setItem('financeos_tour', '1'); } catch { /* no tour then */ } }
    // The invite is used up now: take it out of the address bar and history.
    if (action === 'signup' && fields.invite) {
      try { window.history.replaceState(null, '', `${window.location.pathname}${window.location.search}#/dashboard`); } catch { /* ignore */ }
    }
    signedIn(data.account);
    return null;
  }, [signedIn]);

  /** `login` is an email or a username. `extra`: { trailhead: true } connects the Trailhead account that just came back. */
  const login = useCallback((login, password, extra = {}) => submit('login', { login, password, ...extra }), [submit]);
  const signup = useCallback((email, username, password, invite, extra = {}) => submit('signup', { email, username, password, ...(invite ? { invite } : {}), ...extra }), [submit]);
  /** Set a new password from a reset link; signs in here. Resolves to an error message, or null. */
  const resetPassword = useCallback((token, password) => submit('reset', { token, password }), [submit]);

  /** The same right after signing in to Trailhead again. Resolves to an error message, or null. */
  const resetWithTrailhead = useCallback((password) => submit('reset', { trailhead: true, password }), [submit]);

  /** Forgot password, with the recovery code. Resolves to an error message, or null. */
  const recover = useCallback((login, code, password) => submit('recover', { login, code, password }), [submit]);

  /** Ask for a reset link by email. Returns { error } or { email } (false: email isn't set up). */
  const forgotPassword = useCallback(async (login) => {
    let res;
    try {
      res = await fetch('/api/auth/forgot', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ login }),
      });
    } catch {
      return { error: ERRORS.offline };
    }
    const data = await res.json().catch(() => ({}));
    if (!res.ok) return { error: ERRORS[data.error] || 'Something went wrong. Please try again.' };
    return { email: Boolean(data.email) };
  }, []);

  /** Choose or change the username. Resolves to an error message, or null when saved. */
  const setUsername = useCallback(async (username) => {
    let res;
    try {
      res = await fetch('/api/auth/username', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username }),
      });
    } catch {
      return ERRORS.offline;
    }
    const data = await res.json().catch(() => ({}));
    if (res.status === 401) { signedOut(); return null; }
    if (!res.ok) return ERRORS[data.error] || 'Couldn’t save. Try again.';
    signedIn(data.account);
    return null;
  }, [signedIn, signedOut]);

  /** Account actions that don't change who's signed in. Returns an error message, or null. */
  const accountAction = useCallback(async (action, fields = {}) => {
    let res;
    try {
      res = await fetch(`/api/auth/${action}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(fields),
      });
    } catch {
      return { error: ERRORS.offline };
    }
    const data = await res.json().catch(() => ({}));
    if (res.status === 401) { signedOut(); return { error: 'You were signed out. Sign in again.' }; }
    if (!res.ok) return { error: ERRORS[data.error] || 'Something went wrong. Please try again.' };
    return data;
  }, [signedOut]);

  /** Change the password; every other device is signed out. Returns { error } or { ended }. */
  const changePassword = useCallback((current, password) => accountAction('password', { current, password }), [accountAction]);
  /** Sign out every other device. Returns { error } or { ended }. */
  const signOutOthers = useCallback(() => accountAction('signout_others'), [accountAction]);
  /** Delete the account and all its data, then sign out here. Returns an error message, or null. */
  const deleteAccount = useCallback(async (password) => {
    const res = await accountAction('delete', { password });
    if (res.error) return res.error;
    signedOut();
    return null;
  }, [accountAction, signedOut]);

  /** Replace the recovery code (needs the password). Returns an error message, or null. */
  const newRecovery = useCallback(async (password) => {
    const res = await accountAction('recovery_new', { password });
    if (res.error) return res.error;
    setRecoveryCode(res.recovery);
    signedIn({ ...account, recovery: true });
    return null;
  }, [accountAction, account, signedIn]);
  const dismissRecovery = useCallback(() => setRecoveryCode(null), []);

  const logout = useCallback(async () => {
    // Stop this account's reminders on this device while the server still knows who we are.
    await Promise.race([disablePush().catch(() => {}), new Promise((r) => { setTimeout(r, 2500); })]);
    try { await fetch('/api/auth/logout', { method: 'POST' }); } catch { /* signed out locally anyway */ }
    signedOut();
  }, [signedOut]);

  /** Called when the server says the session is gone (expired, signed out elsewhere). */
  const expired = useCallback(() => signedOut(), [signedOut]);

  // Direct bank connections (Plaid) are only for accounts the server allows. A cached account
  // from before this flag existed falls back to the admin role; the server enforces it anyway.
  const canConnectBanks = Boolean(account && (account.plaid ?? account.role === 'admin'));
  // Teller (Plaid-like, free tier) is open to every account once the server has it set up.
  const tellerReady = Boolean(account?.teller);

  return (
    <AuthContext.Provider value={{ status, account, signupMode, trailhead, offline, canConnectBanks, tellerReady, login, signup, forgotPassword, resetPassword, resetWithTrailhead, recover, recoveryCode, newRecovery, dismissRecovery, logout, expired, setUsername, changePassword, signOutOthers, deleteAccount }}>
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used within AuthProvider');
  return ctx;
}
