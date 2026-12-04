import { useEffect, useId, useRef, useState } from 'react';
import { useSwipeToClose } from '../../lib/native.js';

/**
 * A dialog: a bottom sheet on a phone (slides up, swipe down or tap outside to close, sits on
 * top of the keyboard), a centred card on wider screens.
 */
export function Modal({ title, onClose, children, size = 'md' }) {
  const titleId = useId();
  const [closing, setClosing] = useState(false);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  // Play the sheet's slide-down before it goes (phones only; the animation is CSS).
  const close = () => {
    if (closing) return;
    if (window.innerWidth >= 640 || window.matchMedia('(prefers-reduced-motion: reduce)').matches) { onClose(); return; }
    setClosing(true);
    setTimeout(() => onCloseRef.current(), 220);
  };
  const closeRef = useRef(close);
  closeRef.current = close;
  const panelRef = useRef(null);
  const swipeRef = useSwipeToClose(() => onCloseRef.current());

  useEffect(() => {
    const previous = document.activeElement;
    const onKey = (e) => e.key === 'Escape' && closeRef.current();
    document.addEventListener('keydown', onKey);
    document.body.style.overflow = 'hidden';
    panelRef.current?.focus();
    return () => {
      document.removeEventListener('keydown', onKey);
      document.body.style.overflow = '';
      if (previous instanceof HTMLElement) previous.focus();
    };
  }, []);

  const sizes = { sm: 'max-w-sm', md: 'max-w-lg', lg: 'max-w-2xl', xl: 'max-w-3xl' };

  return (
    <div className={`sheet-scrim fixed inset-0 z-50 flex items-end sm:items-center justify-center p-0 sm:p-4${closing ? ' is-closing' : ''}`}>
      <div className="sheet-backdrop absolute inset-0 bg-black/40 backdrop-blur-sm" onClick={close} />
      <div
        ref={(node) => { panelRef.current = node; swipeRef(node); }}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        tabIndex={-1}
        className={`sheet-panel relative bg-card border border-border w-full ${sizes[size]} rounded-t-2xl sm:rounded-2xl shadow-2xl flex flex-col sm:animate-fade-in outline-none`}
      >
        <div className="sheet-grab" aria-hidden="true" />
        <div className="flex items-center justify-between px-5 py-4 border-b border-slate-100 flex-shrink-0">
          <h2 id={titleId} className="font-display text-xl font-normal tracking-tight text-foreground">{title}</h2>
          <button
            onClick={close}
            aria-label="Close"
            className="p-2 -m-0.5 rounded-full text-slate-400 hover:text-slate-600 hover:bg-slate-100 transition-colors"
          >
            <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
              <path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" />
            </svg>
          </button>
        </div>
        <div className="overflow-y-auto overscroll-contain p-5 flex-1">{children}</div>
      </div>
    </div>
  );
}
