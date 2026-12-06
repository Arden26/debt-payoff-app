import { Undo2 } from 'lucide-react';
import { useUndoToast, dismissUndo } from '../../lib/undo.js';

/** "Deleted. Undo" pill above the tab bar, shared by every style. */
export function UndoToast() {
  const t = useUndoToast();
  if (!t) return null;
  return (
    <div className={`ux-toast${t.onUndo ? '' : ' is-note'}`} role="status" aria-live="polite" key={t.id}>
      <span>{t.message}</span>
      {t.onUndo && <button type="button" onClick={() => { t.onUndo(); dismissUndo(); }}><Undo2 size={15} aria-hidden="true" />Undo</button>}
    </div>
  );
}
