import { useEffect, useRef, useSyncExternalStore } from 'react';
import { createPortal } from 'react-dom';
import { answerConfirm, currentConfirm, subscribeConfirm } from '../../lib/confirm.js';
import { usePageLock, haptic } from '../../lib/native.js';
import './confirm.css';

export function ConfirmSheet() {
  const q = useSyncExternalStore(subscribeConfirm, currentConfirm, () => null);
  return q ? createPortal(<Sheet q={q} />, document.body) : null;
}

function Sheet({ q }) {
  const cancelRef = useRef(null);
  usePageLock();
  useEffect(() => {
    const previous = document.activeElement;
    cancelRef.current?.focus({ preventScroll: true });
    const onKey = (e) => { if (e.key === 'Escape') { e.stopPropagation(); answerConfirm(false); } };
    document.addEventListener('keydown', onKey, true);
    return () => {
      document.removeEventListener('keydown', onKey, true);
      if (previous instanceof HTMLElement) previous.focus({ preventScroll: true });
    };
  }, []);

  return (
    <div className="cf-scrim" onClick={() => answerConfirm(false)}>
      <div className="cf-sheet" role="alertdialog" aria-modal="true" aria-describedby="cf-message" aria-label={q.confirmLabel} onClick={(e) => e.stopPropagation()}>
        <div className="cf-group">
          <p id="cf-message">{q.message}</p>
          <button type="button" className={q.destructive ? 'is-destructive' : ''} onClick={() => { haptic(); answerConfirm(true); }}>
            {q.confirmLabel}
          </button>
        </div>
        <button ref={cancelRef} type="button" className="cf-cancel" onClick={() => answerConfirm(false)}>Cancel</button>
      </div>
    </div>
  );
}
