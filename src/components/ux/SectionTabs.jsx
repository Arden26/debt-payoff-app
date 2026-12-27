import { useEffect, useRef, useState } from 'react';
import { haptic } from '../../lib/native.js';

// The section each page was last on, so coming back to a page returns you there.
const last = {};

/**
 * Tabs inside a page: one section at a time, so no page is a long scroll. `sections` is
 * [{ id, label, content }]; empty ones (content null) leave their tab out. The bar scrolls away
 * with the page, so nothing ever slides under it.
 */
export function SectionTabs({ page, label, sections }) {
  const shown = sections.filter((s) => s && s.content);
  const [picked, setPicked] = useState(last[page]);
  const barRef = useRef(null);
  const here = shown.find((s) => s.id === picked) ?? shown[0];
  useEffect(() => { last[page] = picked; }, [page, picked]);
  if (!here) return null;

  const pick = (id) => { if (id !== here.id) { haptic(); setPicked(id); } };
  const onKeyDown = (e) => {
    const step = { ArrowRight: 1, ArrowLeft: -1 }[e.key];
    if (!step) return;
    e.preventDefault();
    const next = shown[(shown.indexOf(here) + step + shown.length) % shown.length];
    pick(next.id);
    barRef.current?.querySelector(`[data-tab="${next.id}"]`)?.focus();
  };

  return (
    <div className="ux-sections">
      {shown.length > 1 && (
        <div ref={barRef} className="ux-tabs" role="tablist" aria-label={label} onKeyDown={onKeyDown}>
          {shown.map((s) => (
            <button
              key={s.id} type="button" role="tab" id={`${page}-tab-${s.id}`} data-tab={s.id}
              aria-selected={s.id === here.id} aria-controls={`${page}-pane`} tabIndex={s.id === here.id ? 0 : -1}
              onClick={() => pick(s.id)}
            >
              {s.label}
            </button>
          ))}
        </div>
      )}
      <div key={here.id} id={`${page}-pane`} role={shown.length > 1 ? 'tabpanel' : undefined} aria-labelledby={shown.length > 1 ? `${page}-tab-${here.id}` : undefined}
        data-section={here.id} className="ux-pane">
        {here.content}
      </div>
    </div>
  );
}
