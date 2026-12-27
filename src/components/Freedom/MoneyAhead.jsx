import { useState } from 'react';
import { useFinance } from '../../context/FinanceContext.jsx';
import { CardHead } from '../ui/layout.jsx';
import { cn } from '../../lib/utils.js';
import { todayISO } from '../../utils/formatters.js';
import { STARTER_MIN, STARTER_MAX, toggleShortPlan } from '../../utils/freedom.js';
import { useFreedom, useTodaySpend, usd, dayName, monthsText } from './useFreedom.js';
import { Collapsible } from '../ux/Collapsible.jsx';

/**
 * Money between now and payday: Safe to spend today, the cash-flow forecast and the starter
 * emergency fund. Built from the shared components so it takes on Aura and Pulse.
 */

const TONE = { ok: 'text-income', tight: 'text-attention', over: 'text-expense', none: 'text-muted-foreground' };

/** "What do you have right now?": the number Safe to spend and the forecast start from. */
export function OnHandEditor({ onHand, compact = false, onDone }) {
  const { state, dispatch } = useFinance();
  const [open, setOpen] = useState(!onHand && !compact);
  const [value, setValue] = useState('');
  const save = (e) => {
    e.preventDefault();
    const amount = parseFloat(String(value).replace(/[$,\s]/g, ''));
    if (!Number.isFinite(amount)) return;
    dispatch({ type: 'UPDATE_SETTINGS', payload: { onHand: { amount: Math.round(amount * 100) / 100, at: todayISO() } } });
    setValue('');
    setOpen(false);
    onDone?.();
  };
  const useBank = () => dispatch({ type: 'UPDATE_SETTINGS', payload: { onHand: null } });
  const hasBank = (state.bankLinks || []).some((l) => (l.accounts || []).some((a) => a.type === 'depository'));

  if (!open) {
    return (
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
        {onHand && (
          <span>
            {onHand.source === 'bank'
              ? `From your bank${onHand.at ? `, synced ${dayName(onHand.at)}` : ''}${onHand.cash > 0 ? `, plus ${usd(onHand.cash)} cash` : ''}.`
              : `From the ${usd(onHand.typed)} you had on ${dayName(onHand.at)}${onHand.moves ? `, plus what you’ve logged since` : ''}.`}
          </span>
        )}
        <button type="button" className="font-semibold text-primary hover:underline min-h-[32px]" onClick={() => setOpen(true)}>
          {onHand ? 'Update what you have' : 'Add what you have now'}
        </button>
        {onHand?.source === 'typed' && hasBank && (
          <button type="button" className="font-semibold text-primary hover:underline min-h-[32px]" onClick={useBank}>Use my bank balance</button>
        )}
      </div>
    );
  }
  return (
    <form onSubmit={save} className="space-y-2">
      <label className="label" htmlFor="fr-onhand">What you have right now (cash + checking{(state.pockets || []).some((p) => p.kind !== 'cash') ? ', not counting pockets' : ''})</label>
      <div className="flex gap-2">
        <input id="fr-onhand" className="input flex-1 min-w-0" inputMode="decimal" placeholder="e.g. 640" value={value} onChange={(e) => setValue(e.target.value)} autoComplete="off" />
        <button type="submit" className="btn-primary shrink-0" disabled={!value.trim()}>Save</button>
        {onHand && <button type="button" className="btn-secondary shrink-0" onClick={() => setOpen(false)}>Cancel</button>}
      </div>
      <p className="text-xs text-muted-foreground">From here on, what you log moves it up and down, so you only need to set it again if it drifts.</p>
    </form>
  );
}

/** The essentials floor: shown in "How this is worked out", with a way to set your own. */
function EssentialsFloor({ floor }) {
  const { dispatch } = useFinance();
  const [open, setOpen] = useState(false);
  const [value, setValue] = useState('');
  const save = (e) => {
    e.preventDefault();
    const amount = parseFloat(String(value).replace(/[$,\s]/g, ''));
    if (!(amount > 0)) return;
    dispatch({ type: 'UPDATE_SETTINGS', payload: { essentialsPerDay: Math.round(amount * 100) / 100 } });
    setValue('');
    setOpen(false);
  };
  const auto = () => dispatch({ type: 'UPDATE_SETTINGS', payload: { essentialsPerDay: null } });
  return (
    <div className="rounded-xl bg-muted/60 px-3 py-2.5 space-y-1.5">
      <p className="flex justify-between gap-3 text-sm">
        <span>Kept for essentials</span>
        <span className="tabular-nums font-semibold">{usd(floor.perDay)} a day</span>
      </p>
      <p className="text-xs text-muted-foreground">{floor.why} Safe to spend never goes below this.</p>
      {open ? (
        <form onSubmit={save} className="flex gap-2 pt-1">
          <input className="input flex-1 min-w-0" inputMode="decimal" placeholder={String(floor.perDay)} value={value} onChange={(e) => setValue(e.target.value)} aria-label="Essentials per day" autoComplete="off" />
          <button type="submit" className="btn-primary shrink-0" disabled={!(parseFloat(value) > 0)}>Save</button>
          <button type="button" className="btn-secondary shrink-0" onClick={() => setOpen(false)}>Cancel</button>
        </form>
      ) : (
        <div className="flex flex-wrap gap-x-3">
          <button type="button" className="text-xs font-semibold text-primary hover:underline min-h-[32px]" onClick={() => setOpen(true)}>Set my own amount</button>
          {floor.source === 'typed' && <button type="button" className="text-xs font-semibold text-primary hover:underline min-h-[32px]" onClick={auto}>Work it out from my spending</button>}
        </div>
      )}
    </div>
  );
}

/** Money short before payday: trades you can say yes to, and which bills to pay first. */
function ShortPlan({ safe }) {
  const { state, dispatch } = useFinance();
  const [more, setMore] = useState(false);
  const { short, chosen, period, floor } = safe;
  const set = (key, on) => dispatch({ type: 'UPDATE_SETTINGS', payload: { shortPlan: toggleShortPlan(state, period, key, on) } });
  const suggested = short ? short.options.filter((o) => o.suggested) : [];
  const rest = short ? short.options.filter((o) => !o.suggested) : [];
  const shown = more ? [...suggested, ...rest] : suggested.length ? suggested : rest.slice(0, 2);

  return (
    <div className="space-y-3">
      {chosen.length > 0 && (
        <div className="space-y-1">
          <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">You chose</p>
          <ul className="divide-y divide-border text-sm">
            {chosen.map((c) => (
              <li key={c.key} className="flex items-center justify-between gap-3 py-1.5">
                <span className="min-w-0">{c.title} <span className="text-income tabular-nums">+{usd(c.amount)}</span></span>
                <button type="button" className="text-xs font-semibold text-primary hover:underline min-h-[32px] shrink-0" onClick={() => set(c.key, false)}>Undo</button>
              </li>
            ))}
          </ul>
        </div>
      )}

      {short && shown.length > 0 && (
        <div className="space-y-1.5">
          <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
            {short.fixable ? `Ways to cover ${usd(short.gap)}` : 'Ways to close the gap'}
          </p>
          <ul className="space-y-2">
            {shown.map((o) => (
              <li key={o.key} className={cn('rounded-xl border px-3 py-2.5', o.suggested ? 'border-primary/40 bg-primary/5' : 'border-border')}>
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <p className="text-sm font-semibold">{o.title} <span className="text-income tabular-nums font-medium">+{usd(o.amount)}</span></p>
                    <p className="text-xs text-muted-foreground mt-0.5">{o.detail}</p>
                  </div>
                  <button type="button" className="btn-primary shrink-0 !px-3 !py-1.5 text-xs" onClick={() => set(o.key, true)}>Do this</button>
                </div>
              </li>
            ))}
          </ul>
          {(rest.length > 0 && suggested.length > 0) && (
            <button type="button" className="text-xs font-semibold text-primary hover:underline min-h-[32px]" onClick={() => setMore((v) => !v)}>
              {more ? 'Fewer options' : `${rest.length} more option${rest.length === 1 ? '' : 's'}`}
            </button>
          )}
          <p className="text-xs text-muted-foreground">Nothing changes until you tap Do this, and only until payday. Your debt plan stays as it is.</p>
        </div>
      )}

      {short && short.order.length > 0 && (
        <div className="space-y-1">
          <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Pay in this order</p>
          <ol className="divide-y divide-border text-sm">
            {short.order.map((b, i) => (
              <li key={b.id} className="py-1.5">
                <div className="flex items-center justify-between gap-3">
                  <span className="min-w-0 truncate"><span className="text-muted-foreground tabular-nums mr-2">{i + 1}.</span>{b.name} <span className="text-muted-foreground">· {b.late ? `was due ${new Date(`${b.dueDate || b.date}T00:00:00`).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })}` : dayName(b.date)}</span></span>
                  <span className={cn('tabular-nums shrink-0', b.covered ? '' : 'text-expense font-semibold')}>{usd(b.amount)}</span>
                </div>
                <p className={cn('text-xs', b.covered ? 'text-muted-foreground' : 'text-expense')}>
                  {b.covered ? b.why : b.late
                    ? `Overdue and not covered yet. Call ${b.name} today and ask for a new date or a smaller payment.`
                    : `Not covered yet. Call ${b.name} before ${dayName(b.date)} and ask for a new date or a smaller payment.`}
                </p>
              </li>
            ))}
          </ol>
          <p className="text-xs text-muted-foreground">After keeping {usd(floor.perDay)} a day for food, gas and health.</p>
        </div>
      )}
    </div>
  );
}

/** 1. One number for today. */
export function SafeToSpendCard({ className }) {
  const { safe, onHand, payday, money } = useFreedom();
  const [why, setWhy] = useState(false);
  const now = useTodaySpend();

  if (safe.status === 'none') {
    return (
      <section className={cn('card p-4 md:p-5 min-w-0 space-y-3', className)}>
        <CardHead eyebrow="Today" title="Safe to spend" />
        <p className="text-sm text-muted-foreground">
          {safe.reason === 'no-income'
            ? 'Log your income (Add → Income) and add what you have now, and this shows how much you can spend today without touching bills or your plan.'
            : 'Add what you have now and this works out how much you can spend each day until payday.'}
        </p>
        <OnHandEditor onHand={onHand} />
      </section>
    );
  }

  // The number, its label and its working are the day's limit, as on Today. Trade-offs for being
  // short come from where you stand now (`safe`).
  const day = now.limit != null ? now.safe : safe;
  const pay = safe.payday;
  const period = pay?.cadence?.days === 7 ? 'week' : 'pay period';
  const untilPay = pay ? ` until payday, ${dayName(pay.date)}` : '';
  const words = safe.short
    ? safe.short.fixable
      ? `Bills before payday leave ${usd(Math.max(0, safe.fromMoney.total))}, which is ${usd(safe.short.gap)} short of ${usd(safe.floor.perDay)} a day for food, gas and health. ${safe.short.options.filter((o) => o.suggested).length === 1 ? 'One change covers it' : `${safe.short.options.filter((o) => o.suggested).length} changes cover it`}:`
      : `Bills before payday are more than you have. Keep ${usd(safe.floor.perDay)} a day for essentials${safe.short.options.length ? ', make the changes below,' : ''} and pay bills in the order shown.`
    : day.essentialsOnly
      ? day.basis === 'plan'
        ? `Your plan’s spending money for this ${period} is used up${day.fromMoney ? ', but what you have covers essentials' : ''}. Keep it to food, gas and health${untilPay}.`
        : `Money is tight${untilPay}, so this keeps to essentials: food, gas and health.`
      : safe.status === 'tight'
        ? 'Money is tight until payday. Essentials first.'
        : `That’s your limit for each day for the next ${day.days} day${day.days === 1 ? '' : 's'}${untilPay}.`;

  return (
    <section className={cn('card p-4 md:p-5 min-w-0 space-y-3', className)} aria-live="polite">
      <CardHead eyebrow={pay ? `Until payday · ${dayName(pay.date)}` : 'This week'} title={day.label} />
      <div>
        <p className={cn('font-display text-4xl md:text-5xl tabular-nums leading-none', TONE[safe.status])}>{usd(day.perDay)}</p>
        {now.spent > 0 && (
          <p className="text-sm font-semibold mt-2">{usd(now.spent)} spent today · {now.left < 0 ? <span className="text-expense">{usd(-now.left)} over</span> : `${usd(now.left)} left`}</p>
        )}
        <p className="text-sm text-muted-foreground mt-2">{words}</p>
      </div>

      {(safe.short || safe.chosen.length > 0) && <ShortPlan safe={safe} />}

      <button type="button" className="text-xs font-semibold text-primary hover:underline min-h-[32px]" aria-expanded={why} onClick={() => setWhy((v) => !v)}>
        {why ? 'Hide how' : 'How this is worked out'}
      </button>
      {why && (
        <div className="space-y-2 text-sm">
          {now.spent > 0 && <p className="text-xs text-muted-foreground">Worked out as of before today’s spending.</p>}
          <ul className="space-y-1">
            {day.lines.map((l) => (
              <li key={l.label} className="flex justify-between gap-3">
                <span className="text-muted-foreground">{l.label}</span>
                <span className="tabular-nums font-medium">{usd(l.amount)}</span>
              </li>
            ))}
            <li className="flex justify-between gap-3 border-t border-border pt-1">
              <span>Left for {day.days} day{day.days === 1 ? '' : 's'}</span>
              <span className="tabular-nums font-semibold">{usd(day.total)}</span>
            </li>
          </ul>
          {day.waiting?.length > 0 && (
            <p className="text-xs text-attention">
              Not held back: {[...new Set(day.waiting.map((b) => b.name.trim()))].join(' and ')} ({usd(day.waiting.reduce((s, b) => s + b.amount, 0))}). Your plan has no money for {day.waiting.length === 1 ? 'it' : 'them'} yet. <a className="font-semibold text-primary hover:underline" href="#/plan">See your plan</a>
            </p>
          )}
          {day.other && (
            <p className="text-xs text-muted-foreground">
              {day.basis === 'money'
                ? `Your plan’s spending money would allow ${usd(Math.max(0, day.other.perDay))} a day. This uses the lower of the two.`
                : `What you have would allow ${usd(Math.max(0, day.other.perDay))} a day after bills and set-asides. This uses the lower of the two.`}
            </p>
          )}
          {money.total - (onHand?.amount || 0) > 0.5 && (
            <p className="text-xs text-muted-foreground">
              You have {usd(money.total)} in all. Pockets and savings stay out of this number. <a className="font-semibold text-primary hover:underline" href="#/savings">See it all</a>
            </p>
          )}
          <EssentialsFloor floor={safe.floor} />
          {payday?.source === 'guess' && <p className="text-xs text-muted-foreground">Payday is a guess until you’ve logged two paychecks, or add your pay in Recurring.</p>}
          {payday?.late && <p className="text-xs text-attention">No income logged for a while, so payday is a guess.</p>}
        </div>
      )}
      <OnHandEditor onHand={onHand} compact />
    </section>
  );
}

/** A small line of the balance day by day, with $0 marked. */
function ForecastLine({ days, paydays }) {
  const w = 320;
  const h = 92;
  const pad = 6;
  const vals = days.map((d) => d.balance);
  const max = Math.max(0, ...vals);
  const min = Math.min(0, ...vals);
  const span = max - min || 1;
  const x = (i) => pad + (i / Math.max(1, days.length - 1)) * (w - pad * 2);
  const y = (v) => pad + ((max - v) / span) * (h - pad * 2);
  const pts = days.map((d, i) => `${x(i).toFixed(1)},${y(d.balance).toFixed(1)}`).join(' ');
  const zero = y(0);
  return (
    <svg viewBox={`0 0 ${w} ${h}`} className="w-full h-24" role="img" aria-label="Your balance until payday">
      <defs>
        <clipPath id="fr-below"><rect x="0" y={zero} width={w} height={Math.max(0, h - zero)} /></clipPath>
        <clipPath id="fr-above"><rect x="0" y="0" width={w} height={Math.max(0, zero)} /></clipPath>
      </defs>
      <line x1={pad} x2={w - pad} y1={zero} y2={zero} stroke="currentColor" strokeOpacity=".25" strokeDasharray="3 4" />
      {days.map((d, i) => (paydays.includes(d.date) ? <line key={`p${d.date}`} x1={x(i)} x2={x(i)} y1={pad} y2={h - pad} stroke="rgb(var(--income))" strokeOpacity=".35" /> : null))}
      <polyline points={pts} fill="none" stroke="rgb(var(--income))" strokeWidth="2.25" strokeLinejoin="round" clipPath="url(#fr-above)" />
      <polyline points={pts} fill="none" stroke="rgb(var(--expense))" strokeWidth="2.25" strokeLinejoin="round" clipPath="url(#fr-below)" />
      {days.map((d, i) => (d.bills.length ? <circle key={d.date} cx={x(i)} cy={y(d.balance)} r="3" fill={d.balance < 0 ? 'rgb(var(--expense))' : 'currentColor'} /> : null))}
    </svg>
  );
}

/** 2. Day by day to payday, and a warning before a bill would go below $0. */
export function ForecastCard({ className }) {
  const { forecast, onHand } = useFreedom();
  if (!forecast.ready) {
    return (
      <section className={cn('card p-4 md:p-5 min-w-0 space-y-3', className)}>
        <CardHead eyebrow="Next few weeks" title="Cash-flow forecast" />
        <p className="text-sm text-muted-foreground">Once you’ve added what you have now (in Safe to spend), this shows your balance day by day with every bill, so you know before one would overdraw you.</p>
      </section>
    );
  }
  const { warning, low, days, paydays, payday } = forecast;
  const upcoming = days.flatMap((d) => d.bills.map((b) => ({ ...b, after: d.balance }))).slice(0, 6);
  return (
    <Collapsible className={className} eyebrow={`To ${dayName(forecast.end)}`} title="Cash-flow forecast" tone={warning ? 'bad' : undefined}
      value={warning
        ? `Heads up: ${warning.bill ? warning.bill.name : 'spending'} would take you ${usd(warning.short)} below $0 on ${dayName(warning.date)}`
        : `Stays above $0, lowest ${usd(low.balance)}`}>
      <div className="space-y-3">
      {warning ? (
        <div className="rounded-xl border border-expense/30 bg-expense/10 px-3 py-2.5 text-sm" role="alert">
          <b className="text-expense">Heads up: </b>
          {warning.bill
            ? <>{warning.bill.name} ({usd(warning.bill.amount)}) on {dayName(warning.date)} would take you {usd(warning.short)} below $0.</>
            : <>Your usual spending would take you {usd(warning.short)} below $0 by {dayName(warning.date)}.</>}
          {' '}Keep {usd(Math.ceil(warning.short))} back, move the bill after payday{payday ? ` (${dayName(payday.date)})` : ''}, or spend a little less each day until then.
        </div>
      ) : (
        <p className="text-sm text-muted-foreground">
          You stay above $0 the whole way. Lowest point: <b className="text-foreground tabular-nums">{usd(low.balance)}</b> on {dayName(low.date)}.
        </p>
      )}
      <div className="text-foreground"><ForecastLine days={days} paydays={paydays} /></div>
      {upcoming.length > 0 && (
        <ul className="divide-y divide-border text-sm">
          {upcoming.map((b) => (
            <li key={b.id} className="flex items-center justify-between gap-3 py-1.5">
              <span className="min-w-0 truncate"><span className="text-muted-foreground tabular-nums mr-2">{dayName(b.date)}</span>{b.name}</span>
              <span className="tabular-nums shrink-0">
                {usd(b.amount)}
                <span className={cn('ml-2 text-xs', b.after < 0 ? 'text-expense font-semibold' : 'text-muted-foreground')}>→ {usd(b.after)}</span>
              </span>
            </li>
          ))}
        </ul>
      )}
      <p className="text-xs text-muted-foreground">
        Starts from {usd(forecast.start)}. Takes out bills and minimums on their dates{forecast.daily > 0 ? ` and your usual ${usd(forecast.daily)} a day of day-to-day spending` : ''}, and adds about {usd(payday?.amount || 0)} each payday.
      </p>
      <OnHandEditor onHand={onHand} compact />
      </div>
    </Collapsible>
  );
}

/** 3. A small buffer before extra debt payments. */
export function StarterFundCard({ className }) {
  const { state, dispatch } = useFinance();
  const { starter } = useFreedom();
  const [target, setTarget] = useState('');
  const [add, setAdd] = useState('');
  const goal = starter.goal;

  const create = () => {
    const amount = parseFloat(target) || starter.suggested;
    dispatch({ type: 'ADD_SAVINGS_GOAL', payload: { name: 'Starter emergency fund', targetAmount: Math.max(1, Math.round(amount)), currentAmount: 0, starter: true, color: '#10b981', icon: '🛟' } });
    dispatch({ type: 'UPDATE_SETTINGS', payload: { starterFirst: true } });
  };
  const contribute = (e) => {
    e.preventDefault();
    const amount = parseFloat(add);
    if (!(amount > 0)) return;
    dispatch({ type: 'CONTRIBUTE_SAVINGS', goalId: goal.id, goalName: goal.name, amount });
    setAdd('');
  };
  const toggleFirst = () => dispatch({ type: 'UPDATE_SETTINGS', payload: { starterFirst: !starter.first } });

  if (!goal) {
    return (
      <section className={cn('card p-4 md:p-5 min-w-0 space-y-3', className)}>
        <CardHead eyebrow="Before extra debt payments" title="Starter emergency fund" />
        <p className="text-sm text-muted-foreground">
          A small buffer means a surprise bill goes on this, not back on a card. Suggested: <b className="text-foreground">{usd(starter.suggested)}</b>. {starter.why}
        </p>
        <div className="flex gap-2">
          <input className="input flex-1 min-w-0" inputMode="decimal" placeholder={String(starter.suggested)} value={target} onChange={(e) => setTarget(e.target.value)} aria-label="Starter fund target" />
          <button type="button" className="btn-primary shrink-0" onClick={create}>Start it</button>
        </div>
        <p className="text-xs text-muted-foreground">Between {usd(STARTER_MIN)} and {usd(STARTER_MAX)} is plenty to start. It shows up in Savings goals too.</p>
      </section>
    );
  }

  return (
    <section className={cn('card p-4 md:p-5 min-w-0 space-y-3', className)}>
      <CardHead eyebrow={starter.full ? 'Done' : 'Before extra debt payments'} title="Starter emergency fund" />
      <div>
        <div className="flex items-baseline justify-between gap-3">
          <span className="font-display text-2xl tabular-nums">{usd(starter.saved)}</span>
          <span className="text-sm text-muted-foreground tabular-nums">of {usd(starter.target)}</span>
        </div>
        <div className="h-2.5 rounded-full bg-muted overflow-hidden mt-2" role="progressbar" aria-valuenow={Math.round(starter.pct)} aria-valuemin={0} aria-valuemax={100}>
          <div className="h-full rounded-full bg-income transition-all" style={{ width: `${Math.max(2, starter.pct)}%` }} />
        </div>
      </div>
      {starter.full ? (
        <p className="text-sm text-muted-foreground">Full. Your extra payments go to debt again. Use it only for real surprises, and top it back up after.</p>
      ) : (
        <>
          <p className="text-sm text-muted-foreground">
            {starter.holdingExtra
              ? <>Until it’s full, put your {usd(starter.extra)} a month extra-for-debt here (minimums still get paid). </>
              : starter.first ? 'Fill it before paying extra on debt. ' : 'You’re paying extra on debt while you fill it. '}
            {starter.monthsToFill ? `At ${usd(starter.perMonth)} a month it’s full in about ${monthsText(starter.monthsToFill)}.` : `${usd(starter.gap)} to go.`}
            {starter.delayMonths ? ` That moves your debt-free date by about ${monthsText(starter.delayMonths)}.` : ''}
          </p>
          <form onSubmit={contribute} className="flex gap-2">
            <input className="input flex-1 min-w-0" inputMode="decimal" placeholder={`Add money, up to ${Math.ceil(starter.gap)}`} value={add} onChange={(e) => setAdd(e.target.value)} aria-label="Amount to add to the starter fund" />
            <button type="submit" className="btn-primary shrink-0" disabled={!(parseFloat(add) > 0)}>Add</button>
          </form>
          {starter.extra > 0 && (
            <label className="flex items-center gap-2 text-xs text-muted-foreground min-h-[32px]">
              <input type="checkbox" checked={starter.first} onChange={toggleFirst} className="w-4 h-4 accent-current" />
              Fill this before extra debt payments
            </label>
          )}
        </>
      )}
      {state.settings.extraDebtPayment > 0 && starter.holdingExtra && (
        <p className="text-xs text-muted-foreground">Your payoff date on Debt still counts the extra, so it’ll be right again once this is full.</p>
      )}
    </section>
  );
}

/** The three together, for the Plan page. */
export function MoneyAhead({ className }) {
  return (
    <div className={cn('grid gap-4 md:gap-5 md:grid-cols-2 xl:grid-cols-3 items-start', className)}>
      <div data-jump="Safe to spend" className="contents"><SafeToSpendCard /></div>
      <div data-jump="Forecast" className="contents"><ForecastCard /></div>
      <StarterFundCard />
    </div>
  );
}
