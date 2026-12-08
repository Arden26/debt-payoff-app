import { useState } from 'react';
import { CalendarClock, Check, PiggyBank, Wallet, Sparkles, RotateCcw } from 'lucide-react';
import { useFinance } from '../../context/FinanceContext.jsx';
import { Modal } from '../Shared/Modal.jsx';
import { EmptyState } from '../Shared/EmptyState.jsx';
import { PageHeader, StatTile, CardHead } from '../ui/layout.jsx';
import { RowActions } from '../ux/RowActions.jsx';
import { useUndo } from '../../hooks/useUndo.js';
import { useFreedom, usd, dayName } from '../Freedom/useFreedom.js';
import { URGENCY, urgencyOf } from '../../utils/freedom.js';
import { EXPENSE_CATEGORIES } from '../../utils/categoryConfig.js';
import { todayISO } from '../../utils/formatters.js';
import { cn } from '../../lib/utils.js';

/**
 * Planned expenses: things coming up (a windshield, the dentist, a laptop) with a rough cost,
 * how urgent they are and, if you like, a date. Save toward them a little each paycheck, or keep
 * them on the list and pay when there's spare money. All the maths is in utils/freedom.js
 * (plannedExpenses), so Today, the Plan page, Safe to spend and the assistant read the same numbers.
 */

const URGENCY_TONE = { urgent: 'expense', soon: 'attention', later: 'primary', someday: 'muted' };
const BAR = { expense: 'bg-expense', attention: 'bg-attention', primary: 'bg-primary', muted: 'bg-muted-foreground/50' };
const TEXT = { expense: 'text-expense', attention: 'text-attention', primary: 'text-primary', muted: 'text-muted-foreground' };
const parseMoney = (v) => {
  const n = parseFloat(String(v ?? '').replace(/[$,\s]/g, ''));
  return Number.isFinite(n) && n > 0 ? Math.round(n * 100) / 100 : 0;
};

/** Four bars, more filled the more urgent: a scale you can read at a glance. */
export function UrgencyScale({ urgency, withLabel = true, className }) {
  const u = urgencyOf(urgency);
  const level = URGENCY.length - URGENCY.findIndex((x) => x.id === u.id);
  const tone = URGENCY_TONE[u.id];
  return (
    <span className={cn('inline-flex items-center gap-1.5', className)} title={`${u.label}: ${u.hint}`}>
      <span className="inline-flex items-end gap-[2px]" aria-hidden="true">
        {[1, 2, 3, 4].map((i) => (
          <span key={i} className={cn('w-[4px] rounded-sm', i <= level ? BAR[tone] : 'bg-muted-foreground/20')} style={{ height: 4 + i * 2.5 }} />
        ))}
      </span>
      {withLabel ? <span className={cn('text-xs font-semibold', TEXT[tone])}>{u.label}</span> : <span className="sr-only">{u.label}</span>}
    </span>
  );
}

/** "Fri, Dec 25", with the year when it isn't this year. */
const when = (iso) => {
  const d = new Date(`${iso}T00:00:00`);
  return d.toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric', ...(d.getFullYear() !== new Date().getFullYear() ? { year: 'numeric' } : {}) });
};

const rangeText = (p) => (p.range ? `${usd(p.low)}–${usd(p.high)}` : usd(p.high));

function whenText(p) {
  if (!p.dated) return `No date · aim for ${when(p.readyBy)}`;
  if (p.daysLeft < 0) return `Was planned for ${when(p.readyBy)}`;
  if (p.daysLeft === 0) return 'Planned for today';
  return `Planned for ${when(p.readyBy)}`;
}

// ── Add / edit ──────────────────────────────────────────────────────────────────

const BLANK = { name: '', low: '', high: '', urgency: 'soon', date: '', how: 'save', saved: '', perPaycheck: '', category: 'Other', notes: '' };

export function PlannedForm({ initial, onSave, onCancel }) {
  const editing = Boolean(initial?.id);
  const [v, setV] = useState(() => ({
    ...BLANK,
    ...(initial || {}),
    low: initial?.low ? String(initial.low) : '',
    high: initial?.high && initial.high !== initial.low ? String(initial.high) : '',
    saved: initial?.saved ? String(initial.saved) : '',
    perPaycheck: initial?.perPaycheck ? String(initial.perPaycheck) : '',
    date: initial?.date || '',
  }));
  const [error, setError] = useState(null);
  const set = (k) => (e) => setV((x) => ({ ...x, [k]: e.target.value }));
  const pick = (k, val) => setV((x) => ({ ...x, [k]: val }));

  const submit = (e) => {
    e.preventDefault();
    const name = v.name.trim();
    const low = parseMoney(v.low);
    const high = parseMoney(v.high);
    if (!name) { setError('name'); return; }
    if (!low && !high) { setError('amount'); return; }
    const a = low || high;
    const b = high || low;
    onSave({
      ...(initial || {}),
      name: name.slice(0, 60),
      low: Math.min(a, b),
      high: Math.max(a, b),
      urgency: v.urgency,
      date: /^\d{4}-\d{2}-\d{2}$/.test(v.date) ? v.date : '',
      how: v.how,
      saved: editing ? (initial.saved || 0) : parseMoney(v.saved),
      perPaycheck: v.how === 'save' ? parseMoney(v.perPaycheck) || null : null,
      category: v.category || 'Other',
      notes: String(v.notes || '').slice(0, 200),
    });
  };

  return (
    <form onSubmit={submit} className="space-y-4" noValidate>
      <div>
        <label className="label" htmlFor="pl-name">What is it?</label>
        <input id="pl-name" className={cn('input', error === 'name' && 'border-red-400')} placeholder="New windshield, dentist, laptop…" value={v.name} onChange={set('name')} autoComplete="off" />
        {error === 'name' && <p className="text-xs text-red-500 mt-0.5">Give it a name.</p>}
      </div>

      <div>
        <span className="label" id="pl-cost">About how much?</span>
        <div className="grid grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-center gap-2" aria-labelledby="pl-cost">
          <input className={cn('input', error === 'amount' && 'border-red-400')} inputMode="decimal" placeholder="e.g. 300" aria-label="Lowest cost" value={v.low} onChange={set('low')} autoComplete="off" />
          <span className="text-xs text-muted-foreground">to</span>
          <input className="input" inputMode="decimal" placeholder="up to (optional)" aria-label="Highest cost" value={v.high} onChange={set('high')} autoComplete="off" />
        </div>
        <p className={cn('text-xs mt-0.5', error === 'amount' ? 'text-red-500' : 'text-muted-foreground')}>
          {error === 'amount' ? 'Add a rough cost.' : 'Not sure? Give a range. The plan aims for the top so you’re covered.'}
        </p>
      </div>

      <div>
        <span className="label" id="pl-urgency">How urgent?</span>
        <div role="radiogroup" aria-labelledby="pl-urgency" className="grid grid-cols-2 gap-1.5">
          {URGENCY.map((u) => (
            <button
              key={u.id}
              type="button"
              role="radio"
              aria-checked={v.urgency === u.id}
              onClick={() => pick('urgency', u.id)}
              className={cn('text-left rounded-xl border px-3 py-2 transition-all min-h-[52px]',
                v.urgency === u.id ? 'border-foreground/60 bg-muted ring-1 ring-foreground/20' : 'border-border bg-card hover:border-foreground/20')}
            >
              <UrgencyScale urgency={u.id} />
              <span className="block text-[11px] leading-snug text-muted-foreground mt-0.5">{u.hint}</span>
            </button>
          ))}
        </div>
      </div>

      <div>
        <label className="label" htmlFor="pl-date">When do you need it? (optional)</label>
        <input id="pl-date" className="input" type="date" min={todayISO()} value={v.date} onChange={set('date')} />
        {!v.date && <p className="text-xs text-muted-foreground mt-0.5">No date: the plan aims for {urgencyOf(v.urgency).months === 12 ? 'a year' : `${urgencyOf(v.urgency).months} month${urgencyOf(v.urgency).months === 1 ? '' : 's'}`} from now, from how urgent it is.</p>}
      </div>

      <div>
        <span className="label" id="pl-how">How will you pay for it?</span>
        <div role="radiogroup" aria-labelledby="pl-how" className="grid grid-cols-2 gap-1.5">
          {[
            ['save', 'Save toward it', 'A bit each paycheck'],
            ['cash', 'Pay when I have it', 'From spare money, all at once'],
          ].map(([id, label, sub]) => (
            <button
              key={id}
              type="button"
              role="radio"
              aria-checked={v.how === id}
              onClick={() => pick('how', id)}
              className={cn('text-left rounded-xl border px-3 py-2 transition-all min-h-[52px]',
                v.how === id ? 'border-foreground/60 bg-muted ring-1 ring-foreground/20' : 'border-border bg-card hover:border-foreground/20')}
            >
              <span className="block text-sm font-semibold text-foreground">{label}</span>
              <span className="block text-[11px] text-muted-foreground">{sub}</span>
            </button>
          ))}
        </div>
      </div>

      {v.how === 'save' && (
        <div className="grid grid-cols-2 gap-3">
          {!editing && (
            <div>
              <label className="label" htmlFor="pl-saved">Already put aside</label>
              <input id="pl-saved" className="input" inputMode="decimal" placeholder="0" value={v.saved} onChange={set('saved')} autoComplete="off" />
            </div>
          )}
          <div className={editing ? 'col-span-2' : ''}>
            <label className="label" htmlFor="pl-per">Each paycheck (optional)</label>
            <input id="pl-per" className="input" inputMode="decimal" placeholder="Auto" value={v.perPaycheck} onChange={set('perPaycheck')} autoComplete="off" />
          </div>
        </div>
      )}

      <div>
        <label className="label" htmlFor="pl-cat">Category when you pay</label>
        <select id="pl-cat" className="input" value={v.category} onChange={set('category')}>
          {EXPENSE_CATEGORIES.map((c) => <option key={c.name} value={c.name}>{c.icon} {c.name}</option>)}
        </select>
      </div>

      <div>
        <label className="label" htmlFor="pl-notes">Notes (optional)</label>
        <input id="pl-notes" className="input" placeholder="Quote from the shop, link…" value={v.notes} onChange={set('notes')} autoComplete="off" />
      </div>

      <div className="flex gap-2 pt-1">
        <button type="submit" className="btn-primary flex-1">{editing ? 'Save changes' : 'Add to the list'}</button>
        <button type="button" onClick={onCancel} className="btn-secondary">Cancel</button>
      </div>
    </form>
  );
}

// ── Pay for it ──────────────────────────────────────────────────────────────────

function PayForm({ p, onDone, onCancel }) {
  const [amount, setAmount] = useState(String(Math.round(p.mid * 100) / 100));
  const [category, setCategory] = useState(p.category);
  const [log, setLog] = useState(true);
  const cost = parseMoney(amount);
  const fromSaved = Math.min(p.saved, cost);
  const fromNow = Math.max(0, cost - p.saved);
  const submit = (e) => {
    e.preventDefault();
    if (!cost) return;
    onDone({ amount: cost, category, log });
  };
  return (
    <form onSubmit={submit} className="space-y-4">
      <div>
        <label className="label" htmlFor="pl-paid">What did it cost?</label>
        <input id="pl-paid" className="input" inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} autoComplete="off" />
        <p className="text-xs text-muted-foreground mt-0.5">You planned {rangeText(p)}.</p>
      </div>
      <div>
        <label className="label" htmlFor="pl-paycat">Category</label>
        <select id="pl-paycat" className="input" value={category} onChange={(e) => setCategory(e.target.value)}>
          {EXPENSE_CATEGORIES.map((c) => <option key={c.name} value={c.name}>{c.icon} {c.name}</option>)}
        </select>
      </div>
      {cost > 0 && (
        <div className="rounded-xl bg-muted/60 px-3 py-2.5 text-sm space-y-1">
          {p.saved > 0 && <div className="flex justify-between"><span className="text-muted-foreground">From what you set aside</span><span className="tabular-nums">{usd(fromSaved, true)}</span></div>}
          <div className="flex justify-between font-semibold"><span>From your money now</span><span className="tabular-nums">{usd(fromNow, true)}</span></div>
          {p.saved > cost && <p className="text-xs text-income">{usd(p.saved - cost, true)} of what you set aside is left over.</p>}
        </div>
      )}
      <label className="flex items-start gap-2 text-sm cursor-pointer min-h-[32px]">
        <input type="checkbox" className="mt-1" checked={log} onChange={(e) => setLog(e.target.checked)} />
        <span>Log it in Activity{fromNow > 0 ? ` (${usd(fromNow, true)})` : ''}. Untick if it’s already there from your bank.</span>
      </label>
      <div className="flex gap-2 pt-1">
        <button type="submit" className="btn-primary flex-1" disabled={!cost}>Mark as paid</button>
        <button type="button" onClick={onCancel} className="btn-secondary">Cancel</button>
      </div>
    </form>
  );
}

// ── One item ────────────────────────────────────────────────────────────────────

function PlannedCard({ p, spare, suggested, onEdit, onDelete, onPay, onSetAside }) {
  const [adding, setAdding] = useState(false);
  const [value, setValue] = useState('');
  const tone = p.status === 'late' ? 'text-expense' : p.status === 'due' ? 'text-attention' : 'text-muted-foreground';
  const add = () => {
    const amount = parseMoney(value);
    if (!amount) return;
    onSetAside(amount);
    setAdding(false);
    setValue('');
  };
  return (
    <article className={cn('card p-4 sm:p-5 group flex flex-col gap-3', suggested && 'ring-1 ring-income/50')} aria-label={p.name}>
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <h3 className="font-semibold text-foreground break-words">{p.name}</h3>
            <UrgencyScale urgency={p.urgency} />
          </div>
          <div className="text-sm text-foreground tabular-nums mt-0.5">{rangeText(p)}</div>
          <div className={cn('text-xs mt-0.5 flex items-center gap-1', tone)}>
            <CalendarClock className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />{whenText(p)}
          </div>
        </div>
        <RowActions what={p.name} onEdit={onEdit} onDelete={onDelete} />
      </div>

      {p.saving ? (
        <div>
          <div className="flex justify-between text-xs mb-1">
            <span className="font-semibold text-foreground tabular-nums">{usd(p.saved)} set aside</span>
            <span className="text-muted-foreground tabular-nums">{p.gap > 0 ? `${usd(p.gap)} to go` : 'Ready'}</span>
          </div>
          <div className="h-2.5 rounded-full bg-muted overflow-hidden" role="progressbar" aria-valuenow={Math.round(p.pct)} aria-valuemin={0} aria-valuemax={100} aria-label={`${p.name} saved`}>
            <div className="h-full rounded-full bg-income transition-all duration-700" style={{ width: `${p.pct}%` }} />
          </div>
          {p.gap > 0 && (
            <p className="text-xs text-muted-foreground mt-1.5">
              {usd(p.perPaycheck)} a paycheck{p.ownAmount ? ' (your amount)' : ''}
              {p.readyOn ? (p.onTrack ? ` gets you there by ${when(p.readyOn)}.` : ` gets you there by ${when(p.readyOn)}, after you need it.`) : '.'}
            </p>
          )}
        </div>
      ) : (
        <p className="text-xs text-muted-foreground flex items-center gap-1.5">
          <Wallet className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
          Paying all at once when there’s spare money{p.saved > 0 ? `, ${usd(p.saved)} already set aside` : ''}.
        </p>
      )}

      {p.gap > 0 && spare != null && (p.canDoNow || p.canDoLow || !p.saving) && (
        <p className={cn('text-xs rounded-lg px-2.5 py-1.5', p.canDoNow ? 'bg-income/10 text-income' : 'bg-muted/60 text-muted-foreground')}>
          {p.canDoNow
            ? (suggested ? 'You could do this now and still cover bills and essentials until payday.' : 'Spare money covers this now, but something more urgent comes first.')
            : p.canDoLow ? `Covers the low end (${usd(p.low)}) now, not the top.` : `${usd(Math.max(0, p.gap - spare))} more spare money and you could do it now.`}
        </p>
      )}

      {notesLine(p)}

      <div className="mt-auto flex flex-wrap gap-2">
        {adding ? (
          <div className="flex gap-2 w-full">
            <input className="input flex-1 min-w-0 py-1.5" inputMode="decimal" placeholder={p.perPaycheck ? String(Math.ceil(p.perPaycheck)) : 'Amount'} aria-label={`Amount to set aside for ${p.name}`} value={value} onChange={(e) => setValue(e.target.value)} autoComplete="off"
              onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); add(); } if (e.key === 'Escape') setAdding(false); }} />
            <button type="button" onClick={add} className="btn-primary text-xs px-3">Add</button>
            <button type="button" onClick={() => { setAdding(false); setValue(''); }} className="btn-secondary text-xs px-2.5" aria-label="Cancel">✕</button>
          </div>
        ) : (
          <>
            {p.gap > 0 && (
              <button type="button" className="btn-secondary text-xs flex-1 min-h-[40px]" onClick={() => { setValue(p.perPaycheck ? String(Math.ceil(p.perPaycheck)) : ''); setAdding(true); }}>
                <PiggyBank className="w-3.5 h-3.5 mr-1 inline" aria-hidden="true" />Set aside
              </button>
            )}
            <button type="button" className="btn-primary text-xs flex-1 min-h-[40px]" onClick={onPay}>
              <Check className="w-3.5 h-3.5 mr-1 inline" aria-hidden="true" />Paid for it
            </button>
          </>
        )}
      </div>
    </article>
  );
}

const notesLine = (p) => (p.item?.notes ? <p className="text-xs text-muted-foreground break-words -mt-1">{p.item.notes}</p> : null);

// ── The page ────────────────────────────────────────────────────────────────────

export function PlannedView({ onNavigate }) {
  const { dispatch } = useFinance();
  const remove = useUndo();
  const { planned, onHand, payday } = useFreedom();
  const [form, setForm] = useState(null); // null | {} (new) | item
  const [paying, setPaying] = useState(null);
  const [showDone, setShowDone] = useState(false);
  const { items, done, spare, suggest } = planned;

  const save = (data) => {
    dispatch(data.id ? { type: 'UPDATE_PLANNED', payload: data } : { type: 'ADD_PLANNED', payload: data });
    setForm(null);
  };

  const groups = URGENCY.map((u) => ({ ...u, items: items.filter((p) => p.urgency === u.id) })).filter((g) => g.items.length);
  const suggested = items.filter((p) => suggest.includes(p.id));

  return (
    <div className="space-y-6">
      <PageHeader
        title="Planned expenses"
        subtitle="Things coming up. Save toward them, or do them when there’s spare money."
        actions={<button onClick={() => setForm({})} className="btn-primary text-xs">+ Add planned</button>}
      />

      {items.length > 0 && (
        <div className="grid grid-cols-3 gap-3">
          <StatTile label="Planned" value={usd(planned.totalHigh)} sub={planned.totalLow === planned.totalHigh ? `${items.length} thing${items.length === 1 ? '' : 's'}` : `from ${usd(planned.totalLow)}`} tone="primary" />
          <StatTile label="Set aside" value={usd(planned.saved)} tone="income" colorValue sub={planned.perPaycheck > 0 ? `+${usd(planned.perPaycheck)}/pay` : 'None per pay'} />
          <StatTile label="Spare now" value={spare == null ? '—' : usd(spare)} tone={spare > 0 ? 'income' : 'muted'} sub={spare == null ? 'Add what you have' : payday ? `To ${new Date(`${payday.date}T00:00:00`).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })}` : 'After bills'} onClick={spare == null ? () => onNavigate?.('plan') : undefined} />
        </div>
      )}

      {suggested.length > 0 && (
        <section className="card p-4 sm:p-5 space-y-2" aria-labelledby="pl-now">
          <CardHead eyebrow={spare > 0.5 ? 'You have spare money' : 'Already covered'} title={<span id="pl-now" className="inline-flex items-center gap-1.5"><Sparkles className="w-4 h-4 text-income" aria-hidden="true" />You could do now</span>} />
          <p className="text-sm text-muted-foreground">
            {spare > 0.5
              ? `${usd(spare)} is spare after bills, your plan’s set-asides and ${usd(planned.floorPerDay)} a day for essentials until payday. Most urgent first:`
              : `Safe to spend already keeps money back for ${suggested.length === 1 ? 'this' : 'these'} until payday, so you can pay now and still cover bills and ${usd(planned.floorPerDay)} a day for essentials.`}
          </p>
          <ul className="space-y-1.5">
            {suggested.map((p) => (
              <li key={p.id} className="flex items-center justify-between gap-3 rounded-xl bg-muted/50 px-3 py-2">
                <span className="min-w-0">
                  <span className="font-semibold text-foreground block truncate">{p.name}</span>
                  <UrgencyScale urgency={p.urgency} />
                </span>
                <span className="flex items-center gap-2 shrink-0">
                  <span className="tabular-nums text-sm">{usd(p.gap)}</span>
                  <button type="button" className="btn-primary text-xs min-h-[36px]" onClick={() => setPaying(p)}>Do it</button>
                </span>
              </li>
            ))}
          </ul>
        </section>
      )}

      {items.length === 0 ? (
        <EmptyState
          icon="🗓️"
          title="Nothing planned yet"
          description="Add something you’ll need to pay for, like a new windshield or a dentist visit. Give a rough cost or a range and how urgent it is, then save toward it or do it when money is spare."
          action={<button onClick={() => setForm({})} className="btn-primary">+ Add planned</button>}
        />
      ) : (
        groups.map((g) => (
          <section key={g.id} className="space-y-3" aria-label={g.label}>
            <div className="flex items-center gap-2">
              <UrgencyScale urgency={g.id} />
              <span className="text-xs text-muted-foreground">· {g.hint}</span>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-4 items-stretch">
              {g.items.map((p) => (
                <PlannedCard
                  key={p.id}
                  p={p}
                  spare={spare}
                  suggested={suggest.includes(p.id)}
                  onEdit={() => setForm(p.item)}
                  onDelete={() => remove({ type: 'DELETE_PLANNED', id: p.id }, `${p.name} deleted`)}
                  onPay={() => setPaying(p)}
                  onSetAside={(amount) => remove({ type: 'SET_ASIDE_PLANNED', id: p.id, amount }, `${usd(amount)} set aside for ${p.name}`)}
                />
              ))}
            </div>
          </section>
        ))
      )}

      {items.length > 0 && spare == null && !onHand && (
        <p className="text-xs text-muted-foreground">
          Tell the app what you have now (Your plan → Safe to spend) and it shows which of these you could do today.
        </p>
      )}

      {done.length > 0 && (
        <section className="space-y-2">
          <button type="button" className="text-sm font-semibold text-muted-foreground hover:text-foreground min-h-[40px]" aria-expanded={showDone} onClick={() => setShowDone((x) => !x)}>
            {showDone ? 'Hide' : 'Show'} done ({done.length})
          </button>
          {showDone && (
            <ul className="space-y-1.5">
              {done.map((d) => (
                <li key={d.id} className="card px-4 py-2.5 flex items-center justify-between gap-3">
                  <span className="min-w-0">
                    <span className="font-medium text-foreground block truncate">{d.name}</span>
                    <span className="text-xs text-muted-foreground">Paid {usd(d.paid || 0)} on {dayName(d.doneAt)}{d.leftOver > 0 ? ` · ${usd(d.leftOver)} left over` : ''}</span>
                  </span>
                  <button type="button" className="btn-secondary text-xs shrink-0 min-h-[36px]" onClick={() => remove({ type: 'REOPEN_PLANNED', id: d.id }, `${d.name} is back on the list`)}>
                    <RotateCcw className="w-3.5 h-3.5 mr-1 inline" aria-hidden="true" />Put back
                  </button>
                </li>
              ))}
            </ul>
          )}
        </section>
      )}

      {form && (
        <Modal title={form.id ? `Edit ${form.name}` : 'Plan an expense'} onClose={() => setForm(null)}>
          <PlannedForm initial={form.id ? form : null} onSave={save} onCancel={() => setForm(null)} />
        </Modal>
      )}
      {paying && (
        <Modal title={`Paid for ${paying.name}`} onClose={() => setPaying(null)}>
          <PayForm
            p={paying}
            onCancel={() => setPaying(null)}
            onDone={({ amount, category, log }) => {
              remove({ type: 'PAY_PLANNED', id: paying.id, amount, category, log, date: todayISO() }, `${paying.name} marked as paid`);
              setPaying(null);
            }}
          />
        </Modal>
      )}
    </div>
  );
}

/** A short card for the Plan page: what's planned, what's set aside, what you could do now. */
export function PlannedSummary({ onOpen }) {
  const { planned } = useFreedom();
  const { items, spare, suggest } = planned;
  const next = items[0];
  return (
    <section className="card p-4 sm:p-5 space-y-3" id="planned-expenses">
      <CardHead eyebrow="Coming up" title="Planned expenses" action={items.length ? 'Open' : 'Add one'} onAction={onOpen} />
      {items.length === 0 ? (
        <p className="text-sm text-muted-foreground">A windshield, the dentist, a new laptop: add what’s coming with a rough cost and how urgent it is, and the app saves toward it or tells you when there’s spare money to do it.</p>
      ) : (
        <>
          <p className="text-sm text-foreground">
            {items.length} planned, {planned.totalLow === planned.totalHigh ? usd(planned.totalHigh) : `${usd(planned.totalLow)}–${usd(planned.totalHigh)}`}.
            {planned.perPaycheck > 0 ? ` Setting aside ${usd(planned.perPaycheck)} a paycheck.` : ''}
            {spare != null && suggest.length > 0 ? ` You could do ${suggest.length === 1 ? items.find((p) => p.id === suggest[0])?.name : `${suggest.length} of them`} now.` : ''}
          </p>
          {next && (
            <div className="flex items-center justify-between gap-3 rounded-xl bg-muted/50 px-3 py-2">
              <span className="min-w-0">
                <span className="font-semibold text-foreground block truncate">{next.name}</span>
                <UrgencyScale urgency={next.urgency} />
              </span>
              <span className="text-sm tabular-nums text-right shrink-0">{rangeText(next)}<span className="block text-xs text-muted-foreground">{next.saving && next.gap > 0 ? `${usd(next.perPaycheck)}/paycheck` : next.gap > 0 ? 'Pay when spare' : 'Ready'}</span></span>
            </div>
          )}
        </>
      )}
    </section>
  );
}
