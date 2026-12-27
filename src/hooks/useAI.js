import { useCallback, useState } from 'react';
import { track } from '../lib/usage.js';

const MESSAGES = {
  daily_budget: 'The AI has used today’s free allowance. It resets at midnight UTC.',
  session_limit: 'You’ve reached today’s AI limit for your account. Try again tomorrow.',
  not_enough_data: 'Add some income, spending or debts first so there’s something to analyse.',
  not_configured: 'AI isn’t set up on this server yet.',
  busy: 'The AI is busy right now. Try again in a minute.',
  offline: 'You’re offline. AI features need a connection.',
  not_allowed: 'The assistant isn’t turned on for your account.',
  homelab_offline: 'Your homelab AI isn’t answering right now. Check that it’s on, then try again.',
  server_offline: 'The AI isn’t answering right now. Try again in a little while.',
  cloud_not_allowed: 'AI help isn’t turned on for your account.',
  photos_not_on: 'Photos aren’t turned on for your account.',
  photos_need_cloud: 'Photos need a cloud AI, and this app is set to use only your homelab.',
  chat_limit: 'You’ve asked the assistant a lot today. It’s back tomorrow; the quick questions still work.',
};

export function aiErrorMessage(code) {
  return MESSAGES[code] ?? 'Something went wrong with the AI. Try again later.';
}

/** Errors worth one more quiet try: the server or every model was busy for a moment. */
export const RETRYABLE = new Set(['busy', 'ai_error', 'budget_unavailable', 'network']);
/** Only retry when the first try failed fast; a slow failure already waited a long time. */
export const RETRY_WITHIN_MS = 60000;
export const RETRY_DELAY_MS = 3000;

/** Reads an answer that arrives in pieces (functions/api/ai.js, `stream`): { status, body } at the end. */
async function readPieces(res, onPartial) {
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffered = '';
  let end = null;
  for (;;) {
    const { value, done } = await reader.read();
    buffered += done ? decoder.decode() : decoder.decode(value, { stream: true });
    const lines = buffered.split('\n');
    buffered = lines.pop();
    for (const line of lines) {
      if (!line.trim()) continue;
      const piece = JSON.parse(line);
      if (piece.status) end = piece;
      else if (typeof piece.partial === 'string') onPartial(piece.partial);
    }
    if (done) break;
  }
  if (!end) throw new Error('cut_off');
  return end;
}

async function callOnce(action, payload, onPartial) {
  onPartial?.('');
  try {
    const res = await fetch('/api/ai', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action, ...payload, ...(onPartial ? { stream: true } : {}) }),
      // Long enough for the homelab (up to ~100 s on its CPU) plus a cloud fallback after it.
      signal: AbortSignal.timeout(150000),
    });
    if (onPartial && /ndjson/.test(res.headers.get('content-type') || '')) {
      const { status, body } = await readPieces(res, onPartial);
      return status === 200 ? { body } : { error: body?.error || 'ai_error' };
    }
    const body = await res.json().catch(() => ({}));
    if (!res.ok) return { error: body.error || 'ai_error' };
    return { body };
  } catch (err) {
    return { error: err?.name === 'TimeoutError' ? 'ai_error' : 'network' };
  }
}

/**
 * Calls /api/ai. Returns { run, loading, error }; run resolves to the JSON body or null.
 * `retry: true` (the assistant) tries once more after a short wait when the AI was busy or a
 * connection dropped, so a moment of "busy" doesn't end the conversation. `after`: a promise to
 * wait for first (it must never reject). `onPartial` gets the reply so far while it's being written
 * ('' = start over).
 */
export function useAI() {
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(null);

  const run = useCallback(async (action, payload, { retry = false, after = null, onPartial, sleep = (ms) => new Promise((r) => setTimeout(r, ms)) } = {}) => {
    if (!navigator.onLine) { setError('offline'); return null; }
    setLoading(true);
    setError(null);
    track(action === 'chat' ? 'assistant:ask' : 'ai:categorize');
    try {
      if (after) await after; // the server is still reading ahead: asking now would only be turned away
      const started = Date.now();
      let out = await callOnce(action, payload, onPartial);
      if (retry && out.error && RETRYABLE.has(out.error) && Date.now() - started < RETRY_WITHIN_MS && navigator.onLine) {
        await sleep(RETRY_DELAY_MS);
        out = await callOnce(action, payload, onPartial);
      }
      if (out.error) { setError(out.error === 'network' ? 'ai_error' : out.error); return null; }
      return out.body;
    } finally {
      setLoading(false);
    }
  }, []);

  return { run, loading, error, clearError: () => setError(null) };
}
