import { useCallback, useEffect, useId, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { X, Sparkles, ChevronRight } from 'lucide-react';
import { haptic } from '../../lib/native.js';
import './whatsnew.css';

const SHOW_FOR = 10_000; // a banner nobody touches slides away after this
const reduced = () => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

/**
 * "What's new" as FinanceOS's own banner (Arden picked the pill, Dec 8 2026): a small capsule in
 * the style's accent colour springs down from the top, and tapping it opens a card in the
 * style's own surface, type and buttons. It never covers the page and goes away by itself.
 * - Tap it (or pull it down) to open the details in place; swipe it up to put it away.
 * - With a mouse: click to open, the × or Esc to put it away. Hovering keeps it up.
 * Rendered into <body> so no transformed ancestor can trap its position: fixed.
 */
export function WhatsNewBanner({ fresh, onDone, onHistory }) {
  const [phase, setPhase] = useState('in'); // in → shown → out (swiped up) or fade
  const [open, setOpen] = useState(false);
  const [held, setHeld] = useState(false); // a finger, the pointer or focus is on it
  const [drag, setDrag] = useState(0);
  const cardRef = useRef(null);
  const gesture = useRef(null);
  const swallowClick = useRef(false);
  const doneRef = useRef(onDone);
  doneRef.current = onDone;
  const bodyId = useId();

  const first = fresh[0];
  const more = fresh.length - 1;

  const leaving = useRef(false);
  const dismiss = useCallback((how = 'up') => {
    if (leaving.current) return;
    leaving.current = true;
    setPhase(how === 'up' ? 'out' : 'fade');
    setTimeout(() => doneRef.current(), reduced() ? 0 : how === 'up' ? 320 : 220);
  }, []);

  // Slide in on the next frame so the transition runs.
  useEffect(() => {
    const raf = requestAnimationFrame(() => setPhase((p) => (p === 'in' ? 'shown' : p)));
    return () => cancelAnimationFrame(raf);
  }, []);

  // Go away by itself unless it's open, held, or the app isn't on screen.
  useEffect(() => {
    if (phase !== 'shown' || open || held) return undefined;
    let left = SHOW_FOR;
    let started = Date.now();
    let t = document.hidden ? null : setTimeout(() => dismiss('up'), left);
    const onVis = () => {
      if (document.hidden) { clearTimeout(t); t = null; left -= Date.now() - started; }
      else if (!t) { started = Date.now(); t = setTimeout(() => dismiss('up'), Math.max(left, 3000)); }
    };
    document.addEventListener('visibilitychange', onVis);
    return () => { clearTimeout(t); document.removeEventListener('visibilitychange', onVis); };
  }, [phase, open, held, dismiss]);

  // Esc puts it away (or closes the details first).
  useEffect(() => {
    const onKey = (e) => {
      if (e.key !== 'Escape') return;
      if (document.querySelector('[role="dialog"][aria-modal="true"]')) return; // a sheet is on top
      if (open) setOpen(false); else dismiss('up');
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [open, dismiss]);

  // Swipe: up puts it away, down opens it. Anything under a few pixels is a tap.
  const onPointerDown = (e) => {
    if (e.button !== 0 || e.target.closest('button:not(.wn-face), a')) return;
    gesture.current = { y: e.clientY, t: performance.now(), id: e.pointerId, moved: false };
    setHeld(true);
  };
  const onPointerMove = (e) => {
    const g = gesture.current;
    if (!g || g.id !== e.pointerId) return;
    const dy = e.clientY - g.y;
    if (!g.moved && Math.abs(dy) < 6) return;
    if (!g.moved) {
      g.moved = true;
      try { e.currentTarget.setPointerCapture(e.pointerId); } catch { /* fine */ }
    }
    // Open details scroll; only drag the card when they're scrolled to the top.
    const scroller = cardRef.current?.querySelector('.wn-details');
    if (open && scroller && scroller.scrollTop > 0 && dy > 0) return;
    setDrag(dy < 0 ? dy : dy * 0.35); // a little give downwards, like a rubber band
  };
  const onPointerUp = (e) => {
    const g = gesture.current;
    gesture.current = null;
    setHeld(e.pointerType === 'mouse'); // a mouse still hovers
    if (!g || !g.moved) return;
    swallowClick.current = true;
    const dy = e.clientY - g.y;
    const away = -dy; // upwards, back where it came from
    const speed = away / Math.max(1, performance.now() - g.t); // px per ms
    if (away > 36 || speed > 0.45) { haptic(); dismiss('up'); return; }
    setDrag(0);
    if (!open && away < -40) { haptic(); setOpen(true); }
  };
  const onPointerCancel = () => { gesture.current = null; setDrag(0); setHeld(false); };

  const toggle = () => {
    if (swallowClick.current) { swallowClick.current = false; return; }
    setOpen((o) => !o);
  };

  const style = drag ? { '--wn-drag': `${drag}px`, transition: 'none' } : undefined;

  return createPortal(
    <>
      {open && <div className="wn-scrim" onClick={() => setOpen(false)} aria-hidden="true" />}
      <section
        className={`wn wn-${phase}${open ? ' is-open' : ''}`}
        aria-label="What’s new"
        aria-live="polite"
        onMouseEnter={() => setHeld(true)}
        onMouseLeave={() => { if (!gesture.current) setHeld(false); }}
        onFocus={() => setHeld(true)}
        onBlur={(e) => { if (!e.currentTarget.contains(e.relatedTarget)) setHeld(false); }}
      >
        <div
          ref={cardRef}
          className="wn-card"
          style={style}
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerUp}
          onPointerCancel={onPointerCancel}
        >
          <button
            type="button"
            className="wn-face"
            onClick={toggle}
            aria-expanded={open}
            aria-controls={bodyId}
            data-haptic
          >
            <span className="wn-icon" aria-hidden="true"><Sparkles size={18} strokeWidth={2.2} /></span>
            <span className="wn-text">
              <span className="wn-meta">
                <span className="wn-app">New in FinanceOS</span>
                {more > 0 && <span className="wn-time">{fresh.length} updates</span>}
              </span>
              <span className="wn-title">{first.title}</span>
              {!open && <span className="wn-sub">{first.items[0]}</span>}
            </span>
            {!open && <ChevronRight className="wn-chev" size={18} aria-hidden="true" />}
          </button>
          <button type="button" className="wn-x" onClick={() => dismiss('up')} aria-label="Dismiss What’s new">
            <X size={14} strokeWidth={2.6} aria-hidden="true" />
          </button>

          <div id={bodyId} className="wn-details" hidden={!open}>
            {fresh.map((r, i) => (
              <div key={r.id} className="wn-release">
                {i > 0 && <h3 className="wn-rtitle">{r.title}</h3>}
                <ul>
                  {r.items.map((item) => <li key={item}>{item}</li>)}
                </ul>
              </div>
            ))}
          </div>
          {open && (
            <div className="wn-actions">
              <button type="button" onClick={onHistory} data-haptic>All updates</button>
              <button type="button" className="is-main" onClick={() => dismiss('fade')} data-haptic>Got it</button>
            </div>
          )}
        </div>
      </section>
    </>,
    document.body
  );
}
