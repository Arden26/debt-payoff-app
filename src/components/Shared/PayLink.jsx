import { ExternalLink } from 'lucide-react';
import { useFinance } from '../../context/FinanceContext.jsx';
import { payLinkFor } from '../../utils/payLink.js';

/** "Pay online", when the bill or debt has a payment website. Renders nothing otherwise. */
export function PayLink({ recurringId, debtId, name, label = 'Pay online', className = '' }) {
  const { state } = useFinance();
  const href = payLinkFor(state, { recurringId, debtId });
  if (!href) return null;
  return (
    <a
      href={href}
      target="_blank"
      rel="noopener noreferrer"
      className={`pay-link ${className}`}
      aria-label={name ? `${label} for ${name}` : undefined}
      onClick={(e) => e.stopPropagation()}
    >
      {label}
      <ExternalLink size={13} aria-hidden="true" />
    </a>
  );
}

/** The optional website field in the bill and debt forms. */
export function PayLinkField({ id, value, onChange, error }) {
  return (
    <div className="col-span-2">
      <label className="label" htmlFor={id}>Payment website (optional)</label>
      <input
        id={id}
        className={`input ${error ? 'border-red-400' : ''}`}
        type="text"
        inputMode="url"
        autoCapitalize="none"
        autoCorrect="off"
        spellCheck={false}
        placeholder="chase.com"
        value={value}
        onChange={onChange}
      />
      {error
        ? <p className="text-xs text-red-500 mt-0.5">{error}</p>
        : <p className="text-xs text-slate-400 mt-0.5">Paste where you pay it, and a Pay online button shows up with it.</p>}
    </div>
  );
}
