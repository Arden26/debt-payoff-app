import { useRef, useState } from 'react';
import { Pencil, Trash2 } from 'lucide-react';

/** Edit and delete for a list row: real icons, 40px targets (the old emoji buttons were ~28px). */
export function RowActions({ what, onEdit, onDelete, className = '' }) {
  return (
    <div className={`ux-actions can-hover:opacity-0 can-hover:group-hover:opacity-100 can-hover:focus-within:opacity-100 ${className}`}>
      <button type="button" onClick={onEdit} aria-label={`Edit ${what}`} title={`Edit ${what}`}><Pencil size={17} /></button>
      <button type="button" onClick={onDelete} aria-label={`Delete ${what}`} title={`Delete ${what}`} className="is-danger"><Trash2 size={17} /></button>
    </div>
  );
}

const OPEN = 160;

/**
 * Swipe a row left on a touch screen to reveal Delete (like Mail). Mouse and keyboard keep the
 * icon buttons; this only reacts to touch, and only when the swipe is mostly sideways.
 */
export function SwipeRow({ onEdit, onDelete, children }) {
  const [x, setX] = useState(0);
  const [drag, setDrag] = useState(false);
  const start = useRef(null);
  const base = useRef(0);
  const now = useRef(0); // the latest offset, for the release that follows the last move

  const down = (e) => {
    if (e.pointerType !== 'touch') return;
    start.current = { x: e.clientX, y: e.clientY, locked: null };
    base.current = now.current;
  };
  const move = (e) => {
    const s = start.current;
    if (!s) return;
    const dx = e.clientX - s.x;
    const dy = e.clientY - s.y;
    if (s.locked == null && Math.hypot(dx, dy) > 8) s.locked = Math.abs(dx) > Math.abs(dy) * 1.4 ? 'x' : 'y';
    if (s.locked !== 'x') return;
    setDrag(true);
    now.current = Math.max(-OPEN - 24, Math.min(0, base.current + dx));
    setX(now.current);
  };
  const up = () => {
    const s = start.current;
    start.current = null;
    if (!s || s.locked !== 'x') return;
    setDrag(false);
    now.current = now.current < -OPEN / 2 ? -OPEN : 0;
    setX(now.current);
  };

  return (
    <div className="ux-swipe">
      <div className="ux-swipe-acts" style={{ opacity: Math.min(1, Math.abs(x) / 36), pointerEvents: x === 0 ? 'none' : 'auto' }} aria-hidden="true">
        <button type="button" tabIndex={-1} className="is-edit" onClick={() => { now.current = 0; setX(0); onEdit?.(); }}><Pencil size={18} />Edit</button>
        <button type="button" tabIndex={-1} className="is-del" onClick={() => { now.current = 0; setX(0); onDelete(); }}><Trash2 size={18} />Delete</button>
      </div>
      <div className="ux-swipe-front" style={{ transform: x === 0 ? 'none' : `translateX(${x}px)`, background: x === 0 ? 'transparent' : 'rgb(var(--card))', transition: drag ? 'none' : 'transform .25s cubic-bezier(.2,.9,.3,1)', touchAction: 'pan-y' }}
        onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up}>
        {children}
      </div>
    </div>
  );
}
