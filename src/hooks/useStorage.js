import { useState, useCallback, useRef } from 'react';
import { failureStatus } from '../utils/syncStatus.js';

const LS_DATA_KEY  = 'financeos_v1';
const LS_OWNER_KEY = 'financeos_cache_owner'; // which account's data the local cache holds
const LS_BASE_KEY  = 'financeos_base_v1';    // the last cloud copy this device saw (for merging)

/** The server refuses saves above this (functions/api/save.js). */
export const MAX_SAVE_BYTES = 4 * 1024 * 1024;

/**
 * Persistence hook — localStorage cache (instant, works offline) + cloud sync for the signed-in
 * account. The server works out whose data it is from the sign-in cookie; nothing here sends an id.
 *
 * The local cache is only used if it belongs to this account, so a shared device never shows,
 * or uploads, someone else's data.
 *
 * The caller reconciles the local and cloud copies (fetchFromDB) and decides when remote saves
 * are safe, one at a time. It also keeps the last cloud copy it saw (loadBase / saveBase), so a
 * change made on another device can be merged instead of overwritten (utils/syncMerge.js).
 */
export function useStorage(sessionId, onUnauthorized) {
  const [dbStatus, setDbStatus] = useState('connecting');
  const saveSeq = useRef(0);

  /** Synchronous load from localStorage (instant, for initial render) */
  const load = useCallback(() => {
    try {
      // Caches from before sign-in existed are owned by the old sync code.
      const owner = localStorage.getItem(LS_OWNER_KEY) || localStorage.getItem('financeos_session_id');
      if (owner !== sessionId) {
        localStorage.removeItem(LS_DATA_KEY);
        localStorage.removeItem(LS_BASE_KEY);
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
      setDbStatus(failureStatus()); // 'offline' only when the device has no connection
      return { ok: false, data: null };
    }
  }, [onUnauthorized]);

  const saveLocal = useCallback((data) => {
    try {
      localStorage.setItem(LS_DATA_KEY, JSON.stringify(data));
      localStorage.setItem(LS_OWNER_KEY, sessionId);
    } catch {}
  }, [sessionId]);

  /**
   * Send one save. `baseAt` is the updatedAt of the cloud copy this device last saw (see
   * functions/api/save.js). Resolves to { ok, conflict?, data?, error? }; never throws.
   * error: 'offline' (couldn't reach the server), 'too_large', 'auth' or 'server'.
   * The status shown is 'offline' only when the device has no connection, else 'server_error'.
   */
  const saveRemote = useCallback(async (data, baseAt, { keepalive = false, backupFirst = false } = {}) => {
    const seq = ++saveSeq.current;
    const body = JSON.stringify({ data, baseAt: baseAt ?? null, ...(backupFirst ? { backupFirst: true } : {}) });
    const mark = (status) => { if (seq === saveSeq.current) setDbStatus(status); };
    if (body.length > MAX_SAVE_BYTES) { mark('too_large'); return { ok: false, error: 'too_large' }; }
    try {
      const res = await fetch('/api/save', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body,
        // keepalive bodies are capped at 64KB by browsers
        keepalive: keepalive && body.length < 60000,
      });
      if (res.status === 401) { onUnauthorized?.(); mark('offline'); return { ok: false, error: 'auth' }; }
      if (res.status === 409) {
        const json = await res.json().catch(() => ({}));
        return { ok: false, conflict: true, data: json.data ?? null };
      }
      if (res.status === 413) { mark('too_large'); return { ok: false, error: 'too_large' }; }
      if (!res.ok) { mark('server_error'); return { ok: false, error: 'server' }; }
      mark('connected');
      return { ok: true };
    } catch {
      mark(failureStatus());
      return { ok: false, error: 'offline' };
    }
  }, [onUnauthorized]);

  const loadBase = useCallback(() => {
    try {
      if (localStorage.getItem(LS_OWNER_KEY) !== sessionId) return null;
      const stored = localStorage.getItem(LS_BASE_KEY);
      return stored ? JSON.parse(stored) : null;
    } catch { return null; }
  }, [sessionId]);

  const saveBase = useCallback((data) => {
    try {
      if (data) localStorage.setItem(LS_BASE_KEY, JSON.stringify(data));
      else localStorage.removeItem(LS_BASE_KEY);
    } catch {
      // Out of room: better no base (merge keeps everything) than a stale one.
      try { localStorage.removeItem(LS_BASE_KEY); } catch {}
    }
  }, []);

  const clear = useCallback(() => {
    try { localStorage.removeItem(LS_DATA_KEY); localStorage.removeItem(LS_BASE_KEY); } catch {}
  }, []);

  return { saveLocal, saveRemote, load, fetchFromDB, loadBase, saveBase, clear, dbStatus, sessionId };
}
