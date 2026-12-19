import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react';
import { createPortal } from 'react-dom';
import { Check, Info, AlertTriangle, Sparkles, ArrowDown, Undo2, CloudOff, Divide, Bell } from 'lucide-react';
import { subscribeNotices, currentNotices, dismissNotice, pauseNotice, resumeNotice } from '../../lib/notify.js';
import { haptic } from '../../lib/native.js';
import './notices.css';

/** Icons a notice can ask for by name. Each tone has its own default. */
const ICONS = { done: Check, info: Info, error: AlertTriangle, sparkles: Sparkles, 'arrow-down': ArrowDown, undo: Undo2, 'cloud-off': CloudOff, split: Divide, bell: Bell };
const TONE_ICON = { done: 'done', info: 'info', error: 'error' };

const OUT_MS = 220;
const RING = 2 * Math.PI * 17; // the countdown ring's length
const reduced = () => !!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

/** Where a swiped-away notice was let go, so it sinks from there instead of jumping back. */
const exitFrom = new Map();

/**
 * Where to dock: just above the bottom tab bar on phones, 24px from the bottom on a computer,
 * centred past any sidebar. Measured from the style's own nav (every shell labels it "Pages"),
 * so it fits all four styles and follows the bar when it steps aside for the keyboard.
 */
function measureDock() {
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  let bottom = null;
  let left = 0;
  for (const nav of document.querySelectorAll('nav[aria-label="Pages"]')) {
    const r = nav.getBoundingClientRect();
    if (!r.width || !r.height || r.top >= vh) continue;
    const st = getComputedStyle(nav);
    if (st.visibility === 'hidden' || st.display === 'none' || Number(st.opacity) === 0) continue;
    if (r.width >= r.height && r.top > vh * 0.55) {
      bottom = Math.max(bottom ?? 0, Math.round(vh - r.top + 10));
    } else if (r.height > r.width && r.left < vw * 0.3) {
      const side = nav.closest('aside') ?? nav.parentElement ?? nav;
      left = Math.max(left, Math.round(side.getBoundingClientRect().right));
    }
  }
  return { bottom, left };
}

function useDock(active) {
  const [dock, setDock] = useState({ bottom: null, left: 0 });
  useLayoutEffect(() => {
    if (!active) return undefined;
    let raf = 0;
    const update = () => {
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(() => setDock((d) => {
        const n = measureDock();
        return n.bottom === d.bottom && n.left === d.left ? d : n;
      }));
    };
    update();
    const mo = new MutationObserver(update); // kb-open, page-locked, style changes
    mo.observe(document.documentElement, { attributes: true, attributeFilter: ['class', 'data-theme'] });
    window.addEventListener('resize', update);
    window.visualViewport?.addEventListener('resize', update);
    window.addEventListener('hashchange', update);
    const slow = setInterval(update, 1000); // the bar animates in on page changes
    return () => {
      cancelAnimationFrame(raf);
      mo.disconnect();
      window.removeEventListener('resize', update);
      window.visualViewport?.removeEventListener('resize', update);
      window.removeEventListener('hashchange', update);
      clearInterval(slow);
    };
  }, [active]);
  return dock;
}

function NoticeCard({ n, leaving }) {
  const [drag, setDrag] = useState(0);
  const [held, setHeld] = useState(false);
  const gesture = useRef(null);
  const swallow = useRef(false);
  const run = useRef({ started: Date.now(), left: n.duration });

  // A replaced notice (same id, new stamp) starts its countdown again.
  useEffect(() => { run.current = { started: Date.now(), left: n.duration }; }, [n.stamp, n.duration]);

  const close = () => dismissNotice(n.id);
  const hold = () => {
    if (held) return;
    setHeld(true);
    const r = run.current;
    r.left -= Date.now() - r.started;
    pauseNotice(n.id);
  };
  const release = () => {
    setHeld(false);
    run.current.started = Date.now();
    resumeNotice(n.id, run.current.left);
  };

  const onPointerDown = (e) => {
    if (leaving || e.button > 0 || e.target.closest('.nt-action')) return;
    gesture.current = { y: e.clientY, t: performance.now(), id: e.pointerId, moved: false };
    hold();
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
    setDrag(dy > 0 ? dy : dy * 0.18); // follows the finger down, resists going up
  };
  const onPointerUp = (e) => {
    const g = gesture.current;
    gesture.current = null;
    if (!g) return;
    const dy = e.clientY - g.y;
    const speed = dy / Math.max(1, performance.now() - g.t);
    if (g.moved) {
      swallow.current = true;
      if (dy > 40 || speed > 0.5) {
        haptic();
        exitFrom.set(n.id, Math.max(0, dy));
        close();
        return;
      }
    }
    setDrag(0);
    release();
  };
  const onPointerCancel = () => {
    if (!gesture.current) return;
    gesture.current = null;
    setDrag(0);
    release();
  };

  const tap = () => {
    if (swallow.current) { swallow.current = false; return; }
    if (!n.onTap) return;
    haptic();
    n.onTap();
    close();
  };
  const press = () => {
    haptic();
    n.action.onClick();
    close();
  };

  const Icon = ICONS[n.icon] ?? ICONS[TONE_ICON[n.tone]] ?? Check;
  const counting = n.duration > 0 && !reduced();
  const from = leaving ? (exitFrom.get(n.id) ?? 0) : 0;
  const style = {
    '--nt-drag': `${drag}px`,
    '--nt-from': `${from}px`,
    ...(drag ? { transition: 'none' } : null),
  };
  const Body = n.onTap ? 'button' : 'div';

  return (
    <div
      className={`nt nt-${n.tone}${leaving ? ' is-leaving' : ''}${held ? ' is-held' : ''}`}
      role={n.tone === 'error' ? 'alert' : 'status'}
      style={style}
      data-notice={n.id}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={onPointerCancel}
    >
      <Body className="nt-body" {...(n.onTap ? { type: 'button', onClick: tap } : {})}>
        <span className="nt-icon" aria-hidden="true">
          <svg viewBox="0 0 40 40" className="nt-ring">
            <circle cx="20" cy="20" r="17" className="nt-ring-track" />
            <circle
              key={n.stamp}
              cx="20" cy="20" r="17"
              className={`nt-ring-left${counting ? ' is-counting' : ''}`}
              style={{ strokeDasharray: RING, animationDuration: `${n.duration}ms` }}
            />
          </svg>
          <Icon size={16} strokeWidth={2.4} />
        </span>
        <span className="nt-text">
          <span className="nt-title">{n.title}</span>
          {n.text && <span className="nt-sub">{n.text}</span>}
        </span>
      </Body>
      {n.action && (
        <button type="button" className="nt-action" onClick={press} disabled={leaving}>
          {n.action.label}
        </button>
      )}
    </div>
  );
}

/**
 * Draws every notice from notify() (lib/notify.js), docked at the bottom above the tab bar.
 * Mounted once at the app root. Rendered into <body> so no transformed ancestor traps it.
 */
export function Notices() {
  const list = useSyncExternalStore(subscribeNotices, currentNotices, currentNotices);
  const [leaving, setLeaving] = useState([]);
  const prev = useRef(list);

  useEffect(() => {
    const gone = prev.current.filter((p) => !list.some((n) => n.id === p.id));
    prev.current = list;
    if (!gone.length) return undefined;
    if (reduced()) { gone.forEach((g) => exitFrom.delete(g.id)); return undefined; }
    setLeaving((l) => [...l, ...gone]);
    // Not cleared when the list changes again: each batch finishes its own exit.
    setTimeout(() => {
      setLeaving((l) => l.filter((x) => !gone.includes(x)));
      gone.forEach((g) => exitFrom.delete(g.id));
    }, OUT_MS + 20);
    return undefined;
  }, [list]);

  const shown = [
    ...leaving.filter((g) => !list.some((n) => n.id === g.id)).map((n) => ({ n, leaving: true })),
    ...list.map((n) => ({ n, leaving: false })),
  ].sort((a, b) => a.n.stamp - b.n.stamp);

  const dock = useDock(shown.length > 0);
  const style = {
    ...(dock.bottom != null ? { '--nt-bottom': `${dock.bottom}px` } : null),
    '--nt-left': `${dock.left}px`,
  };

  return createPortal(
    <section className={`nt-dock${dock.bottom != null ? ' has-bar' : ''}`} aria-live="polite" aria-label="Notifications" style={style}>
      {shown.map(({ n, leaving: out }) => (
        <NoticeCard key={out ? `${n.id}:${n.stamp}:out` : n.id} n={n} leaving={out} />
      ))}
    </section>,
    document.body
  );
}
