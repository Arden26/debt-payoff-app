import { useId } from 'react';
import { useAiEngine } from '../../hooks/useAiEngine.js';
import { haptic } from '../../lib/native.js';
import { cn } from '../../lib/utils.js';

/** Which AI answers. One that can't run here stays in the list, greyed out, with the reason. */
/** `chat`: in the assistant, which some people may only use with the AI on their own phone. */
export function AiPicker({ className = '', chat = false }) {
  const { options: all, picked, chatEngine, choices, pick } = useAiEngine();
  const options = chat && !choices.server ? all.filter((o) => o.id !== 'server') : all;
  const current = chat ? chatEngine : picked;
  const id = useId();
  return (
    <fieldset className={cn('text-left min-w-0', className)}>
      <legend className="float-left w-full text-sm font-semibold text-foreground mb-1">Which AI answers</legend>
      <div className="clear-both divide-y divide-border">
        {options.map((o) => (
          <label key={o.id} className={cn('flex items-start gap-3 py-3', o.disabled ? 'cursor-not-allowed' : 'cursor-pointer')}>
            <input
              type="radio"
              name={id}
              value={o.id}
              checked={current === o.id}
              disabled={o.disabled}
              onChange={() => { haptic(); pick(o.id); }}
              aria-describedby={`${id}-${o.id}`}
              className="mt-0.5 w-5 h-5 shrink-0 accent-[hsl(var(--primary))]"
            />
            <span className="flex-1 min-w-0">
              <span className={cn('block text-sm font-semibold', o.disabled ? 'text-muted-foreground' : 'text-foreground')}>{o.label}</span>
              <span id={`${id}-${o.id}`} className="block text-xs text-muted-foreground mt-0.5">{o.disabled ? o.why : o.text}</span>
            </span>
          </label>
        ))}
      </div>
    </fieldset>
  );
}
