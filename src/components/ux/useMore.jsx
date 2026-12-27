import { useState } from 'react';
import { ChevronDown } from 'lucide-react';

/**
 * A long list that shows its first few rows, with a button for the rest. Returns the rows to draw
 * and the button (null when everything already fits). One hidden row is never worth a tap.
 */
export function useMore(list, count) {
  const [all, setAll] = useState(false);
  const hidden = list.length - count;
  if (hidden <= 1) return [list, null];
  return [all ? list : list.slice(0, count), (
    <button type="button" className="ux-fold ux-more" aria-expanded={all} onClick={() => setAll((v) => !v)}>
      <span>{all ? 'Show less' : `${hidden} more`}</span>
      <ChevronDown size={18} aria-hidden="true" />
    </button>
  )];
}
