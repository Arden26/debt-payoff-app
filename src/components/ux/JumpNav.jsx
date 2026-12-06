import { useEffect, useRef, useState } from 'react';
import { reducedMotion } from '../../lib/motion.js';

const anchorOf = (el) => (el.classList.contains('contents') ? el.firstElementChild : el);
const topOf = (el) => { const a = anchorOf(el); return a ? a.getBoundingClientRect().top + window.scrollY : 0; };

/**
 * Chips that jump to the sections of a long page. A section is any element inside `root`
 * with a data-jump="Label" attribute; the chips are found after the page has drawn, so
 * pages only need to label their sections. Sticks to the top while you scroll.
 */
export function JumpNav({ rootRef, deps = [] }) {
  const [items, setItems] = useState([]);
  const [here, setHere] = useState(0);
  const found = useRef([]);

  useEffect(() => {
    const root = rootRef.current;
    if (!root) return undefined;
    const read = () => {
      // In the order they appear on the page, which on a phone isn't always the order in the markup.
      const els = [...root.querySelectorAll('[data-jump]')]
        .filter((el) => anchorOf(el)?.getClientRects().length > 0)
        .sort((a, b) => topOf(a) - topOf(b));
      found.current = els;
      setItems((prev) => {
        const next = els.map((el) => el.dataset.jump);
        return prev.length === next.length && prev.every((x, i) => x === next[i]) ? prev : next;
      });
    };
    read();
    const mo = new MutationObserver(read);
    mo.observe(root, { childList: true, subtree: true });
    return () => mo.disconnect();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);

  // Light the chip of the section you're reading.
  useEffect(() => {
    const on = () => {
      let idx = 0;
      found.current.forEach((el, i) => {
        if (anchorOf(el).getBoundingClientRect().top < window.innerHeight * 0.35) idx = i;
      });
      setHere(idx);
    };
    on();
    window.addEventListener('scroll', on, { passive: true });
    return () => window.removeEventListener('scroll', on);
  }, [items]);

  if (items.length < 3) return null;
  const go = (i) => {
    const el = found.current[i];
    if (!el) return;
    anchorOf(el)?.scrollIntoView({ behavior: reducedMotion() ? 'auto' : 'smooth', block: 'start' });
  };
  return (
    <nav className="ux-jump" aria-label="Sections on this page">
      {items.map((label, i) => (
        <button key={label} type="button" aria-current={i === here ? 'true' : undefined} onClick={() => go(i)}>{label}</button>
      ))}
    </nav>
  );
}
