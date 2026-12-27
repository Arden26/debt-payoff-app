import { ChevronDown } from 'lucide-react';

/** The explanation behind a number, out of the way until someone asks for it. */
export function Why({ label = 'How this works', children }) {
  return (
    <details className="ux-why">
      <summary>{label}<ChevronDown size={14} aria-hidden="true" /></summary>
      <div className="space-y-1.5">{children}</div>
    </details>
  );
}
