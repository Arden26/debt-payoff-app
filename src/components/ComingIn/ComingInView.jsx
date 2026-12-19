import { useMemo, useState } from 'react';
import { CalendarDays, Check, Info, Bell, Zap, Sparkles } from 'lucide-react';
import { useFinance } from '../../context/FinanceContext.jsx';
import { Modal } from '../Shared/Modal.jsx';
import { RecurringForm } from '../Shared/RecurringForm.jsx';
import { EmptyState } from '../Shared/EmptyState.jsx';
import { PageHeader, StatTile, CardHead } from '../ui/layout.jsx';
import { RowActions } from '../ux/RowActions.jsx';
import { IncomeSourcePicker } from '../Shared/TransactionForm.jsx';
import { useUndo } from '../../hooks/useUndo.js';
import { useFreedom, usd } from '../Freedom/useFreedom.js';
import { safeToSpend } from '../../utils/freedom.js';
import { FREQ_LABELS, todayISO, addDays } from '../../utils/formatters.js';
import { defaultIncomeSource, incomeMode } from '../../utils/incomeSource.js';
import { incomeAverage } from '../../utils/incomePlan.js';
import {
  PAY_MODES, isPayday, payMode, amountVaries, usualPay, upcomingPaydays,
  openExpected, expectedMatch, whereToPut, safeWith, targetOf,
} from '../../utils/comingIn.js';
import { cn } from '../../lib/utils.js';

/**
 * Money coming in, in one place: your paydays (each one logged for you, a reminder to log it, or
 * just shown for planning) and money you're expecting that isn't a paycheck, with or without a
 * date. Expected money is never counted until it comes in; each one shows what it would change
 * and where it would do the most good. The maths is in utils/comingIn.js.
 */

const MODE_ICON = { log: Zap, ask: Bell, info: Info };
const parseMoney = (v) => {
  const n = parseFloat(String(v ?? '').replace(/[$,\s]/g, ''));
  return Number.isFinite(n) && n > 0 ? Math.round(n * 100) / 100 : 0;
};
const shortDay = (d) => new Date(`${d}T00:00:00`).toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' });
const whenText = (days) => (days < 0 ? `${-days} day${days === -1 ? '' : 's'} ago` : days === 0 ? 'Today' : days === 1 ? 'Tomorrow' : `In ${days} days`);

export function ComingInView() {
  const { state, dispatch } = useFinance();
  const remove = useUndo();
  const freedom = useFreedom();
  const today = todayISO();
  const [payForm, setPayForm] = useState(null); // null | {} | item
  const [expForm, setExpForm] = useState(null); // null | {} | item
  const [logging, setLogging] = useState(null); // payday to log
  const [receiving, setReceiving] = useState(null); // expected item

  const avg = useMemo(() => incomeAverage(state.transactions, new Date(`${today}T12:00:00`), state.settings), [state.transactions, state.settings, today]);
  const items = (state.recurringItems || []).filter(isPayday);
  const upcoming = useMemo(() => upcomingPaydays(state, { today, within: 45, avg }), [state, today, avg]);
  const waiting = upcoming.filter((p) => p.waiting);
  const next = upcoming.find((p) => !p.waiting || p.days === 0);
  const expected = openExpected(state).slice().sort((a, b) => (a.date || '9999').localeCompare(b.date || '9999'));
  const received = (state.expectedIncome || []).filter((e) => e.receivedAt && e.receivedAt >= addDays(today, -30));
  const in30 = upcoming.filter((p) => p.days >= 0 && p.days <= 30).reduce((s, p) => s + (p.amount || 0), 0);
  const expectedTotal = expected.reduce((s, e) => s + (parseFloat(e.amount) || 0), 0);

  const savePay = (data) => {
    dispatch(data.id ? { type: 'UPDATE_RECURRING', payload: data } : { type: 'ADD_RECURRING', payload: data });
    setPayForm(null);
  };
  const saveExpected = (data) => {
    dispatch(data.id ? { type: 'UPDATE_EXPECTED', payload: data } : { type: 'ADD_EXPECTED', payload: data });
    setExpForm(null);
  };

  return (
    <div className="space-y-6">
      <PageHeader
        title="Money coming in"
        subtitle="Your paydays and money you’re expecting, in one place."
        actions={(
          <>
            <button onClick={() => setPayForm({})} className="btn-secondary text-xs">+ Payday</button>
            <button onClick={() => setExpForm({})} className="btn-primary text-xs">+ Expected money</button>
          </>
        )}
      />

      <div className="grid grid-cols-3 gap-3">
        <StatTile label="Payday" value={next ? shortDay(next.date).replace(/^\w+, /, '') : '—'} sub={next ? (next.amount == null ? 'Varies' : `${next.varies ? '≈ ' : ''}${usd(next.amount)}`) : 'Add your pay'} tone="income" onClick={next ? undefined : () => setPayForm({})} />
        <StatTile label="30 days" value={usd(in30)} sub={upcoming.some((p) => p.varies) ? 'About' : 'Paydays'} tone="primary" />
        <StatTile label="Expecting" value={usd(expectedTotal)} sub={expected.length ? `${expected.length} to come` : 'Nothing yet'} tone="muted" onClick={expected.length ? undefined : () => setExpForm({})} />
      </div>

      {/* Paydays that came and need logging (Remind me). */}
      {waiting.length > 0 && (
        <section className="card needs-you p-4 space-y-2" aria-labelledby="ci-waiting">
          <div className="eyebrow !text-attention" id="ci-waiting">Payday</div>
          {waiting.map((p) => (
            <div key={p.id} className="flex items-center justify-between gap-3">
              <div className="min-w-0">
                <div className="text-sm font-semibold text-foreground truncate">{p.name}: {p.days === 0 ? 'payday today' : `payday was ${shortDay(p.date)}`}</div>
                <div className="text-xs text-muted-foreground">Got it? Log what you got and everything updates.</div>
              </div>
              <button className="btn-primary text-xs min-h-[36px] shrink-0" onClick={() => setLogging(p)}>Log it</button>
            </div>
          ))}
        </section>
      )}

      {/* Expected money that may have come in. */}
      {expected.map((e) => {
        const match = expectedMatch(state, e);
        const due = e.date && e.date <= today;
        if (!match && !due) return null;
        return (
          <section key={`check-${e.id}`} className="card needs-you p-4 space-y-2" aria-label={`Did ${e.name} come in?`}>
            <div className="eyebrow !text-attention">Did it come in?</div>
            <p className="text-sm text-foreground">
              {match
                ? <>Looks like <b>{e.name}</b> came in: {usd(match.amount, true)} on {shortDay(match.date)} ({match.name}).</>
                : <><b>{e.name}</b> was expected {shortDay(e.date)}.</>}
            </p>
            <div className="flex flex-wrap gap-2">
              {match ? (
                <>
                  <button className="btn-primary text-xs min-h-[36px]" onClick={() => dispatch({ type: 'RECEIVE_EXPECTED', id: e.id, txnId: match.id })}>That’s it</button>
                  <button className="btn-secondary text-xs min-h-[36px]" onClick={() => dispatch({ type: 'NOT_EXPECTED', id: e.id, txnId: match.id })}>Not it</button>
                </>
              ) : (
                <>
                  <button className="btn-primary text-xs min-h-[36px]" onClick={() => setReceiving(e)}>It came in</button>
                  <button className="btn-secondary text-xs min-h-[36px]" onClick={() => setExpForm({ ...e, date: '' })}>Not yet</button>
                </>
              )}
            </div>
          </section>
        );
      })}

      {/* Paydays */}
      <section className="space-y-3" aria-labelledby="ci-paydays">
        <div className="flex items-center justify-between px-1">
          <span className="eyebrow" id="ci-paydays">Paydays</span>
          {items.length > 0 && <button className="text-xs font-semibold text-primary" onClick={() => setPayForm({})}>+ Add payday</button>}
        </div>
        {items.length === 0 ? (
          <EmptyState
            icon="📅"
            title="No paydays yet"
            description="Add when you get paid. Choose if the app logs it for you, reminds you to log it, or just shows it so you can plan. Pay that changes each time is fine."
            action={<button onClick={() => setPayForm({})} className="btn-primary">+ Add payday</button>}
          />
        ) : (
          <div className="grid gap-3 sm:grid-cols-2">
            {items.map((r) => {
              const mode = payMode(r);
              const Icon = MODE_ICON[mode];
              const dates = upcoming.filter((p) => p.itemId === r.id && !(p.waiting && p.days < 0)).slice(0, 3);
              const amount = usualPay(state, r, { avg });
              return (
                <div key={r.id} className="card group p-4 space-y-3">
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <div className="font-semibold text-foreground truncate">{r.name}</div>
                      <div className="text-xs text-muted-foreground">{FREQ_LABELS[r.frequency] ?? r.frequency} · {amountVaries(r) ? (amount ? `about ${usd(amount)}, varies` : 'amount varies') : usd(r.amount, true)}</div>
                    </div>
                    <RowActions what="payday" onEdit={() => setPayForm(r)} onDelete={() => remove({ type: 'DELETE_RECURRING', id: r.id }, `${r.name} deleted`)} />
                  </div>
                  <ul className="flex flex-wrap gap-1.5" aria-label={`Next paydays for ${r.name}`}>
                    {dates.map((p) => (
                      <li key={p.id} className={cn('rounded-lg px-2 py-1 text-xs tabular-nums', p.days === 0 ? 'bg-income/15 text-income font-semibold' : 'bg-muted/60 text-foreground')}>
                        <CalendarDays className="inline w-3 h-3 mr-1 -mt-0.5" aria-hidden="true" />{shortDay(p.date)}
                      </li>
                    ))}
                  </ul>
                  <div className="flex items-center gap-1.5 text-xs text-muted-foreground">
                    <Icon className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>{PAY_MODES.find((m) => m.id === mode)?.short}{mode === 'info' ? ': log the money when you have it' : mode === 'ask' ? ' on payday' : ' on payday'}</span>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* Expected money */}
      <section className="space-y-3" aria-labelledby="ci-expected">
        <div className="flex items-center justify-between px-1">
          <span className="eyebrow" id="ci-expected">Expected money</span>
          {expected.length > 0 && <button className="text-xs font-semibold text-primary" onClick={() => setExpForm({})}>+ Add expected</button>}
        </div>
        {expected.length === 0 ? (
          <EmptyState
            icon="💸"
            title="Nothing expected"
            description="Money you know is coming that isn’t a paycheck: a tax refund, a deposit back, money a friend owes you. Add it with a date, or without one if you’re not sure when. It isn’t counted until it comes in, but you’ll see what it would change and where it would help most."
            action={<button onClick={() => setExpForm({})} className="btn-primary">+ Add expected money</button>}
          />
        ) : (
          <div className="grid gap-3 lg:grid-cols-2">
            {expected.map((e) => (
              <ExpectedCard key={e.id} e={e} freedom={freedom} today={today}
                onEdit={() => setExpForm(e)}
                onDelete={() => remove({ type: 'DELETE_EXPECTED', id: e.id }, `${e.name} deleted`)}
                onReceive={() => setReceiving(e)} />
            ))}
          </div>
        )}
      </section>

      {received.length > 0 && (
        <section className="space-y-3" aria-labelledby="ci-received">
          <span className="eyebrow px-1" id="ci-received">Came in lately</span>
          <div className="grid gap-3 lg:grid-cols-2">
            {received.map((e) => <ReceivedCard key={e.id} e={e} freedom={freedom} today={today} />)}
          </div>
        </section>
      )}

      {payForm && (
        <Modal title={payForm.id ? 'Edit payday' : 'Add payday'} onClose={() => setPayForm(null)}>
          <RecurringForm
            initialValues={payForm.id ? payForm : { type: 'income', category: 'Salary', frequency: 'biweekly', payMode: 'ask', name: '', amount: '', nextDate: today, color: '#6FA88A' }}
            onSave={savePay}
            onCancel={() => setPayForm(null)}
          />
        </Modal>
      )}
      {expForm && (
        <Modal title={expForm.id ? 'Edit expected money' : 'Expected money'} onClose={() => setExpForm(null)}>
          <ExpectedForm initial={expForm} onSave={saveExpected} onCancel={() => setExpForm(null)} />
        </Modal>
      )}
      {logging && <LogPaySheet payday={logging} onClose={() => setLogging(null)} />}
      {receiving && <ReceiveSheet e={receiving} onClose={() => setReceiving(null)} />}
    </div>
  );
}

// ── Expected money: a card, its plan, the form ─────────────────────────────────

function PlanSteps({ steps, debt }) {
  return (
    <>
      <ol className="space-y-1.5">
        {steps.map((s, i) => (
          <li key={s.key} className="flex items-start justify-between gap-3 rounded-xl bg-muted/50 px-3 py-2">
            <span className="min-w-0">
              <span className="text-sm font-semibold text-foreground block truncate">{i + 1}. {s.name}</span>
              <span className="text-xs text-muted-foreground block">{s.why}</span>
            </span>
            <span className="tabular-nums text-sm font-semibold shrink-0">{usd(s.amount)}</span>
          </li>
        ))}
      </ol>
      {debt && (debt.monthsSooner > 0 || debt.interestSaved > 0 || debt.debtFree) && (
        <p className="text-xs text-muted-foreground">
          {debt.debtFree ? 'That pays off all your debt.' : `${usd(debt.amount)} on debt${debt.monthsSooner > 0 ? ` makes you debt-free about ${debt.monthsSooner} month${debt.monthsSooner === 1 ? '' : 's'} sooner` : ''}${debt.interestSaved > 0 ? `${debt.monthsSooner > 0 ? ' and' : ''} saves about ${usd(debt.interestSaved)} in interest` : ''}.`}
        </p>
      )}
    </>
  );
}

function ExpectedCard({ e, freedom, today, onEdit, onDelete, onReceive }) {
  const { state } = useFinance();
  const amount = parseFloat(e.amount) || 0;
  const plan = useMemo(() => whereToPut(state, amount, { freedom, target: e.target, today }), [state, amount, freedom, e.target, today]);
  const safe = useMemo(() => safeWith(freedom, amount, safeToSpend, state, today), [freedom, amount, state, today]);
  const days = e.date ? Math.round((new Date(`${e.date}T00:00:00`) - new Date(`${today}T00:00:00`)) / 86400000) : null;
  const beforePayday = e.date && freedom.payday && e.date < freedom.payday.date;
  return (
    <div className="card group p-4 sm:p-5 space-y-3">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="font-semibold text-foreground truncate">{e.name}</div>
          <div className="text-xs text-muted-foreground">
            {e.date ? `${shortDay(e.date)} · ${whenText(days)}` : 'No date yet'}
            {targetOf(state, e.target) ? ` · for ${targetOf(state, e.target).name}` : ''}
          </div>
        </div>
        <div className="flex items-center gap-1 shrink-0">
          <span className="tabular-nums font-semibold text-income">{amount > 0 ? usd(amount) : '—'}</span>
          <RowActions what="expected money" onEdit={onEdit} onDelete={onDelete} />
        </div>
      </div>
      {e.notes && <p className="text-xs text-muted-foreground break-words -mt-1">{e.notes}</p>}
      {amount > 0 && plan.steps.length > 0 && (
        <div className="space-y-2">
          <div className="text-xs font-semibold text-foreground flex items-center gap-1.5"><Sparkles className="w-3.5 h-3.5 text-income" aria-hidden="true" />When it comes, put it here</div>
          <PlanSteps {...plan} />
        </div>
      )}
      {safe && safe.after - safe.now >= 1 && (
        <p className="text-xs text-muted-foreground">
          Safe to spend goes from <b className="text-foreground">{usd(safe.now)}</b> to <b className="text-foreground">{usd(safe.after)}</b> a day{beforePayday ? ' if it comes before payday' : ' once it’s in'}. Until then it isn’t counted.
        </p>
      )}
      <button className="btn-secondary text-xs min-h-[36px] w-full" onClick={onReceive}><Check className="inline w-3.5 h-3.5 mr-1 -mt-0.5" aria-hidden="true" />It came in</button>
    </div>
  );
}

/** After it came in: the plan with a button for each step (nothing happens until you tap). */
function ReceivedCard({ e, freedom, today }) {
  const { state, dispatch } = useFinance();
  const plan = useMemo(() => whereToPut(state, e.received, { freedom, target: e.target, today }), [state, e.received, freedom, e.target, today]);
  const done = new Set(e.done || []);
  const act = (s) => {
    if (s.kind === 'savings' && s.id) dispatch({ type: 'CONTRIBUTE_SAVINGS', goalId: s.id, goalName: s.name, amount: s.amount });
    else if (s.kind === 'planned') dispatch({ type: 'SET_ASIDE_PLANNED', id: s.id, amount: s.amount });
    else if (s.kind === 'debt') dispatch({ type: 'ADD_TRANSACTION', payload: { type: 'expense', name: `${s.name} payment`, amount: s.amount, date: today, category: 'Debt Payment', debtId: s.id, notes: `From ${e.name}` } });
    else if (s.kind === 'savings') {
      // No starter fund yet: start one with this money in it (same as Plan → Starter fund).
      dispatch({ type: 'ADD_SAVINGS_GOAL', payload: { name: 'Starter emergency fund', targetAmount: Math.max(1, Math.round(freedom.starter?.target || s.amount)), currentAmount: s.amount, starter: true, color: '#10b981', icon: '🛟' } });
      dispatch({ type: 'ADD_TRANSACTION', payload: { type: 'expense', name: 'Savings: Starter emergency fund', amount: s.amount, date: today, category: 'Savings', notes: `From ${e.name}` } });
    }
    dispatch({ type: 'UPDATE_EXPECTED', payload: { id: e.id, done: [...done, s.key] } });
  };
  const open = plan.steps.filter((s) => s.kind !== 'keep' && s.kind !== 'cushion' && !done.has(s.key));
  const kept = plan.steps.filter((s) => s.kind === 'keep' || s.kind === 'cushion').reduce((t, s) => t + s.amount, 0);
  return (
    <div className="card p-4 sm:p-5 space-y-3">
      <CardHead eyebrow={`Came in ${shortDay(e.receivedAt)}`} title={`${e.name}: ${usd(e.received, true)}`} />
      {open.length > 0 ? (
        <>
          <p className="text-xs text-muted-foreground">Where it does the most good. Tap to do each one; it’s logged for you.{kept >= 1 ? ` Keep ${usd(kept)} of it for bills and day-to-day until payday.` : ''}</p>
          <ul className="space-y-1.5">
            {open.map((s) => (
              <li key={s.key} className="flex items-center justify-between gap-3 rounded-xl bg-muted/50 px-3 py-2">
                <span className="min-w-0">
                  <span className="text-sm font-semibold text-foreground block truncate">{s.kind === 'debt' ? `Pay ${s.name}` : s.kind === 'planned' ? `Set aside for ${s.name}` : `Add to ${s.name}`}</span>
                  <span className="text-xs text-muted-foreground block">{s.why}</span>
                </span>
                <button className="btn-primary text-xs min-h-[36px] shrink-0 tabular-nums" onClick={() => act(s)}>{usd(s.amount)}</button>
              </li>
            ))}
          </ul>
        </>
      ) : (
        <p className="text-xs text-muted-foreground">{done.size ? 'Done. It’s working for you.' : 'It’s in what you have now, and Safe to spend counts it.'}</p>
      )}
    </div>
  );
}

const TARGET_NONE = '';

export function ExpectedForm({ initial, onSave, onCancel }) {
  const { state } = useFinance();
  const [name, setName] = useState(initial?.name || '');
  const [amount, setAmount] = useState(initial?.amount ? String(initial.amount) : '');
  const [dated, setDated] = useState(initial?.id ? Boolean(initial.date) : true);
  const [date, setDate] = useState(initial?.date || addDays(todayISO(), 7));
  const [target, setTarget] = useState(initial?.target || TARGET_NONE);
  const [notes, setNotes] = useState(initial?.notes || '');
  const [err, setErr] = useState({});
  const debts = (state.debts || []).filter((d) => parseFloat(d.balance) > 0);
  const planned = (state.plannedExpenses || []).filter((p) => !p.doneAt);
  const goals = (state.savingsGoals || []).filter((g) => (g.currentAmount || 0) < (g.targetAmount || 0));

  const submit = (ev) => {
    ev.preventDefault();
    const e = {};
    if (!name.trim()) e.name = 'Give it a name';
    if (!parseMoney(amount)) e.amount = 'About how much? A rough number is fine';
    if (dated && !date) e.date = 'Pick a date, or choose Not sure';
    if (Object.keys(e).length) { setErr(e); return; }
    onSave({ ...(initial?.id ? { id: initial.id } : {}), name: name.trim(), amount: parseMoney(amount), date: dated ? date : '', target, notes: notes.trim() });
  };

  return (
    <form onSubmit={submit} className="space-y-4">
      <div>
        <label className="label" htmlFor="exp-name">What is it?</label>
        <input id="exp-name" className={cn('input', err.name && 'border-red-400')} placeholder="Tax refund, deposit back, money Sam owes me…" value={name} onChange={(e) => setName(e.target.value)} autoFocus={!initial?.id} />
        {err.name && <p className="text-xs text-red-500 mt-0.5">{err.name}</p>}
      </div>
      <div>
        <label className="label" htmlFor="exp-amount">About how much ($)</label>
        <input id="exp-amount" className={cn('input', err.amount && 'border-red-400')} type="number" inputMode="decimal" min="0" step="0.01" value={amount} onChange={(e) => setAmount(e.target.value)} />
        {err.amount && <p className="text-xs text-red-500 mt-0.5">{err.amount}</p>}
      </div>
      <div>
        <span className="label" id="exp-when">When?</span>
        <div className="grid grid-cols-2 gap-1.5" role="radiogroup" aria-labelledby="exp-when">
          {[[true, 'On a date'], [false, 'Not sure yet']].map(([v, l]) => (
            <button key={l} type="button" role="radio" aria-checked={dated === v} onClick={() => setDated(v)}
              className={cn('px-2 py-2 rounded-xl text-xs font-medium border transition-all min-h-[40px]', dated === v ? 'border-transparent bg-primary text-primary-foreground' : 'border-slate-200 text-slate-600 bg-card')}>
              {l}
            </button>
          ))}
        </div>
        {dated && <input aria-label="Expected date" className={cn('input mt-2', err.date && 'border-red-400')} type="date" value={date} onChange={(e) => setDate(e.target.value)} />}
        {!dated && <p className="text-xs text-slate-400 mt-1">It stays on the list until it comes in. If a matching deposit shows up, the app asks if it’s this.</p>}
      </div>
      <div>
        <label className="label" htmlFor="exp-target">Put it toward</label>
        <select id="exp-target" className="input" value={target} onChange={(e) => setTarget(e.target.value)}>
          <option value={TARGET_NONE}>Let the app suggest</option>
          <option value="cushion">Keep it as a cushion</option>
          {debts.length > 0 && <optgroup label="A debt">{debts.map((d) => <option key={d.id} value={`debt:${d.id}`}>{d.name}</option>)}</optgroup>}
          {planned.length > 0 && <optgroup label="A planned expense">{planned.map((p) => <option key={p.id} value={`planned:${p.id}`}>{p.name}</option>)}</optgroup>}
          {goals.length > 0 && <optgroup label="A savings goal">{goals.map((g) => <option key={g.id} value={`savings:${g.id}`}>{g.name}</option>)}</optgroup>}
        </select>
      </div>
      <div>
        <label className="label" htmlFor="exp-notes">Notes (optional)</label>
        <input id="exp-notes" className="input" value={notes} onChange={(e) => setNotes(e.target.value)} />
      </div>
      <div className="flex gap-2 pt-1">
        <button type="submit" className="btn-primary flex-1">{initial?.id ? 'Save changes' : 'Add expected money'}</button>
        <button type="button" onClick={onCancel} className="btn-secondary">Cancel</button>
      </div>
    </form>
  );
}

// ── Sheets: log a payday, receive expected money ───────────────────────────────

/** Log a payday that changes each time: what you got and when. */
export function LogPaySheet({ payday, onClose }) {
  const { state, dispatch } = useFinance();
  const item = (state.recurringItems || []).find((r) => r.id === (payday.itemId || payday.id));
  const [amount, setAmount] = useState(item && !amountVaries(item) ? String(item.amount) : '');
  const [date, setDate] = useState(todayISO());
  const [source, setSource] = useState(item?.incomeSource || defaultIncomeSource(state.settings, state.transactions));
  const [err, setErr] = useState('');
  if (!item) return null;
  const submit = (ev) => {
    ev.preventDefault();
    const n = parseMoney(amount);
    if (!n) { setErr('How much did you get?'); return; }
    dispatch({ type: 'UPDATE_RECURRING', payload: { ...item, incomeSource: source } });
    dispatch({ type: 'MARK_RECURRING_PAID', id: item.id, amount: n, date });
    onClose();
  };
  return (
    <Modal title={`Log ${item.name}`} onClose={onClose}>
      <form onSubmit={submit} className="space-y-4">
        <div className="grid grid-cols-2 gap-3">
          <div>
            <label className="label" htmlFor="pay-amount">You got ($)</label>
            <input id="pay-amount" className={cn('input', err && 'border-red-400')} type="number" inputMode="decimal" min="0" step="0.01" value={amount} onChange={(e) => setAmount(e.target.value)} placeholder={payday.amount ? `About ${payday.amount}` : ''} autoFocus />
            {err && <p className="text-xs text-red-500 mt-0.5">{err}</p>}
          </div>
          <div>
            <label className="label" htmlFor="pay-date">Date</label>
            <input id="pay-date" className="input" type="date" value={date} onChange={(e) => setDate(e.target.value)} />
          </div>
          <IncomeSourcePicker value={source} mode={incomeMode(state.settings)} onChange={setSource} />
        </div>
        <div className="flex gap-2 pt-1">
          <button type="submit" className="btn-primary flex-1">Log pay</button>
          <button type="button" onClick={onClose} className="btn-secondary">Cancel</button>
        </div>
      </form>
    </Modal>
  );
}

/** Expected money came in: how much and when. It's logged as income. */
function ReceiveSheet({ e, onClose }) {
  const { state, dispatch } = useFinance();
  const [amount, setAmount] = useState(e.amount ? String(e.amount) : '');
  const [date, setDate] = useState(todayISO());
  const [source, setSource] = useState(defaultIncomeSource(state.settings, state.transactions));
  const [err, setErr] = useState('');
  const submit = (ev) => {
    ev.preventDefault();
    const n = parseMoney(amount);
    if (!n) { setErr('How much came in?'); return; }
    dispatch({ type: 'RECEIVE_EXPECTED', id: e.id, amount: n, date, incomeSource: source });
    onClose();
  };
  return (
    <Modal title={`${e.name} came in`} onClose={onClose}>
      <form onSubmit={submit} className="space-y-4">
        <div className="grid grid-cols-2 gap-3">
          <div>
            <label className="label" htmlFor="rcv-amount">Amount ($)</label>
            <input id="rcv-amount" className={cn('input', err && 'border-red-400')} type="number" inputMode="decimal" min="0" step="0.01" value={amount} onChange={(ev) => setAmount(ev.target.value)} autoFocus />
            {err && <p className="text-xs text-red-500 mt-0.5">{err}</p>}
          </div>
          <div>
            <label className="label" htmlFor="rcv-date">Date</label>
            <input id="rcv-date" className="input" type="date" value={date} onChange={(ev) => setDate(ev.target.value)} />
          </div>
          <IncomeSourcePicker value={source} mode={incomeMode(state.settings)} onChange={setSource} />
        </div>
        <p className="text-xs text-muted-foreground">It’s logged as income. Then the card shows where to put it, one tap each.</p>
        <div className="flex gap-2 pt-1">
          <button type="submit" className="btn-primary flex-1">Log it</button>
          <button type="button" onClick={onClose} className="btn-secondary">Cancel</button>
        </div>
      </form>
    </Modal>
  );
}

