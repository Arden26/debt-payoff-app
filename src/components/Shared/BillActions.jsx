import { useState } from 'react';
import { Bot, Plus } from 'lucide-react';
import { useFinance } from '../../context/FinanceContext.jsx';
import { notify } from '../../lib/notify.js';
import { claudeLink, copyForDuet, DUET_URL, payMessage, paysInDuet, SHOW_AGENTS } from '../../lib/agents.js';
import { cleanPayLink, payLinkFor } from '../../utils/payLink.js';
import { Modal } from './Modal.jsx';
import { PayLink, PayLinkField } from './PayLink.jsx';

/**
 * Under a bill or debt: "Pay online" (or "Add pay link"), and "Pay for me" for accounts that can
 * use agent apps. With a pay link and only Claude connected there is nothing to choose, so "Pay for
 * me" goes straight to Claude. Otherwise the sheets open from <BillSheet>, which the page renders outside its rows.
 */
export function BillActions({ recurringId, debtId, name, agents, onOpen, className = '' }) {
  const { state } = useFinance();
  const payLink = payLinkFor(state, { recurringId, debtId });
  const linked = Boolean(payLink);
  const onlyClaude = agents?.apps.length > 0 && agents.apps.every((a) => /claude/i.test(a.name));
  const inDuet = paysInDuet(state.settings);
  const message = payMessage({ name, isDebt: !recurringId, payLink });
  const open = (kind) => (e) => { e.stopPropagation(); onOpen({ kind, recurringId, debtId, name }); };
  return (
    <div className={`flex flex-wrap gap-1.5 ${className}`}>
      {linked ? <PayLink recurringId={recurringId} debtId={debtId} name={name} /> : (
        <button type="button" className="pay-link" onClick={open('link')} aria-label={`Add pay link for ${name}`}>
          <Plus size={13} aria-hidden="true" />Add pay link
        </button>
      )}
      {agents && linked && onlyClaude && (
        <a
          className="pay-link"
          href={inDuet ? DUET_URL : claudeLink(message)}
          target="_blank"
          rel="noopener noreferrer"
          aria-label={`Pay ${name} for me with Claude`}
          onClick={(e) => { e.stopPropagation(); if (inDuet) copyForDuet(message); }}
        >
          <Bot size={13} aria-hidden="true" />Pay for me
        </a>
      )}
      {agents && !(linked && onlyClaude) && (
        <button type="button" className="pay-link" onClick={open('ask')} aria-label={`Pay ${name} for me`}>
          <Bot size={13} aria-hidden="true" />Pay for me
        </button>
      )}
    </div>
  );
}

export function BillSheet({ sheet, agents, onOpen, onClose }) {
  if (!sheet) return null;
  return sheet.kind === 'link'
    ? <AddLinkSheet {...sheet} onClose={onClose} />
    : <AskSheet {...sheet} apps={agents?.apps || []} onOpen={onOpen} onClose={onClose} />;
}

function AddLinkSheet({ recurringId, debtId, name, onClose }) {
  const { state, dispatch } = useFinance();
  const [value, setValue] = useState('');
  const [error, setError] = useState('');
  const save = (e) => {
    e.preventDefault();
    const payLink = cleanPayLink(value);
    if (!payLink) { setError('That doesn\u2019t look like a website'); return; }
    const item = recurringId
      ? state.recurringItems.find((r) => r.id === recurringId)
      : state.debts.find((d) => d.id === debtId);
    if (item) dispatch({ type: recurringId ? 'UPDATE_RECURRING' : 'UPDATE_DEBT', payload: { ...item, payLink } });
    onClose();
  };
  return (
    <Modal title={`Pay link for ${name}`} onClose={onClose} size="sm">
      <form onSubmit={save} className="space-y-4">
        <PayLinkField id="add-pay-link" value={value} onChange={(e) => { setValue(e.target.value); setError(''); }} error={error} />
        <button type="submit" className="btn-primary w-full">Save link</button>
      </form>
    </Modal>
  );
}

function AskSheet({ recurringId, debtId, name, apps, onOpen, onClose }) {
  const { state } = useFinance();
  const payLink = payLinkFor(state, { recurringId, debtId });
  const linked = Boolean(payLink);
  const ask = payMessage({ name, isDebt: !recurringId, payLink });
  const inDuet = paysInDuet(state.settings);
  const has = (app) => apps.some((a) => a.name.toLowerCase().includes(app));
  const copy = () => navigator.clipboard?.writeText(ask)
    .then(() => notify({ title: 'Message copied', text: 'Paste it in your agent app and send.' }))
    .catch(() => {});
  const setUp = () => {
    sessionStorage.setItem(SHOW_AGENTS, '1');
    onClose();
    window.location.hash = '/settings';
  };
  return (
    <Modal title={`Pay ${name} for me`} onClose={onClose} size="sm">
      <div className="space-y-3">
        <p className="text-sm text-muted-foreground">
          {apps.length
            ? 'Your agent opens the pay link, checks with you before paying, then marks it paid here.'
            : 'Connect Claude or Muse once. Then it can open the pay link, check with you, pay and mark it paid here.'}
        </p>
        {!linked && (
          <button type="button" className="btn-secondary w-full" onClick={() => onOpen({ kind: 'link', recurringId, debtId, name })}>
            Add its pay link first
          </button>
        )}
        {apps.length === 0 ? (
          <button type="button" className="btn-primary w-full" onClick={setUp}>Set it up</button>
        ) : (
          <>
            {has('claude') && (
              <a className="btn-primary w-full flex items-center justify-center" href={inDuet ? DUET_URL : claudeLink(ask)} target="_blank" rel="noopener noreferrer" onClick={() => { if (inDuet) copyForDuet(ask); }}>Ask Claude</a>
            )}
            {has('muse') && (
              <a className="btn-secondary w-full flex items-center justify-center" href="https://muse.ai/" target="_blank" rel="noopener noreferrer" onClick={copy}>Ask Muse</a>
            )}
            <button type="button" className="w-full py-2 text-xs font-semibold text-muted-foreground" onClick={copy}>Copy the message</button>
          </>
        )}
      </div>
    </Modal>
  );
}
