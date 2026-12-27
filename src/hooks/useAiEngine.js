import { useCallback, useEffect, useState, useSyncExternalStore } from 'react';
import { useAuth } from './useAuth.jsx';
import { useFinance } from '../context/FinanceContext.jsx';
import { APPLE_WHY, appleStatus, onAppleStatus } from '../lib/appleAi.js';

/**
 * Which AI answers: 'server' (the app owner's AI server, with a cloud AI behind it for people who
 * may use one), 'cloud', or 'apple' (Apple's model on this iPhone, src/lib/appleAi.js).
 *
 * Each phone or computer remembers its own pick, because only an iPhone can run Apple's. A new one
 * starts from the last pick anywhere. If that was Apple's and it can't run here, the AI waits for a
 * new pick: someone who chose to keep their numbers on the phone never has them sent by default.
 *
 * The server says who may use what in account.aiChoices, and checks it again on every question.
 */
export const LS_ENGINE = 'financeos_ai_engine';
const ENGINES = ['server', 'cloud', 'apple'];
const PICKED = 'financeos:aiengine';

const readPick = () => {
  try { const v = localStorage.getItem(LS_ENGINE); return ENGINES.includes(v) ? v : null; } catch { return null; }
};

/** What answers, given a pick and what's allowed. Pure. `chat`: the assistant needs access; sorting an import doesn't. */
export function engineFor(picked, { choices, apple, chat = false }) {
  if (picked === 'apple') return 'apple';
  // No access to the assistant: the server turns every question away, cloud AI or not, so Apple's
  // on the phone is the only one they have.
  if (chat && !choices.server) return apple === 'ready' ? 'apple' : 'server';
  if (picked === 'cloud' && choices.cloud) return 'cloud';
  return 'server';
}

export const choicesFor = (account) => ({
  server: Boolean(account?.aiChoices?.server ?? account?.ai),
  cloud: Boolean(account?.aiChoices?.cloud ?? account?.cloud ?? account?.admin),
});

export function useAiEngine() {
  const { account } = useAuth();
  const { state, dispatch } = useFinance();
  const apple = useSyncExternalStore(onAppleStatus, appleStatus, () => 'web');
  const [local, setLocal] = useState(readPick);
  useEffect(() => {
    const on = () => setLocal(readPick());
    window.addEventListener(PICKED, on);
    return () => window.removeEventListener(PICKED, on);
  }, []);

  const choices = choicesFor(account);
  const synced = state.settings.aiEngine;
  const picked = local ?? (ENGINES.includes(synced) ? synced : 'server');
  const own = Boolean(account?.admin);
  const engine = engineFor(picked, { choices, apple });
  const chatEngine = engineFor(picked, { choices, apple, chat: true });

  const pick = useCallback((id) => {
    try { localStorage.setItem(LS_ENGINE, id); } catch { /* the synced one still holds */ }
    window.dispatchEvent(new Event(PICKED));
    dispatch({ type: 'UPDATE_SETTINGS', payload: { aiEngine: id } });
  }, [dispatch]);

  const options = [
    {
      id: 'server', label: own ? 'Your AI server' : 'FinanceOS AI server',
      text: `A summary of your numbers goes to ${own ? 'your own server' : 'a private server run by this app’s owner'}.${choices.cloud ? ' A cloud AI steps in for photos, or when it’s off.' : ''}`,
    },
    ...(choices.cloud ? [{ id: 'cloud', label: 'Cloud AI', text: 'A summary of your numbers goes to a cloud AI. Best at long or tricky questions, and at photos.' }] : []),
    {
      id: 'apple', label: 'Apple’s AI on this iPhone', disabled: apple !== 'ready', why: APPLE_WHY[apple] ?? APPLE_WHY.unknown,
      text: 'Apple Intelligence, built into your iPhone. Nothing leaves the phone, and it works offline. Best at short questions and simple changes.',
    },
  ];
  return { engine, chatEngine, picked, choices, options, pick, own, appleReady: apple === 'ready' };
}
