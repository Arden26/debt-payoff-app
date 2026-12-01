import { useState, useCallback, useRef } from 'react';

const LS_DATA_KEY    = 'financeos_v1';
const LS_SESSION_KEY = 'financeos_session_id';

/** Short, typeable sync code: e.g. "pqr-048271" */
function generateSyncCode() {
  const chars = 'abcdefghjkmnpqrstuvwxyz'; // no i/l/o to avoid confusion with 1/0
  // The code is the only thing protecting a user's data, so use a CSPRNG, not Math.random.
  const rand = crypto.getRandomValues(new Uint32Array(4));
  const letters = Array.from({ length: 3 }, (_, i) => chars[rand[i] % chars.length]).join('');
  const digits = (rand[3] % 1_000_000).toString().padStart(6, '0');
  return `${letters}-${digits}`;
}

function getStoredSessionId() {
  try {
    return (
      localStorage.getItem(LS_SESSION_KEY) ||
      localStorage.getItem('debt_payoff_session_id') ||
      null
    );
  } catch {
    return null;
  }
}

/**
 * Persistence hook — localStorage cache (instant) + Supabase cloud sync.
 *
 * sessionId: null  = no sync code yet → show setup screen
 *            string = active sync code (same code on all devices = same data)
 *
 * The caller reconciles the local and cloud copies (fetchFromDB) and decides when
 * remote saves are safe. Remote saves are serialized so an older snapshot can never
 * land after a newer one.
 */
export function useStorage() {
  const [dbStatus, setDbStatus] = useState('connecting');
  const [sessionId, setSessionIdState] = useState(() => getStoredSessionId());
  const saveSeq = useRef(0);
  const saveChain = useRef(Promise.resolve());

  /** Synchronous load from localStorage (instant, for initial render) */
  const load = useCallback(() => {
    try {
      const stored = localStorage.getItem(LS_DATA_KEY);
      if (stored) return JSON.parse(stored);
      // Migrate from legacy key
      const legacy = localStorage.getItem('debt_payoff_v1');
      if (legacy) {
        const parsed = JSON.parse(legacy);
        localStorage.setItem(LS_DATA_KEY, legacy);
        localStorage.removeItem('debt_payoff_v1');
        return parsed;
      }
    } catch {}
    return null;
  }, []);

  /** Fetch the cloud copy. Resolves to { ok, data }; ok=false means unreachable. Never throws. */
  const fetchFromDB = useCallback(async (id = sessionId) => {
    if (!id) {
      setDbStatus('offline');
      return { ok: false, data: null };
    }
    try {
      const res = await fetch(`/api/load?sessionId=${encodeURIComponent(id)}`, {
        signal: AbortSignal.timeout(8000),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const { data } = await res.json();
      setDbStatus('connected');
      return { ok: true, data: data ?? null };
    } catch {
      setDbStatus('offline');
      return { ok: false, data: null };
    }
  }, [sessionId]);

  const saveLocal = useCallback((data) => {
    try {
      localStorage.setItem(LS_DATA_KEY, JSON.stringify(data));
    } catch {}
  }, []);

  const saveRemote = useCallback((data, { keepalive = false } = {}) => {
    if (!sessionId) return;
    const seq = ++saveSeq.current;
    const body = JSON.stringify({ sessionId, data });
    const send = () => fetch('/api/save', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body,
      // keepalive bodies are capped at 64KB by browsers
      keepalive: keepalive && body.length < 60000,
    })
      .then((res) => { if (seq === saveSeq.current) setDbStatus(res.ok ? 'connected' : 'offline'); })
      .catch(() => { if (seq === saveSeq.current) setDbStatus('offline'); });
    // A page being hidden may never get another tick, so don't wait behind the queue.
    if (keepalive) { send(); return; }
    saveChain.current = saveChain.current.then(send);
  }, [sessionId]);

  /** Create a new sync code (first-time setup on a new device) */
  const createSession = useCallback(() => {
    const code = generateSyncCode();
    try { localStorage.setItem(LS_SESSION_KEY, code); } catch {}
    setSessionIdState(code);
    return code;
  }, []);

  /** Switch to an existing sync code (link to another device). Its cloud data replaces local data. */
  const switchSession = useCallback((code) => {
    try {
      localStorage.setItem(LS_SESSION_KEY, code);
      localStorage.removeItem(LS_DATA_KEY);
    } catch {}
    setDbStatus('connecting');
    setSessionIdState(code);
  }, []);

  const clear = useCallback(() => {
    try { localStorage.removeItem(LS_DATA_KEY); } catch {}
  }, []);

  return { saveLocal, saveRemote, load, fetchFromDB, clear, dbStatus, sessionId, createSession, switchSession };
}
