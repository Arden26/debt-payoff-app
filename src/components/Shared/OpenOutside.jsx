import { ExternalLink } from 'lucide-react';
import { outsideUrl } from '../../lib/embedded.js';

/** Inside another page's frame: a row that opens this part of the app in its own tab instead. */
export function OpenOutside({ title, sub = 'Opens FinanceOS in its own tab', page = 'settings', className = '' }) {
  return (
    <a href={outsideUrl(page)} target="_blank" rel="noopener"
      className={`w-full px-4 py-3 min-h-[56px] flex items-center gap-3 text-left hover:bg-muted/40 transition-colors ${className}`}>
      <span className="flex-1 min-w-0">
        <span className="block text-sm font-semibold text-foreground">{title}</span>
        <span className="block text-xs text-muted-foreground">{sub}</span>
      </span>
      <ExternalLink className="w-4 h-4 text-muted-foreground shrink-0" aria-hidden="true" />
    </a>
  );
}
