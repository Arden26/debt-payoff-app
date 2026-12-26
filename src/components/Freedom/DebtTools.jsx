import { useMemo, useState } from 'react';
import { useFinance } from '../../context/FinanceContext.jsx';
import { CardHead } from '../ui/layout.jsx';
import { cn } from '../../lib/utils.js';
import { windfallWhatIf, utilLevel } from '../../utils/freedom.js';
import { useFreedom, usd, monthsText } from './useFreedom.js';
import { Collapsible } from '../ux/Collapsible.jsx';

/**
 * Debt page tools: a windfall what-if, the lower-rate finder with a call script, and card
 * utilization with which card to pay first for your score. Shared components, so they take on
 * Aura and Pulse.
 */

const monthYear = (d) => (d ? new Date(d).toLocaleDateString('en-US', { month: 'short', year: 'numeric' }) : null);
const freeDate = (s) => (s?.date ? monthYear(s.date) : null);

/** 4. A refund or bonus on your debts: how much sooner, how much interest saved. */
export function WindfallCard({ className }) {
  const { state, dispatch } = useFinance();
  const { starter } = useFreedom();
  const active = state.debts.filter((d) => parseFloat(d.balance) > 0);
  const [amount, setAmount] = useState('');
  const [debtId, setDebtId] = useState('');
  const [fundFirst, setFundFirst] = useState(true);
  const [done, setDone] = useState(false);
  const lump = parseFloat(String(amount).replace(/[$,\s]/g, '')) || 0;
  const toFund = starter.goal && !starter.full && fundFirst ? Math.min(lump, starter.gap) : 0;
  const toDebt = Math.max(0, lump - toFund);
  const w = useMemo(() => windfallWhatIf(state, toDebt, { debtId: debtId || undefined }), [state, toDebt, debtId]);

  if (!active.length) return null;

  const apply = () => {
    if (toFund > 0) dispatch({ type: 'CONTRIBUTE_SAVINGS', goalId: starter.goal.id, goalName: starter.goal.name, amount: toFund });
    for (const a of w?.applied || []) {
      dispatch({ type: 'MAKE_DEBT_PAYMENT', debtId: a.id, debtName: a.name, amount: a.amount, notes: 'Windfall' });
    }
    setDone(true);
    setAmount('');
  };

  return (
    <section className={cn('card p-4 md:p-5 min-w-0 space-y-3', className)}>
      <CardHead eyebrow="Tax refund, bonus, gift" title="What if extra money came in?" />
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
        <input className="input min-w-0" inputMode="decimal" placeholder="Amount, e.g. 1200" value={amount} onChange={(e) => { setAmount(e.target.value); setDone(false); }} aria-label="Windfall amount" />
        <select className="input min-w-0" value={debtId} onChange={(e) => setDebtId(e.target.value)} aria-label="Put it on">
          <option value="">Your plan’s order</option>
          {active.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
        </select>
      </div>
      {starter.goal && !starter.full && lump > 0 && (
        <label className="flex items-center gap-2 text-xs text-muted-foreground min-h-[32px]">
          <input type="checkbox" checked={fundFirst} onChange={(e) => setFundFirst(e.target.checked)} className="w-4 h-4" />
          Fill the starter fund first ({usd(Math.min(lump, starter.gap))} of it)
        </label>
      )}
      {done && <p className="text-sm text-income" role="status">Logged. Your balances and payoff date are updated.</p>}
      {lump > 0 && toDebt <= 0 && <p className="text-sm text-muted-foreground">All of it fills your starter fund.</p>}
      {w && (
        <div className="space-y-2">
          <div className="grid grid-cols-2 gap-2">
            <div className="rounded-xl bg-muted/60 px-3 py-2.5">
              <p className="text-xs text-muted-foreground">Debt-free sooner by</p>
              <p className="font-display text-2xl tabular-nums text-income">{w.debtFree ? 'Today' : w.monthsSooner != null ? monthsText(w.monthsSooner) || 'under a month' : '—'}</p>
            </div>
            <div className="rounded-xl bg-muted/60 px-3 py-2.5">
              <p className="text-xs text-muted-foreground">Interest saved</p>
              <p className="font-display text-2xl tabular-nums text-income">{usd(w.interestSaved)}</p>
            </div>
          </div>
          <p className="text-xs text-muted-foreground">
            {w.applied.map((a) => `${usd(a.amount)} on ${a.name}${a.clears ? ' (paid off)' : ''}`).join(', ')}.
            {!w.debtFree && freeDate(w.base) && freeDate(w.after) ? ` Debt-free ${freeDate(w.after)} instead of ${freeDate(w.base)}, on the same monthly payment.` : ''}
            {w.leftover > 0 ? ` ${usd(w.leftover)} is left over after every debt is paid.` : ''}
          </p>
          <button type="button" className="btn-primary" onClick={apply}>I’m doing this: log it</button>
        </div>
      )}
    </section>
  );
}

/** 5. Debts that could cost less, with a script for the call. */
export function LowerRateCard({ className }) {
  const { lowerRate } = useFreedom();
  const [open, setOpen] = useState(null);
  const [copied, setCopied] = useState(null);
  if (!lowerRate.debts.length) return null;
  const copy = async (d) => {
    try { await navigator.clipboard.writeText(d.script); setCopied(d.id); setTimeout(() => setCopied(null), 1800); } catch { /* no clipboard: the text is on screen */ }
  };
  const best = lowerRate.debts
    .flatMap((d) => d.ideas.map((i) => ({ name: d.name, saves: i.saves || 0 })))
    .sort((a, b) => b.saves - a.saves)[0];
  return (
    <Collapsible className={className} eyebrow="Worth a phone call" title="Lower your rate"
      value={best?.saves ? `Save about ${usd(best.saves)} on ${best.name}` : `${lowerRate.debts.length} card${lowerRate.debts.length === 1 ? '' : 's'} to ask about`}>
      <div className="space-y-3">
      <ul className="grid grid-cols-1 gap-3 lg:grid-cols-2 items-start">
        {lowerRate.debts.map((d) => (
          <li key={d.id} className="rounded-xl border border-border px-3 py-3 space-y-2">
            <div className="min-w-0">
              <b className="block truncate">{d.name}</b>
              <span className="block text-xs text-muted-foreground tabular-nums">{usd(d.balance)} at {d.apr.toFixed(1)}% · about {usd(d.yearInterest)} interest this year</span>
            </div>
            <ul className="space-y-1.5">
              {[...d.ideas].sort((a, b) => (b.saves || 0) - (a.saves || 0)).map((i) => (
                <li key={i.id} className="text-sm">
                  <span className="font-semibold">{i.title}</span>
                  {i.saves ? <span className="text-income font-semibold tabular-nums"> · save ~{usd(i.saves)}</span> : null}
                  <p className="text-xs text-muted-foreground mt-0.5">{i.detail}</p>
                </li>
              ))}
            </ul>
            <button type="button" className="text-xs font-semibold text-primary hover:underline min-h-[32px]" aria-expanded={open === d.id} onClick={() => setOpen(open === d.id ? null : d.id)}>
              {open === d.id ? 'Hide the call script' : 'What to say when you call'}
            </button>
            {open === d.id && (
              <div className="space-y-2">
                <p className="whitespace-pre-line text-sm rounded-xl bg-muted/60 px-3 py-2.5 select-text">{d.script}</p>
                <button type="button" className="btn-secondary text-xs" onClick={() => copy(d)}>{copied === d.id ? 'Copied' : 'Copy script'}</button>
              </div>
            )}
          </li>
        ))}
      </ul>
      <p className="text-xs text-muted-foreground">Estimates over the next year at your current payment. The number to call is on the back of your card or your statement. Never close your oldest card just to move a balance.</p>
      </div>
    </Collapsible>
  );
}

const LEVEL = {
  great: { label: 'Great', bar: 'bg-income', text: 'text-income' },
  good: { label: 'Good', bar: 'bg-income', text: 'text-income' },
  fair: { label: 'Fair', bar: 'bg-attention', text: 'text-attention' },
  high: { label: 'High', bar: 'bg-expense', text: 'text-expense' },
  maxed: { label: 'Maxed', bar: 'bg-expense', text: 'text-expense' },
};

function LimitInput({ debt }) {
  const { state, dispatch } = useFinance();
  const [v, setV] = useState('');
  const save = (e) => {
    e.preventDefault();
    const limit = parseFloat(String(v).replace(/[$,\s]/g, ''));
    if (!(limit > 0)) return;
    const full = state.debts.find((d) => d.id === debt.id);
    if (full) dispatch({ type: 'UPDATE_DEBT', payload: { ...full, creditLimit: limit, kind: full.kind || 'card' } });
  };
  return (
    <form onSubmit={save} className="flex gap-2 items-center">
      <span className="text-sm min-w-0 flex-1 truncate">{debt.name}</span>
      <input className="input !w-28" inputMode="decimal" placeholder="Limit" value={v} onChange={(e) => setV(e.target.value)} aria-label={`Credit limit for ${debt.name}`} />
      <button type="submit" className="btn-secondary text-xs shrink-0" disabled={!(parseFloat(v) > 0)}>Save</button>
    </form>
  );
}

/** 7. How much of each card's limit is used, and which to pay first for your score. */
export function UtilizationCard({ className }) {
  const { utilization: u } = useFreedom();
  const { state } = useFinance();
  if (!u.cards.length && !u.missing.length) return null;
  const level = utilLevel(u.overall);
  const planFirst = state.debts.find((d) => d.id === u.first?.id);
  return (
    <Collapsible className={className} eyebrow="For your credit score" title="Card utilization" tone={level === 'high' || level === 'maxed' ? 'bad' : undefined}
      value={u.overall != null ? `${Math.round(u.overall * 100)}% of your limits used · ${LEVEL[level].label}` : 'Add your card limits'}>
      <div className="space-y-3">
      {u.overall != null && (
        <div className="flex items-baseline justify-between gap-3">
          <span className="text-sm text-muted-foreground">All cards together</span>
          <span className={cn('font-display text-2xl tabular-nums', LEVEL[level].text)}>{Math.round(u.overall * 100)}%<span className="text-xs text-muted-foreground font-sans ml-1.5">{LEVEL[level].label}</span></span>
        </div>
      )}
      {u.first && (
        <p className="text-sm rounded-xl bg-muted/60 px-3 py-2.5">
          <b>Pay {planFirst?.name ?? u.first.name} first for your score.</b>{' '}
          {u.first.step != null && u.first.step > 0.3
            ? `${usd(u.first.toStep)} gets it under ${Math.round(u.first.step * 100)}%, ${usd(u.first.under30)} under 30%.`
            : u.first.step === 0.3 ? `${usd(u.first.toStep)} gets it under 30%.` : `${usd(u.first.toStep)} gets it under 10%.`}
          {u.overallTo30 > 0 ? ` ${usd(u.overallTo30)} across your cards brings the total under 30%.` : ''}
        </p>
      )}
      <ul className="space-y-2.5">
        {u.cards.map((c) => {
          const lv = LEVEL[utilLevel(c.util)];
          return (
            <li key={c.id}>
              <div className="flex items-baseline justify-between gap-3 text-sm">
                <span className="min-w-0 truncate">{c.name}</span>
                <span className="tabular-nums shrink-0"><b className={lv.text}>{Math.round(c.util * 100)}%</b><span className="text-muted-foreground text-xs"> · {usd(c.balance)} of {usd(c.limit)}</span></span>
              </div>
              <div className="relative h-2 rounded-full bg-muted overflow-hidden mt-1">
                <div className={cn('h-full rounded-full', lv.bar)} style={{ width: `${Math.min(100, Math.max(2, c.util * 100))}%` }} />
                <span className="absolute top-0 bottom-0 w-px bg-foreground/40" style={{ left: '30%' }} aria-hidden="true" />
              </div>
            </li>
          );
        })}
      </ul>
      {u.missing.length > 0 && (
        <div className="space-y-2">
          <p className="text-xs text-muted-foreground">Add the credit limit to include {u.missing.length === 1 ? 'this card' : 'these cards'}:</p>
          {u.missing.map((d) => <LimitInput key={d.id} debt={d} />)}
        </div>
      )}
      <p className="text-xs text-muted-foreground">Under 30% on each card and overall is good, under 10% is best. Scores read the balance on your statement, so pay before the statement closes, not just by the due date. Your payoff plan still decides where extra money goes for interest.</p>
      </div>
    </Collapsible>
  );
}

/** The three together, for the Debt page. */
export function DebtTools({ className }) {
  return (
    <div className={cn('grid gap-4 md:gap-5 md:grid-cols-2 items-start min-w-0', className)}>
      <WindfallCard />
      <UtilizationCard />
      <LowerRateCard className="md:col-span-2" />
    </div>
  );
}
