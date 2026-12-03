import { createContext, useCallback, useContext, useEffect, useState } from 'react';

/**
 * Sign-in state. The session itself is an HttpOnly cookie the page can't read; this only keeps
 * a copy of who's signed in so the app still opens offline.
 */

const LS_ACCOUNT = 'financeos_account';
// Older builds kept data under a typed sync code; these are cleared on sign-out.
const LS_CLEAR_ON_SIGNOUT = ['financeos_v1', 'financeos_cache_owner', 'financeos_session_id', 'financeos_plaid_pending', LS_ACCOUNT];

const ERRORS = {
  wrong: 'That email or username and password don’t match.',
  bad_username: 'Usernames are 3–20 letters, numbers, dots or underscores.',
  username_taken: 'That username is taken. Try another one.',
  locked: 'Too many attempts. Wait 15 minutes and try again.',
  not_invited: 'This email hasn’t been invited. Ask the admin for an invite.',
  exists: 'There’s already an account for this email. Sign in instead.',
  weak_password: 'Use at least 10 characters for your password.',
  bad_email: 'Enter a valid email address.',
  offline: 'Can’t reach the server. Check your connection.',
};

function readCached() {
  try { return JSON.parse(localStorage.getItem(LS_ACCOUNT) || 'null'); } catch { return null; }
}

const AuthContext = createContext(null);

export function AuthProvider({ children }) {
  // 'loading' | 'signedOut' | 'signedIn'
  const [status, setStatus] = useState('loading');
  const [account, setAccount] = useState(null);
  const [offline, setOffline] = useState(false);

  const signedIn = useCallback((acc) => {
    try { localStorage.setItem(LS_ACCOUNT, JSON.stringify(acc)); } catch { /* ignore */ }
    setAccount(acc);
    setOffline(false);
    setStatus('signedIn');
  }, []);

  const signedOut = useCallback(() => {
    try { LS_CLEAR_ON_SIGNOUT.forEach((k) => localStorage.removeItem(k)); } catch { /* ignore */ }
    setAccount(null);
    setStatus('signedOut');
  }, []);

  useEffect(() => {
    let cancelled = false;
    fetch('/api/auth/me', { signal: AbortSignal.timeout(8000) })
      .then(async (res) => {
        if (cancelled) return;
        if (res.ok) { signedIn((await res.json()).account); return; }
        if (res.status === 401) { signedOut(); return; }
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
    if (!res.ok) return ERRORS[data.error] || 'Something went wrong. Please try again.';
    signedIn(data.account);
    return null;
  }, [signedIn]);

  /** `login` is an email or a username. */
  const login = useCallback((login, password) => submit('login', { login, password }), [submit]);
  const signup = useCallback((email, username, password) => submit('signup', { email, username, password }), [submit]);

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

  const logout = useCallback(async () => {
    try { await fetch('/api/auth/logout', { method: 'POST' }); } catch { /* signed out locally anyway */ }
    signedOut();
  }, [signedOut]);

  /** Called when the server says the session is gone (expired, signed out elsewhere). */
  const expired = useCallback(() => signedOut(), [signedOut]);

  // Direct bank connections (Plaid) are only for accounts the server allows. A cached account
  // from before this flag existed falls back to the admin role; the server enforces it anyway.
  const canConnectBanks = Boolean(account && (account.plaid ?? account.role === 'admin'));

  return (
    <AuthContext.Provider value={{ status, account, offline, canConnectBanks, login, signup, logout, expired, setUsername }}>
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used within AuthProvider');
  return ctx;
}
