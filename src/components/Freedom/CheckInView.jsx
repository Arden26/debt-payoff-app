import { useState } from 'react';
import { Check } from 'lucide-react';
import { useFinance } from '../../context/FinanceContext.jsx';
import { PageHeader, CardHead } from '../ui/layout.jsx';
import { cn } from '../../lib/utils.js';
import { completeCheckIn } from '../../utils/freedom.js';
import { haptic } from '../../lib/native.js';
import { useFreedom, useTodaySpend, usd, dayName } from './useFreedom.js';

/**
 * 6. The weekly 5-minute check-in: categories to check, payments to confirm, how the week went,
 * then done. Today reminds you when it's been a week.
 */

function Step({ n, title, done, children }) {
  return (
    <section className="card p-4 md:p-5 min-w-0 space-y-3">
      <div className="flex items-start gap-3">
        <span className={cn('w-7 h-7 rounded-full grid place-items-center text-xs font-semibold shrink-0', done ? 'bg-income text-white' : 'bg-muted text-foreground')} aria-hidden="true">
          {done ? <Check size={15} strokeWidth={3} /> : n}
        </span>
        <CardHead title={title} className="flex-1" />
      </div>
      {children}
    </section>
  );
}

export function CheckInView({ onNavigate }) {
  const { state, dispatch } = useFinance();
  const { checkIn, safe, starter } = useFreedom();
  const now = useTodaySpend();
  const [answered, setAnswered] = useState({});
  const [finished, setFinished] = useState(false);
  const go = (id) => onNavigate?.(id);

  const paid = (b) => {
    if (b.recurringId) dispatch({ type: 'MARK_RECURRING_PAID', id: b.recurringId });
    else if (b.debtId) dispatch({ type: 'MAKE_DEBT_PAYMENT', debtId: b.debtId, debtName: b.name, amount: b.amount, date: b.date, notes: 'Confirmed in check-in' });
    setAnswered((a) => ({ ...a, [b.id]: 'paid' }));
    haptic?.();
  };
  const notYet = (b) => setAnswered((a) => ({ ...a, [b.id]: 'later' }));
  const finish = () => {
    dispatch({ type: 'UPDATE_SETTINGS', payload: completeCheckIn(state) });
    setFinished(true);
    haptic?.();
  };

  const pending = checkIn.toConfirm.filter((b) => !answered[b.id]);
  const spendOk = checkIn.weekAllowance == null || checkIn.weekSpent <= checkIn.weekAllowance + 0.5;

  return (
    <div className="space-y-5 max-w-2xl">
      <PageHeader
        title="Weekly check-in"
        subtitle={checkIn.last ? `Last one ${dayName(checkIn.last)}${checkIn.streak > 1 ? ` · ${checkIn.streak} weeks in a row` : ''}. About 5 minutes.` : 'Five minutes once a week keeps everything right.'}
      />

      <Step n={1} title="Check your categories" done={checkIn.fixes.length === 0}>
        {checkIn.fixes.length === 0 ? (
          <p className="text-sm text-muted-foreground">Everything from the last 30 days looks filed right.</p>
        ) : (
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="text-sm text-muted-foreground">{checkIn.fixes.length} recent merchant{checkIn.fixes.length === 1 ? ' looks' : 's look'} like the wrong category.</p>
            <button type="button" className="btn-secondary text-xs" onClick={() => go('transactions')}>Review in Activity</button>
          </div>
        )}
      </Step>

      <Step n={2} title="Confirm payments" done={pending.length === 0}>
        {checkIn.toConfirm.length === 0 ? (
          <p className="text-sm text-muted-foreground">Nothing was due since your last check-in, and nothing’s due in the next 3 days.</p>
        ) : (
          <ul className="divide-y divide-border">
            {checkIn.toConfirm.map((b) => (
              <li key={b.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
                <span className="min-w-0">
                  <b className="text-sm">{b.name}</b>
                  <small className="block text-xs text-muted-foreground">{usd(b.amount)} · {b.late ? 'was due ' : 'due '}{dayName(b.date)}</small>
                </span>
                {answered[b.id] === 'paid' ? <span className="text-xs font-semibold text-income">Logged as paid</span>
                  : answered[b.id] === 'later' ? <span className="text-xs text-muted-foreground">Left for later</span> : (
                    <span className="flex gap-2">
                      <button type="button" className="btn-primary text-xs" onClick={() => paid(b)}>Paid</button>
                      <button type="button" className="btn-secondary text-xs" onClick={() => notYet(b)}>Not yet</button>
                    </span>
                  )}
              </li>
            ))}
          </ul>
        )}
      </Step>

      <Step n={3} title="Your week" done>
        <div className="grid grid-cols-2 gap-2">
          <div className="rounded-xl bg-muted/60 px-3 py-2.5">
            <p className="text-xs text-muted-foreground">Debt</p>
            <p className="font-display text-xl tabular-nums">{usd(checkIn.totalDebt)}</p>
            <p className={cn('text-xs', checkIn.debtChange != null && checkIn.debtChange < 0 ? 'text-income' : 'text-muted-foreground')}>
              {checkIn.debtChange == null ? `${usd(checkIn.paidDebt)} paid this week` : checkIn.debtChange < 0 ? `${usd(-checkIn.debtChange)} less than last time` : checkIn.debtChange > 0 ? `${usd(checkIn.debtChange)} more than last time` : 'Same as last time'}
            </p>
          </div>
          <div className="rounded-xl bg-muted/60 px-3 py-2.5">
            <p className="text-xs text-muted-foreground">Day-to-day + shopping, 7 days</p>
            <p className={cn('font-display text-xl tabular-nums', !spendOk && 'text-expense')}>{usd(checkIn.weekSpent)}</p>
            <p className="text-xs text-muted-foreground">{checkIn.weekAllowance != null ? `Plan: ${usd(checkIn.weekAllowance)} a week` : 'Log income to compare with a plan'}</p>
          </div>
        </div>
        {safe.status !== 'none' && (
          <p className="text-sm text-muted-foreground">{now.safe.label || safe.label}: <b className="text-foreground tabular-nums">{usd(now.limit ?? safe.perDay)}</b>{now.spent > 0 ? `, ${usd(now.spent)} spent, ${now.left < 0 ? `${usd(-now.left)} over` : `${usd(now.left)} left`}` : safe.payday ? ` a day until ${dayName(safe.payday.date)}` : ''}.</p>
        )}
        {starter.goal && !starter.full && <p className="text-sm text-muted-foreground">Starter fund: {usd(starter.saved)} of {usd(starter.target)}.</p>}
      </Step>

      {finished ? (
        <div className="card p-4 md:p-5 text-center space-y-2" role="status">
          <p className="font-display text-2xl">Done for the week</p>
          <p className="text-sm text-muted-foreground">See you in 7 days. Today will remind you.</p>
          <button type="button" className="btn-primary" onClick={() => go('dashboard')}>Back to Today</button>
        </div>
      ) : (
        <button type="button" className="btn-primary w-full justify-center !py-3" onClick={finish}>Finish check-in</button>
      )}
    </div>
  );
}
