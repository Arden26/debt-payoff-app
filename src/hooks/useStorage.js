import { useState, useCallback, useRef } from 'react';

const LS_DATA_KEY  = 'financeos_v1';
const LS_OWNER_KEY = 'financeos_cache_owner'; // which account's data the local cache holds

/**
 * Persistence hook — localStorage cache (instant, works offline) + cloud sync for the signed-in
 * account. The server works out whose data it is from the sign-in cookie; nothing here sends an id.
 *
 * The local cache is only used if it belongs to this account, so a shared device never shows,
 * or uploads, someone else's data.
 *
 * The caller reconciles the local and cloud copies (fetchFromDB) and decides when remote saves
 * are safe. Remote saves are serialized so an older snapshot can never land after a newer one.
 */
export function useStorage(sessionId, onUnauthorized) {
  const [dbStatus, setDbStatus] = useState('connecting');
  const saveSeq = useRef(0);
  const saveChain = useRef(Promise.resolve());

  /** Synchronous load from localStorage (instant, for initial render) */
  const load = useCallback(() => {
    try {
      // Caches from before sign-in existed are owned by the old sync code.
      const owner = localStorage.getItem(LS_OWNER_KEY) || localStorage.getItem('financeos_session_id');
      if (owner !== sessionId) {
        localStorage.removeItem(LS_DATA_KEY);
        localStorage.setItem(LS_OWNER_KEY, sessionId);
        return null;
      }
      localStorage.setItem(LS_OWNER_KEY, sessionId);
      const stored = localStorage.getItem(LS_DATA_KEY);
      if (stored) return JSON.parse(stored);
    } catch {}
    return null;
  }, [sessionId]);

  /** Fetch the cloud copy. Resolves to { ok, data }; ok=false means unreachable. Never throws. */
  const fetchFromDB = useCallback(async () => {
    try {
      const res = await fetch('/api/load', { signal: AbortSignal.timeout(8000) });
      if (res.status === 401) { onUnauthorized?.(); return { ok: false, data: null }; }
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const { data } = await res.json();
      setDbStatus('connected');
      return { ok: true, data: data ?? null };
    } catch {
      setDbStatus('offline');
      return { ok: false, data: null };
    }
  }, [onUnauthorized]);

  const saveLocal = useCallback((data) => {
    try {
      localStorage.setItem(LS_DATA_KEY, JSON.stringify(data));
      localStorage.setItem(LS_OWNER_KEY, sessionId);
    } catch {}
  }, [sessionId]);

  const saveRemote = useCallback((data, { keepalive = false } = {}) => {
    const seq = ++saveSeq.current;
    const body = JSON.stringify({ data });
    const send = () => fetch('/api/save', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body,
      // keepalive bodies are capped at 64KB by browsers
      keepalive: keepalive && body.length < 60000,
    })
      .then((res) => {
        if (res.status === 401) onUnauthorized?.();
        if (seq === saveSeq.current) setDbStatus(res.ok ? 'connected' : 'offline');
      })
      .catch(() => { if (seq === saveSeq.current) setDbStatus('offline'); });
    // A page being hidden may never get another tick, so don't wait behind the queue.
    if (keepalive) { send(); return; }
    saveChain.current = saveChain.current.then(send);
  }, [onUnauthorized]);

  const clear = useCallback(() => {
    try { localStorage.removeItem(LS_DATA_KEY); } catch {}
  }, []);

  return { saveLocal, saveRemote, load, fetchFromDB, clear, dbStatus, sessionId };
}
