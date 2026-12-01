import { useState, useCallback } from 'react';

const LS_DATA_KEY    = 'financeos_v1';
const LS_SESSION_KEY = 'financeos_session_id';

/** Short, typeable sync code: e.g. "pqr-048271" */
function generateSyncCode() {
  const chars = 'abcdefghjkmnpqrstuvwxyz'; // no i/l/o to avoid confusion with 1/0
  const letters = Array.from({ length: 3 }, () =>
    chars[Math.floor(Math.random() * chars.length)]
  ).join('');
  const digits = Math.floor(Math.random() * 1_000_000).toString().padStart(6, '0');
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
 * Cross-device sync: all devices using the same sync code share the same
 * Supabase row. On first launch, the user creates or enters a sync code.
 */
export function useStorage() {
  const [dbStatus, setDbStatus] = useState('connecting');
  const [sessionId, setSessionIdState] = useState(() => getStoredSessionId());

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

  /**
   * Async sync from Supabase.
   * Always calls onData(data | null) when complete — callers use this to
   * know when it's safe to start auto-saving.
   */
  const syncFromDB = useCallback(async (onData) => {
    if (!sessionId) {
      setDbStatus('offline');
      onData(null);
      return;
    }
    try {
      const res = await fetch(`/api/load?sessionId=${encodeURIComponent(sessionId)}`, {
        signal: AbortSignal.timeout(8000),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const { data } = await res.json();
      setDbStatus('connected');
      if (data) {
        localStorage.setItem(LS_DATA_KEY, JSON.stringify(data));
      }
      onData(data ?? null);
    } catch {
      setDbStatus('offline');
      onData(null);
    }
  }, [sessionId]);

  /** Save to localStorage immediately, then async-sync to Supabase */
  const save = useCallback((data) => {
    try {
      localStorage.setItem(LS_DATA_KEY, JSON.stringify(data));
    } catch {}

    if (!sessionId) return;

    fetch('/api/save', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ sessionId, data }),
    })
      .then(r => setDbStatus(r.ok ? 'connected' : 'offline'))
      .catch(() => setDbStatus('offline'));
  }, [sessionId]);

  /** Create a new sync code (first-time setup on a new device) */
  const createSession = useCallback(() => {
    const code = generateSyncCode();
    try { localStorage.setItem(LS_SESSION_KEY, code); } catch {}
    setDbStatus('connected');
    setSessionIdState(code);
    return code;
  }, []);

  /**
   * Switch to an existing sync code (link to another device).
   * Caller is responsible for clearing state before calling this so the UI
   * doesn't flash stale data while the new session loads.
   */
  const switchSession = useCallback((code) => {
    try {
      localStorage.setItem(LS_SESSION_KEY, code);
      localStorage.removeItem(LS_DATA_KEY); // Clear stale local cache
    } catch {}
    setDbStatus('connecting');
    setSessionIdState(code);
  }, []);

  const clear = useCallback(() => {
    try { localStorage.removeItem(LS_DATA_KEY); } catch {}
  }, []);

  return { save, load, syncFromDB, clear, dbStatus, sessionId, createSession, switchSession };
}
