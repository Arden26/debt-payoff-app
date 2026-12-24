import { useState } from 'react';
import { Modal } from '../Shared/Modal.jsx';
import { useAuth } from '../../hooks/useAuth.jsx';
import { TOUR } from '../../data/guide.js';

/** Set when an account is created (useAuth), so only new people see the tour. */
export const TOUR_KEY = 'financeos_tour';

const pending = () => { try { return localStorage.getItem(TOUR_KEY) === '1'; } catch { return false; } };

export function Tour() {
  const { recoveryCode } = useAuth();
  const [open, setOpen] = useState(pending);
  const [step, setStep] = useState(0);
  // The recovery code comes first.
  if (!open || recoveryCode) return null;
  const done = () => { try { localStorage.removeItem(TOUR_KEY); } catch { /* ignore */ } setOpen(false); };
  const last = step === TOUR.length - 1;
  return (
    <Modal title={TOUR[step].title} onClose={done} size="sm">
      <div className="space-y-4">
        <p className="text-sm text-muted-foreground">{TOUR[step].text}</p>
        <p className="text-xs text-muted-foreground" aria-live="polite">{step + 1} of {TOUR.length}</p>
        <button type="button" className="btn-primary w-full text-sm" onClick={() => (last ? done() : setStep(step + 1))}>
          {last ? 'Start' : 'Next'}
        </button>
        {!last && <button type="button" className="w-full min-h-[40px] text-xs font-semibold text-muted-foreground" onClick={done}>Skip</button>}
      </div>
    </Modal>
  );
}
