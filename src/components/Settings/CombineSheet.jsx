import { useEffect, useState } from 'react';
import { Check, Loader2 } from 'lucide-react';
import { Modal } from '../Shared/Modal.jsx';
import { useFinance } from '../../context/FinanceContext.jsx';
import { trailheadStep } from '../../lib/trailhead.js';
import { cn } from '../../lib/utils.js';
import { fmt } from '../../utils/formatters.js';
import { Switch } from './Switch.jsx';

const KINDS = {
  debts: 'Debt', recurringItems: 'Recurring', savingsGoals: 'Savings goal', plannedExpenses: 'Planned', pockets: 'Pocket',
  friendDebts: 'Friends', expectedIncome: 'Coming in', transactions: 'Activity',
};
const n = (count, one, many) => `${count} ${count === 1 ? one : many}`;
const holds = (c) => [n(c.transactions, 'transaction', 'transactions'), n(c.debts, 'debt', 'debts'), n(c.bills, 'recurring', 'recurring'), n(c.goals, 'goal', 'goals')].join(' · ');
const date = (iso) => (iso ? new Date(`${iso}T12:00:00`).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' }) : '');

/**
 * This account and the one joined to your Trailhead: prove the second, pick which to keep, look
 * at what counts as the same thing twice, then combine. Nothing changes before the last button.
 */
export function CombineSheet({ onClose, proven = false }) {
  const { unsaved, holdSaves } = useFinance();
  const [proof, setProof] = useState('');
  const [plan, setPlan] = useState(null);
  const [choices, setChoices] = useState({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function look(keepId, picked) {
    const res = await trailheadStep('merge_preview', { ...(keepId ? { keepId } : {}), choices: picked });
    if (res.error) setError(res.message); else setPlan(res);
    return !res.error;
  }
  // Both accounts already proved themselves ("I have another account"): straight to the choice.
  useEffect(() => { if (proven) look(null, {}); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  async function prove(e) {
    e.preventDefault();
    setBusy(true);
    setError('');
    const res = await trailheadStep('merge_open', { proof });
    if (res.error) setError(res.message); else await look(null, {});
    setBusy(false);
  }
  async function keep(id) {
    if (id === plan.keepId || busy) return;
    setBusy(true);
    setError('');
    setChoices({}); // the list is about the other account's items now
    await look(id, {});
    setBusy(false);
  }
  async function join(key, on) {
    const next = { ...choices, [key]: on };
    setChoices(next);
    setPlan((p) => ({ ...p, matches: p.matches.map((m) => (m.key === key ? { ...m, combine: on } : m)) }));
    setBusy(true);
    setError('');
    await look(plan.keepId, next);
    setBusy(false);
  }
  async function combine() {
    if (unsaved) { setError('Your latest changes are still saving. Try again in a moment.'); return; }
    setBusy(true);
    setError('');
    holdSaves(true); // nothing from this screen may land in the account being changed
    const res = await trailheadStep('merge', { keepId: plan.keepId, choices, seen: plan.seen });
    if (!res.error) { window.location.replace('/?trailhead=combined#/dashboard'); return; }
    holdSaves(false);
    if (res.error === 'merge_changed') await look(plan.keepId, choices);
    setError(res.message);
    setBusy(false);
  }

  if (!plan && proven) {
    return (
      <Modal title="Combine two accounts" onClose={onClose} size="sm">
        {error ? <p role="alert" className="text-sm text-destructive">{error}</p>
          : <p role="status" aria-label="Comparing the accounts" className="py-6 flex justify-center"><Loader2 className="w-5 h-5 animate-spin text-muted-foreground" /></p>}
      </Modal>
    );
  }
  if (!plan) {
    return (
      <Modal title="You have two accounts" onClose={onClose} size="sm">
        <form onSubmit={prove} className="space-y-3">
          <p className="text-sm text-muted-foreground">Your Trailhead already opens another FinanceOS account. Prove that one is yours too, and you can combine them. Nothing changes yet.</p>
          <label htmlFor="combine-proof" className="block text-sm font-semibold text-foreground">The other account’s password or FinanceOS recovery code</label>
          <input id="combine-proof" type="password" autoComplete="off" className="input w-full text-sm" value={proof} onChange={(e) => { setProof(e.target.value); setError(''); }} />
          {error && <p role="alert" className="text-xs text-destructive">{error}</p>}
          <button type="submit" disabled={busy || !proof.trim()} className="btn-primary w-full text-sm flex items-center justify-center gap-1.5">
            {busy && <Loader2 className="w-4 h-4 animate-spin" />} Continue
          </button>
          <button type="button" onClick={onClose} className="btn-secondary w-full text-sm">Keep them separate</button>
        </form>
      </Modal>
    );
  }

  const kept = plan.accounts.find((a) => a.id === plan.keepId);
  const closing = plan.accounts.find((a) => a.id !== plan.keepId);
  return (
    <Modal title="Combine two accounts" onClose={onClose}>
      <div className="space-y-5" aria-busy={busy}>
        <section className="space-y-2">
          <h3 id="combine-keep" className="text-sm font-semibold text-foreground">Which account do you keep?</h3>
          <div role="radiogroup" aria-labelledby="combine-keep" className="space-y-1.5">
            {plan.accounts.map((a) => {
              const on = a.id === plan.keepId;
              return (
                <button key={a.id} type="button" role="radio" aria-checked={on} disabled={plan.forced && !on} onClick={() => keep(a.id)}
                  className={cn('w-full text-left rounded-lg border px-3 py-2 min-h-[44px] flex items-center gap-2 disabled:opacity-50', on ? 'border-primary bg-primary/10' : 'border-border')}>
                  <span className="flex-1 min-w-0">
                    <span className="block text-sm font-semibold text-foreground truncate">{a.name}</span>
                    <span className="block text-xs text-muted-foreground">{holds(a.counts)}</span>
                  </span>
                  {on && <Check className="w-4 h-4 text-primary shrink-0" />}
                </button>
              );
            })}
          </div>
          <p className="text-xs text-muted-foreground">
            {plan.forced ? 'The owner’s account always stays. ' : ''}You keep {kept.name}’s sign-in and settings. {closing.name}’s data moves in, and that account closes.
          </p>
        </section>

        {plan.matches.length > 0 && (
          <section className="space-y-2">
            <h3 className="text-sm font-semibold text-foreground">Is this the same thing twice?</h3>
            <p className="text-xs text-muted-foreground">On keeps one copy, {kept.name}’s. Off keeps both.</p>
            <ul className="rounded-lg border border-border divide-y divide-border max-h-72 overflow-y-auto">
              {plan.matches.map((m) => (
                <li key={m.key} className="px-3 py-2 flex items-center gap-3">
                  <span className="flex-1 min-w-0 text-xs text-muted-foreground">
                    <span className="block text-sm text-foreground truncate">{m.keep.label}</span>
                    {[KINDS[m.list], date(m.keep.date), fmt.currencyExact(m.keep.amount)].filter(Boolean).join(' · ')}
                    {(m.other.amount !== m.keep.amount || m.other.label !== m.keep.label || m.other.date !== m.keep.date) && (
                      <span className="block truncate">and {[m.other.label, date(m.other.date), fmt.currencyExact(m.other.amount)].filter(Boolean).join(' · ')}</span>
                    )}
                  </span>
                  <Switch checked={m.combine} onChange={(on) => join(m.key, on)} label={`${m.keep.label} is the same`} />
                </li>
              ))}
            </ul>
          </section>
        )}

        <section className="rounded-lg bg-muted/50 px-3 py-3 space-y-1">
          <h3 className="text-sm font-semibold text-foreground">Afterwards</h3>
          <p className="text-xs text-muted-foreground" data-testid="combine-after">
            {holds(plan.after)}. You owe {fmt.currency(plan.after.owed)} in all.
            {plan.joined > 0 && ` ${n(plan.joined, 'duplicate', 'duplicates')} left out.`}
          </p>
          <p className="text-xs text-muted-foreground">
            {plan.banks.length > 0 && `Connect ${plan.banks.join(', ')} again afterwards. `}
            Reminders, bank emails and Apple Pay from {closing.name} need setting up again.
          </p>
          <p className="text-xs text-muted-foreground">Both accounts are backed up first. You can undo this in Settings for 30 days, then {closing.name} is deleted.</p>
        </section>

        {error && <p role="alert" className="text-xs text-destructive">{error}</p>}
        <button type="button" onClick={combine} disabled={busy} className="btn-primary w-full text-sm flex items-center justify-center gap-1.5">
          {busy && <Loader2 className="w-4 h-4 animate-spin" />} Combine into {kept.name}
        </button>
        <button type="button" onClick={onClose} disabled={busy} className="btn-secondary w-full text-sm">Keep them separate</button>
      </div>
    </Modal>
  );
}
