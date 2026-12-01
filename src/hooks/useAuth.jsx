import { createContext, useCallback, useContext, useEffect, useState } from 'react';

/**
 * Sign-in state. The session itself is an HttpOnly cookie the page can't read; this only keeps
 * a copy of who's signed in so the app still opens offline.
 */

const LS_ACCOUNT = 'financeos_account';
// Older builds kept data under a typed sync code; these are cleared on sign-out.
const LS_CLEAR_ON_SIGNOUT = ['financeos_v1', 'financeos_cache_owner', 'financeos_session_id', 'financeos_plaid_pending', LS_ACCOUNT];

const ERRORS = {
  wrong: 'That email and password don’t match.',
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

  const submit = useCallback(async (action, email, password) => {
    let res;
    try {
      res = await fetch(`/api/auth/${action}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email, password }),
      });
    } catch {
      return ERRORS.offline;
    }
    const data = await res.json().catch(() => ({}));
    if (!res.ok) return ERRORS[data.error] || 'Something went wrong. Please try again.';
    signedIn(data.account);
    return null;
  }, [signedIn]);

  const login = useCallback((email, password) => submit('login', email, password), [submit]);
  const signup = useCallback((email, password) => submit('signup', email, password), [submit]);

  const logout = useCallback(async () => {
    try { await fetch('/api/auth/logout', { method: 'POST' }); } catch { /* signed out locally anyway */ }
    signedOut();
  }, [signedOut]);

  /** Called when the server says the session is gone (expired, signed out elsewhere). */
  const expired = useCallback(() => signedOut(), [signedOut]);

  return (
    <AuthContext.Provider value={{ status, account, offline, login, signup, logout, expired }}>
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used within AuthProvider');
  return ctx;
}
