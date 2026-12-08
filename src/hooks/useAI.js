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
  photos_need_cloud: 'Photos need a cloud AI, and this app is set to use only your homelab.',
  chat_limit: 'You’ve asked the assistant a lot today. It’s back tomorrow; the quick questions still work.',
};

export function aiErrorMessage(code) {
  return MESSAGES[code] ?? 'Something went wrong with the AI. Try again later.';
}

/** Calls /api/ai. Returns { run, loading, error }; run resolves to the JSON body or null. */
export function useAI() {
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(null);

  const run = useCallback(async (action, payload) => {
    if (!navigator.onLine) { setError('offline'); return null; }
    setLoading(true);
    setError(null);
    track(action === 'chat' ? 'assistant:ask' : 'ai:coach');
    try {
      const res = await fetch('/api/ai', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action, ...payload }),
        // Long enough for the homelab (up to ~100 s on its CPU) plus a cloud fallback after it.
        signal: AbortSignal.timeout(150000),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) { setError(body.error || 'ai_error'); return null; }
      return body;
    } catch {
      setError('ai_error');
      return null;
    } finally {
      setLoading(false);
    }
  }, []);

  return { run, loading, error, clearError: () => setError(null) };
}
