import { useEffect, useMemo, useState } from 'react';
import { Check, Landmark, PartyPopper } from 'lucide-react';
import { useFinance } from '../../context/FinanceContext.jsx';
import { PageHeader, CardHead, MonthStepper } from '../ui/layout.jsx';
import { cn } from '../../lib/utils.js';
import { haptic } from '../../lib/native.js';
import { notify } from '../../lib/notify.js';
import { todayISO } from '../../utils/formatters.js';
import { budgetOf } from '../../aura/model.js';
import {
  balanceCheck, confirmBalance, notSameAccount, monthRecap, recapMonths, defaultRecapMonth, recapDue, monthLabel,
} from '../../utils/monthEnd.js';
import { usd } from '../Freedom/useFreedom.js';

/**
 * Once a month: are the app's balances the same as the bank's, and how did the month go?
 * The math is in utils/monthEnd.js; this page only shows it and saves your answers.
 */

const shortMonth = (ym) => {
  const [y, m] = ym.split('-').map(Number);
  return new Date(y, m - 1, 1).toLocaleDateString('en-US', { month: 'short', year: 'numeric' });
};
const acctName = (b) => `${b.institution || b.name}${b.mask ? ` ••${b.mask}` : ''}`;

/** A typed amount, inline, under the row it belongs to. */
function AmountField({ label, initial, onSave, onCancel }) {
  const [value, setValue] = useState(String(initial ?? ''));
  const amount = parseFloat(value.replace(/[$,\s]/g, ''));
  const ok = Number.isFinite(amount) && amount >= 0;
  return (
    <form
      className="grid grid-cols-[minmax(0,1fr)_auto_auto] gap-2 items-center w-full"
      onSubmit={(e) => { e.preventDefault(); if (ok) onSave(Math.round(amount * 100) / 100); }}
    >
      <input className="input" inputMode="decimal" enterKeyHint="done" aria-label={label} value={value} onChange={(e) => setValue(e.target.value)} />
      <button type="submit" className="btn-primary text-xs" disabled={!ok}>Save</button>
      <button type="button" className="btn-secondary text-xs" onClick={onCancel}>Cancel</button>
    </form>
  );
}

/** "Started at $1,000 · paid $100 · new charges $160 · interest $20" */
function ExplainLine({ e }) {
  if (!e || e.start == null) return null;
  const parts = [`Started the month at ${usd(e.start)}`];
  if (e.payments) parts.push(`paid ${usd(e.payments)}`);
  if (e.charges) parts.push(`new charges ${usd(e.charges)}`);
  if (e.refunds) parts.push(`refunds ${usd(e.refunds)}`);
  if (e.interest >= 1) parts.push(`${e.interestKnown ? '' : 'about '}${usd(e.interest)} interest`);
  return (
    <small className="block text-xs text-muted-foreground">
      {parts.join(' · ')}.
      {e.unexplained ? ` ${usd(Math.abs(e.unexplained))} ${e.unexplained > 0 ? 'more' : 'less'} than that, likely a fee, refund or charge not in Activity.` : ''}
    </small>
  );
}

function BalanceRow({ item, today, go }) {
  const { state, dispatch } = useFinance();
  const [editing, setEditing] = useState(false);
  const { debt, status, bank } = item;
  const save = (payload) => { dispatch({ type: 'UPDATE_DEBT', payload: { ...debt, ...payload } }); haptic?.(); };
  const confirm = () => dispatch({ type: 'UPDATE_SETTINGS', payload: confirmBalance(state, debt.id, { today }) });

  let text;
  let actions = null;
  if (status === 'stale') {
    text = <>{bank.institution || 'Your bank'} last updated {bank.days == null ? 'a while ago' : `${bank.days} day${bank.days === 1 ? '' : 's'} ago`}, so this may be behind. Reconnect it to keep it right.</>;
    actions = <button type="button" className="btn-secondary text-xs" onClick={() => go('settings')}>Bank settings</button>;
  } else if (status === 'drift') {
    text = <>The app says <b className="text-foreground tabular-nums">{usd(debt.balance, true)}</b>, {acctName(bank)} says <b className="text-foreground tabular-nums">{usd(bank.balance, true)}</b>.</>;
    actions = (
      <>
        <button type="button" className="btn-primary text-xs" onClick={() => { save({ balance: bank.balance, ...(item.linked ? {} : { bankAccountId: bank.id }) }); notify({ id: 'balance', title: `${debt.name} now follows your bank` }); }}>Use {usd(bank.balance, true)}</button>
        {!item.linked && <button type="button" className="btn-secondary text-xs" onClick={() => dispatch({ type: 'UPDATE_SETTINGS', payload: notSameAccount(state, debt.id, bank.id) })}>Not the same</button>}
      </>
    );
  } else if (status === 'match') {
    text = <>Looks like {acctName(bank)}, which agrees at {usd(bank.balance, true)}. Link them so it stays right by itself?</>;
    actions = (
      <>
        <button type="button" className="btn-primary text-xs" onClick={() => { save({ balance: bank.balance, bankAccountId: bank.id }); notify({ id: 'balance', title: `${debt.name} now follows your bank` }); }}>Link it</button>
        <button type="button" className="btn-secondary text-xs" onClick={() => dispatch({ type: 'UPDATE_SETTINGS', payload: notSameAccount(state, debt.id, bank.id) })}>Not the same</button>
      </>
    );
  } else if (status === 'ask') {
    text = (
      <>
        No bank connected for this one. Is it still <b className="text-foreground tabular-nums">{usd(debt.balance, true)}</b>?
        {item.hint && <> Interest adds about {usd(item.hint.interest)} a month, so it may be nearer {usd(item.hint.likely)}.</>}
      </>
    );
    actions = editing ? null : (
      <>
        <button type="button" className="btn-primary text-xs" onClick={() => { confirm(); haptic?.(); }}>Yes, still right</button>
        <button type="button" className="btn-secondary text-xs" onClick={() => setEditing(true)}>Update it</button>
      </>
    );
  } else if (status === 'synced') {
    text = <>Matches {acctName(bank)}.</>;
  } else if (status === 'confirmed') {
    text = <>You said it’s right this month.</>;
  } else {
    text = <>Follows its own payments.</>;
  }

  const needs = !['synced', 'confirmed', 'tracked'].includes(status);
  return (
    <li className="py-2.5 space-y-2 min-w-0" data-status={status}>
      <div className="flex items-start gap-2 min-w-0">
        <span className={cn('mt-0.5 w-5 h-5 rounded-full grid place-items-center shrink-0', needs ? 'bg-attention/20 text-attention' : 'bg-income/15 text-income')} aria-hidden="true">
          {needs ? <Landmark size={12} /> : <Check size={12} strokeWidth={3} />}
        </span>
        <div className="min-w-0 flex-1">
          <b className="text-sm block truncate">{debt.name}</b>
          <p className="text-xs text-muted-foreground">{text}</p>
          {(status === 'synced' || status === 'stale') && <ExplainLine e={item.explain} />}
        </div>
      </div>
      {actions && <div className="flex flex-wrap gap-2 pl-7">{actions}</div>}
      {editing && (
        <div className="pl-7">
          <AmountField
            label={`Balance for ${debt.name}`}
            initial={item.hint?.likely ?? debt.balance}
            onCancel={() => setEditing(false)}
            onSave={(balance) => { save({ balance }); confirm(); setEditing(false); }}
          />
        </div>
      )}
    </li>
  );
}

function CashRow({ cash, today }) {
  const { dispatch } = useFinance();
  const [editing, setEditing] = useState(false);
  const set = (payload) => { dispatch({ type: 'UPDATE_SETTINGS', payload }); haptic?.(); };
  const keep = (amount) => set({ onHand: { amount, at: today } });
  const month = today.slice(0, 7);
  if (cash.status === 'ok') return null;
  return (
    <li className="py-2.5 space-y-2 min-w-0" data-status={`cash-${cash.status}`}>
      <div className="flex items-start gap-2 min-w-0">
        <span className="mt-0.5 w-5 h-5 rounded-full grid place-items-center shrink-0 bg-attention/20 text-attention" aria-hidden="true"><Landmark size={12} /></span>
        <div className="min-w-0 flex-1">
          <b className="text-sm block">Money on hand</b>
          <p className="text-xs text-muted-foreground">
            {cash.status === 'drift'
              ? <>The app works from <b className="text-foreground tabular-nums">{usd(cash.app, true)}</b>, your checking says <b className="text-foreground tabular-nums">{usd(cash.bank, true)}</b>.</>
              : <>Do you still have about <b className="text-foreground tabular-nums">{usd(cash.app, true)}</b> in cash and checking?</>}
          </p>
        </div>
      </div>
      {!editing && (
        <div className="flex flex-wrap gap-2 pl-7">
          {cash.status === 'drift' ? (
            <>
              <button type="button" className="btn-primary text-xs" onClick={() => set({ onHand: null })}>Use the bank’s</button>
              <button type="button" className="btn-secondary text-xs" onClick={() => set({ cashCheckKept: month })}>Keep mine</button>
            </>
          ) : (
            <>
              <button type="button" className="btn-primary text-xs" onClick={() => keep(cash.app)}>Yes, about right</button>
              <button type="button" className="btn-secondary text-xs" onClick={() => setEditing(true)}>Update it</button>
            </>
          )}
        </div>
      )}
      {editing && (
        <div className="pl-7">
          <AmountField label="Money on hand now" initial={cash.app} onCancel={() => setEditing(false)} onSave={(amount) => { keep(amount); setEditing(false); }} />
        </div>
      )}
    </li>
  );
}

function BalanceCheck({ go }) {
  const { state, dispatch } = useFinance();
  const today = todayISO();
  const check = useMemo(() => balanceCheck(state, { today }), [state, today]);
  const [showFine, setShowFine] = useState(false);
  if (!check.items.length && !check.cash) {
    return (
      <section className="card p-4 md:p-5 space-y-2" aria-label="Balances vs your bank">
        <CardHead title="Balances vs your bank" />
        <p className="text-sm text-muted-foreground">Add a debt or what you have now, and this checks it against your bank each month.</p>
      </section>
    );
  }
  const needs = check.items.filter((i) => !['synced', 'confirmed', 'tracked'].includes(i.status));
  const fine = check.items.filter((i) => ['synced', 'confirmed', 'tracked'].includes(i.status));
  const cashNeeds = Boolean(check.cash && check.cash.status !== 'ok');
  const allGood = !needs.length && !cashNeeds;
  return (
    <section className="card p-4 md:p-5 space-y-3 min-w-0" aria-label="Balances vs your bank">
      <CardHead title="Balances vs your bank" />
      <p className="text-sm text-muted-foreground">
        {allGood
          ? 'Everything matches. Your payoff date is built on real numbers.'
          : `${needs.length + (cashNeeds ? 1 : 0)} to look at, so your payoff date stays honest.`}
      </p>
      {(needs.length > 0 || cashNeeds) && (
        <ul className="divide-y divide-border">
          {cashNeeds && <CashRow cash={check.cash} today={today} />}
          {needs.map((i) => <BalanceRow key={i.debt.id} item={i} today={today} go={go} />)}
        </ul>
      )}
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
      {fine.length > 0 && (
          <button type="button" className="text-xs font-semibold text-muted-foreground hover:text-foreground" aria-expanded={showFine} onClick={() => setShowFine((v) => !v)}>
            {showFine ? 'Hide' : 'Show'} {fine.length} that match{fine.length === 1 ? 'es' : ''}
          </button>
      )}
      {!allGood && !check.skipped && (
        <button type="button" className="text-xs text-muted-foreground underline" onClick={() => dispatch({ type: 'UPDATE_SETTINGS', payload: { balanceCheckSkipped: check.month } })}>
          Skip until next month
        </button>
      )}
      </div>
      {showFine && fine.length > 0 && <ul className="divide-y divide-border">{fine.map((i) => <BalanceRow key={i.debt.id} item={i} today={today} go={go} />)}</ul>}
    </section>
  );
}

function Tile({ label, value, sub, tone }) {
  return (
    <div className="rounded-xl bg-muted/60 px-3 py-2.5 min-w-0">
      <p className="text-xs text-muted-foreground truncate">{label}</p>
      <p className={cn('font-display text-xl tabular-nums truncate', tone === 'good' && 'text-income', tone === 'bad' && 'text-expense')}>{value}</p>
      {sub && <p className="text-xs text-muted-foreground truncate">{sub}</p>}
    </div>
  );
}

function Recap({ go }) {
  const { state } = useFinance();
  const today = todayISO();
  const months = useMemo(() => recapMonths(state, today), [state, today]);
  const [month, setMonth] = useState(() => {
    const m = defaultRecapMonth(today);
    return months.includes(m) ? m : months[0];
  });
  const budget = useMemo(() => budgetOf(state, month, new Date(`${today}T12:00:00`)), [state, month, today]);
  const r = useMemo(() => monthRecap(state, month, { today, budget }), [state, month, today, budget]);
  const i = months.indexOf(month);
  const name = monthLabel(month, today);
  const p = r.plan;

  return (
    <section className="card p-4 md:p-5 space-y-4 min-w-0" aria-label="Month recap">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <CardHead title={r.isNow ? `${name} so far` : `${name} recap`} />
        <MonthStepper
          label={shortMonth(month)}
          onPrev={() => i < months.length - 1 && setMonth(months[i + 1])}
          onNext={() => i > 0 && setMonth(months[i - 1])}
        />
      </div>

      {!r.hasAnything ? (
        <p className="text-sm text-muted-foreground">Nothing logged in {name}.</p>
      ) : (
        <>
          <div className="grid grid-cols-2 gap-2">
            <Tile label="Went to debt" value={usd(r.toDebt)} sub={r.debtDown != null ? (r.debtDown >= 0 ? `Debt down ${usd(r.debtDown)}` : `Debt up ${usd(-r.debtDown)}`) : 'Payments logged'} tone={r.toDebt > 0 ? 'good' : undefined} />
            <Tile label={r.interestEstimated ? 'Interest (about)' : 'Interest'} value={usd(r.interest)} sub={r.interest > 0 ? 'Cost of the debt' : 'None this month'} tone={r.interest > 0 ? 'bad' : 'good'} />
            <Tile label="Came in" value={usd(r.income)} sub={`${usd(r.spent)} spent${r.saved >= 0.5 ? `, ${usd(r.saved)} saved` : ''}`} />
            <Tile label={r.left >= 0 ? 'Left over' : 'Short'} value={usd(Math.abs(r.left))} sub={r.left >= 0 ? (r.saved >= 0.5 ? 'After spending and saving' : 'In minus spent') : 'More out than in'} tone={r.left >= 0 ? 'good' : 'bad'} />
          </div>

          {r.paidOff.length > 0 && (
            <div className="rounded-xl border border-income/40 bg-income/10 px-3 py-2.5 flex items-start gap-2">
              <PartyPopper size={18} className="text-income shrink-0 mt-0.5" aria-hidden="true" />
              <p className="text-sm"><b>Paid off: {r.paidOff.map((d) => d.name).join(', ')}.</b> That’s {r.paidOff.length === 1 ? 'one' : r.paidOff.length} less to think about.</p>
            </div>
          )}

          <div className="space-y-1.5">
            <h4 className="text-sm font-semibold">Where spending went over</h4>
            {r.over.length ? (
              <ul className="space-y-1">
                {r.over.slice(0, 5).map((c) => (
                  <li key={c.name} className="flex items-center justify-between gap-3 text-sm min-w-0">
                    <span className="truncate">{c.icon ? `${c.icon} ` : ''}{c.name}</span>
                    <span className="tabular-nums shrink-0"><b className="text-expense">+{usd(c.by)}</b> <small className="text-muted-foreground">{usd(c.spent)} of {usd(c.limit)}</small></span>
                  </li>
                ))}
              </ul>
            ) : budget.hasLimits ? (
              <p className="text-sm text-muted-foreground">Every category stayed within its limit.</p>
            ) : (
              <p className="text-sm text-muted-foreground">No limits set. <button type="button" className="underline" onClick={() => go('budget')}>Set some on Budget</button> to see this.</p>
            )}
          </div>

          <div className="space-y-1.5">
            <h4 className="text-sm font-semibold">{r.isNow ? 'Your plan from here' : `Your plan for ${monthLabel(nextOf(month), today)}`}</h4>
            {p.debtFree ? (
              <p className="text-sm text-muted-foreground">No debt left. Everything that went to debt is yours now.</p>
            ) : (
              <ul className="space-y-1 text-sm text-muted-foreground">
                {p.budget > 0 && <li><b className="text-foreground tabular-nums">{usd(p.budget)}</b> a month to debt{p.focus ? <>, extra goes to <b className="text-foreground">{p.focus.name}</b></> : ''}.</li>}
                {p.freed > 0 && p.focus && <li>{r.paidOff.map((d) => d.name).join(' and ')}’s {usd(p.freed)} minimum now goes to {p.focus.name} too.</li>}
                {p.freeAfter && (
                  <li>
                    Debt-free by <b className="text-foreground">{shortMonth(p.freeAfter)}</b>
                    {p.moved > 0 ? <>, <span className="text-income font-semibold">{p.moved} month{p.moved === 1 ? '' : 's'} sooner</span> than at the start of {name}.</>
                      : p.moved < 0 ? <>, {-p.moved} month{p.moved === -1 ? '' : 's'} later than at the start of {name}.</>
                        : p.moved === 0 ? ', right on track with the start of the month.' : '.'}
                  </li>
                )}
                {!p.freeAfter && p.budget > 0 && <li>At this amount the debt doesn’t finish. <button type="button" className="underline" onClick={() => go('plan')}>See your plan</button></li>}
                {!(p.budget > 0) && <li><button type="button" className="underline" onClick={() => go('debt')}>Set what goes to debt</button> to see your payoff date.</li>}
              </ul>
            )}
          </div>
        </>
      )}
    </section>
  );
}

function nextOf(ym) {
  const [y, m] = ym.split('-').map(Number);
  const d = new Date(y, m, 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
}

export function MonthEndView({ onNavigate }) {
  const { state, dispatch } = useFinance();
  const go = (id) => onNavigate?.(id);
  const today = todayISO();

  // Opening the page counts as seeing last month's recap, so Today stops pointing to it.
  const due = recapDue(state, { today });
  useEffect(() => {
    if (due) dispatch({ type: 'UPDATE_SETTINGS', payload: { recapSeen: due } });
  }, [due, dispatch]);

  return (
    <div className="space-y-5 max-w-2xl">
      <PageHeader title="Monthly recap" />
      <BalanceCheck go={go} />
      <Recap go={go} />
    </div>
  );
}
