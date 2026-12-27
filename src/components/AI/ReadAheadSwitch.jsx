import { useAuth } from '../../hooks/useAuth.jsx';
import { useFinance } from '../../context/FinanceContext.jsx';
import { forgetReadAhead } from '../../lib/readAhead.js';
import { useAiEngine } from '../../hooks/useAiEngine.js';
import { Switch } from '../Settings/Switch.jsx';

/** On only when this person turned it on, AI is on, that server is their pick, and the owner's AI server is in use. */
export function useReadAhead() {
  const { state } = useFinance();
  const server = useAuth().account?.aiServer; // 'own' for the app's owner, 'owner' for everyone else
  const { chatEngine } = useAiEngine();
  const offered = Boolean(server && chatEngine === 'server' && state.settings.aiEnabled);
  return { offered, own: server === 'own', on: offered && state.settings.aiReadAhead === true };
}

/**
 * Faster answers: off until someone turns it on, because their money summary then leaves the app
 * before they ask anything (Arden's rule, Dec 25 2026). It says whose server that is.
 */
export function ReadAheadSwitch({ className = '' }) {
  const { dispatch } = useFinance();
  const { offered, own, on } = useReadAhead();
  if (!offered) return null;
  return (
    <div className={`flex items-start gap-4 text-left ${className}`}>
      <div className="flex-1 min-w-0">
        <p className="text-sm font-semibold text-foreground">Faster answers</p>
        <p className="text-xs text-muted-foreground mt-1">
          When you open the assistant, your money summary goes to {own ? 'your own AI server' : 'an AI server run by this app’s owner'}, before
          you ask anything. Off means it’s sent only when you ask.
        </p>
      </div>
      <Switch
        checked={on}
        label="Faster answers"
        onChange={(v) => {
          if (!v) forgetReadAhead();
          dispatch({ type: 'UPDATE_SETTINGS', payload: { aiReadAhead: v } });
        }}
      />
    </div>
  );
}
