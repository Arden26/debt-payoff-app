import { cn } from '../../lib/utils.js';

/** An on/off switch in the app's own colours. */
export function Switch({ checked, onChange, label, disabled = false }) {
  return (
    <button
      role="switch"
      aria-checked={checked}
      aria-label={label}
      onClick={() => onChange(!checked)}
      disabled={disabled}
      className={cn(
        'relative w-11 h-6 rounded-full shrink-0 transition-colors border disabled:opacity-50',
        checked ? 'bg-primary border-primary' : 'bg-muted border-border'
      )}
    >
      <span
        className={cn(
          'absolute top-1/2 -translate-y-1/2 w-4 h-4 rounded-full transition-all',
          checked ? 'left-[calc(100%-1.25rem)] bg-primary-foreground' : 'left-1 bg-muted-foreground'
        )}
      />
    </button>
  );
}
