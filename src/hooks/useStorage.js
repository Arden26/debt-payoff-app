import { useState, useCallback, useRef } from 'react';

const LS_DATA_KEY = 'financeos_v1';
const LS_SESSION_KEY = 'financeos_session_id';

function getOrCreateSessionId() {
  try {
    // Check new key first, then legacy key from old app version
    let id = localStorage.getItem(LS_SESSION_KEY)
          || localStorage.getItem('debt_payoff_session_id');
    if (!id) {
      id = crypto.randomUUID();
    }
    // Always normalize to new key
    localStorage.setItem(LS_SESSION_KEY, id);
    return id;
  } catch {
    return null;
  }
}

/**
 * Persistence hook — localStorage (instant) + D1 cloud sync (background).
 * - On load: shows localStorage immediately, then fetches the D1 copy for the caller to reconcile
 * - On save: writes localStorage instantly, then async-syncs to D1 (serialized, latest wins)
 * - dbStatus: 'connecting' | 'connected' | 'offline'
 */
export function useStorage() {
  const [dbStatus, setDbStatus] = useState('connecting');
  const [sessionId, setSessionIdState] = useState(getOrCreateSessionId);
  const saveSeq = useRef(0);
  const saveChain = useRef(Promise.resolve());

  /** Synchronous load from localStorage (instant, for initial render) */
  const load = useCallback(() => {
    try {
      const stored = localStorage.getItem(LS_DATA_KEY);
      if (stored) return JSON.parse(stored);
      // Migrate from old app key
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

  /** Fetch the D1 copy. Resolves to { ok, data }; ok=false means unreachable. Never throws. */
  const fetchFromDB = useCallback(async (id = sessionId) => {
    if (!id) {
      setDbStatus('offline');
      return { ok: false, data: null };
    }
    try {
      const res = await fetch(`/api/load?sessionId=${encodeURIComponent(id)}`, {
        signal: AbortSignal.timeout(6000),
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

  /** Push to D1. Requests are serialized so an older snapshot can never land after a newer one. */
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

  const switchSession = useCallback((id) => {
    try { localStorage.setItem(LS_SESSION_KEY, id); } catch {}
    setSessionIdState(id);
  }, []);

  const clear = useCallback(() => {
    try { localStorage.removeItem(LS_DATA_KEY); } catch {}
  }, []);

  return { saveLocal, saveRemote, load, fetchFromDB, switchSession, clear, dbStatus, sessionId };
}
