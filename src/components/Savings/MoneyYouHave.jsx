import { useState } from 'react';
import { useFinance } from '../../context/FinanceContext.jsx';
import { Modal } from '../Shared/Modal.jsx';
import { RowActions } from '../ux/RowActions.jsx';
import { useUndo } from '../../hooks/useUndo.js';
import { useFreedom, usd, dayName } from '../Freedom/useFreedom.js';
import { OnHandEditor } from '../Freedom/MoneyAhead.jsx';
import { notify } from '../../lib/notify.js';
import { todayISO } from '../../utils/formatters.js';
import { daysBetween } from '../../utils/freedom.js';
import { typedOnHand, haveSource } from '../../utils/pockets.js';

/**
 * Everything you have on the Savings page: the total (freedom.money, utils/freedom.js), the cash
 * you hold, and pockets for things like rent (utils/pockets.js).
 */

const exact = (n) => usd(n, Math.round(n * 100) % 100 !== 0);
const parse = (v) => {
  const n = parseFloat(String(v).replace(/[$,\s]/g, ''));
  return Number.isFinite(n) ? Math.round(n * 100) / 100 : NaN;
};
const link = 'text-xs font-semibold text-primary hover:underline min-h-[32px]';

function Row({ label, hint, amount, children }) {
  return (
    <li className="py-2.5">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="text-sm font-medium">{label}</div>
          {hint && <div className="text-xs text-muted-foreground">{hint}</div>}
        </div>
        {amount != null && <div className="text-sm font-semibold tabular-nums shrink-0">{exact(amount)}</div>}
      </div>
      {children}
    </li>
  );
}

function AmountForm({ id, label, initial = '', submit, onSave, onCancel, children }) {
  const [value, setValue] = useState(initial === '' ? '' : String(initial));
  const amount = parse(value);
  const ok = amount >= 0;
  return (
    <form className="mt-2 space-y-2" onSubmit={(e) => { e.preventDefault(); if (ok) onSave(amount); }}>
      <label className="label" htmlFor={id}>{label}</label>
      <div className="flex gap-2">
        <input id={id} className="input flex-1 min-w-0" inputMode="decimal" placeholder="0" value={value} onChange={(e) => setValue(e.target.value)} autoComplete="off" autoFocus />
        <button type="submit" className="btn-primary shrink-0" disabled={!ok}>{submit}</button>
        <button type="button" className="btn-secondary shrink-0" onClick={onCancel}>Cancel</button>
      </div>
      {typeof children === 'function' ? children(amount) : children}
    </form>
  );
}

/** "Where is your savings kept?": so it's never counted twice with the bank balance. */
function SavingsKept({ savings }) {
  const { dispatch } = useFinance();
  const [open, setOpen] = useState(false);
  const set = (savingsKept) => { dispatch({ type: 'UPDATE_SETTINGS', payload: { savingsKept } }); setOpen(false); };
  if (!savings.ask && !open) {
    return savings.tracked > 0 ? <button type="button" className={link} onClick={() => setOpen(true)}>Change where it’s kept</button> : null;
  }
  const options = [
    ...(savings.accounts ? [['savings', 'My connected savings account']] : []),
    ['checking', 'My checking account'],
    ['apart', 'Somewhere else'],
  ];
  return (
    <div className="mt-2 space-y-2" role="group" aria-label="Where savings are kept">
      <p className="text-xs">Where do you keep the {exact(savings.tracked)} you’ve put toward goals? This stops it being counted twice.</p>
      <div className="flex flex-wrap gap-2">
        {options.map(([id, label]) => (
          <button key={id} type="button" className={`${savings.said && savings.kept === id ? 'btn-primary' : 'btn-secondary'} text-xs`} onClick={() => set(id)}>{label}</button>
        ))}
      </div>
    </div>
  );
}

const KEPT = { savings: 'In your savings account', checking: 'In your checking, held from Safe to spend', apart: 'Kept apart from your bank balance' };

export function MoneyCard() {
  const { state, dispatch } = useFinance();
  const { money, onHand } = useFreedom();
  const [editing, setEditing] = useState(false);
  const today = todayISO();
  const typed = typedOnHand(state);
  const source = haveSource(state);
  const { savings } = money;
  const cashOld = money.cash > 0 && money.cashAt && daysBetween(money.cashAt, today) > 14;
  const saveCash = (amount) => { dispatch({ type: 'SET_CASH', amount }); setEditing(false); notify({ title: 'Cash saved' }); };
  // Goal money that's inside the bank balance is already in that row.
  const insideNote = savings.kept === 'checking' && savings.inside > 0 ? `, including ${exact(savings.inside)} of savings` : '';
  const pocketNote = money.pocketsInBank > 0 ? `${insideNote ? ' and' : ', including'} ${exact(money.pocketsInBank)} in pockets` : '';

  return (
    <section className="card p-4 md:p-5 space-y-2" data-testid="money-you-have">
      <h2 className="text-sm font-semibold text-muted-foreground">All the money you have</h2>
      <p className="font-display text-4xl md:text-5xl tabular-nums leading-none">{money.ready ? exact(money.total) : '—'}</p>
      <ul className="divide-y divide-border">
        {source === 'bank' ? (
          <>
            <Row label="In your bank" hint={`${onHand.at ? `Synced ${dayName(onHand.at)}` : 'Checking'}${insideNote}${pocketNote}`} amount={money.bank} />
            <Row label="Cash you hold" hint={money.cash == null ? 'Bills and coins that aren’t in the bank.' : `Counted ${dayName(money.cashAt)}${cashOld ? '. Still right?' : ''}`} amount={money.cash}>
              {editing
                ? <AmountForm id="cash-now" label="Cash you have right now, not counting pockets" initial={money.cash ?? ''} submit="Save" onSave={saveCash} onCancel={() => setEditing(false)} />
                : (
                  <div className="flex gap-3">
                    <button type="button" className={link} onClick={() => setEditing(true)}>{money.cash == null ? 'Add cash' : 'Update cash'}</button>
                    {cashOld && <button type="button" className={link} onClick={() => saveCash(money.cash)}>Yes, still right</button>}
                  </div>
                )}
            </Row>
          </>
        ) : (
          <Row label="Cash and checking" hint={typed ? null : 'Both together, not counting pockets.'} amount={money.typed}>
            <OnHandEditor onHand={onHand} compact />
          </Row>
        )}
        {money.pocketsApart > 0 && <Row label="In pockets" hint="Kept for something, so it’s not in Safe to spend." amount={money.pocketsApart} />}
        {(savings.amount > 0 || savings.tracked > 0) && (
          <Row label="Savings" hint={KEPT[savings.kept]} amount={savings.amount}>
            {source === 'bank' && <SavingsKept savings={savings} />}
          </Row>
        )}
      </ul>
    </section>
  );
}

// ── Pockets ─────────────────────────────────────────────────────────────────────

const BLANK = { name: '', billId: '', inBank: false };

/** New pocket, or edit one. Picking a bill names it, so rent is two taps and an amount. */
function PocketForm({ pocket, onClose }) {
  const { state, dispatch } = useFinance();
  const { money } = useFreedom();
  const [v, setV] = useState(() => (pocket ? { name: pocket.name, billId: pocket.billId || '', inBank: Boolean(pocket.inBank) } : BLANK));
  const [named, setNamed] = useState(Boolean(pocket));
  const [amount, setAmount] = useState(pocket ? String(pocket.balance) : '');
  const [fromHave, setFromHave] = useState(null);
  const source = haveSource(state);
  const bills = (state.recurringItems || []).filter((r) => r.type !== 'income' && r.isActive !== false);
  const n = amount.trim() === '' ? 0 : parse(amount);
  const ok = v.name.trim() && n >= 0;

  const pickBill = (e) => {
    const bill = bills.find((b) => b.id === e.target.value);
    setV((x) => ({ ...x, billId: e.target.value, name: named ? x.name : bill?.name || '' }));
  };
  const have = haveChoice({ source, money, amount: n, inBank: v.inBank });
  const useHave = have && (fromHave ?? have.start);
  const save = (e) => {
    e.preventDefault();
    if (!ok) return;
    if (pocket) dispatch({ type: 'UPDATE_POCKET', id: pocket.id, changes: v, ...(n !== pocket.balance ? { balance: n } : {}) });
    else dispatch({ type: 'ADD_POCKET', payload: v, amount: n, fromHave: Boolean(useHave) });
    notify({ title: pocket ? `${v.name.trim()} pocket saved` : `${v.name.trim()} pocket added` });
    onClose();
  };

  return (
    <Modal title={pocket ? 'Edit pocket' : 'New pocket'} onClose={onClose} size="sm">
      <form onSubmit={save} className="space-y-4">
        {bills.length > 0 && (
          <div>
            <label className="label" htmlFor="pocket-bill">Pays a bill?</label>
            <select id="pocket-bill" className="input" value={v.billId} onChange={pickBill}>
              <option value="">No, just keep it apart</option>
              {bills.map((b) => <option key={b.id} value={b.id}>{b.name} ({exact(b.amount)})</option>)}
            </select>
            {v.billId && <p className="text-xs text-muted-foreground mt-1">Mark the bill paid and the money comes out of this pocket.</p>}
          </div>
        )}
        <div>
          <label className="label" htmlFor="pocket-name">Name</label>
          <input id="pocket-name" className="input" placeholder="Rent, groceries, gifts…" maxLength={40} value={v.name} onChange={(e) => { setNamed(true); setV((x) => ({ ...x, name: e.target.value })); }} autoComplete="off" />
        </div>
        <div>
          <label className="label" htmlFor="pocket-amount">What’s in it now ($)</label>
          <input id="pocket-amount" className="input" inputMode="decimal" placeholder="0" value={amount} onChange={(e) => setAmount(e.target.value)} autoComplete="off" />
        </div>
        {source === 'bank' && (
          <div role="group" aria-label="Where is this money?">
            <span className="label">Where is this money?</span>
            <div className="grid grid-cols-2 gap-2">
              {[[false, 'Cash'], [true, 'In my checking']].map(([inBank, label]) => (
                <button key={label} type="button" aria-pressed={v.inBank === inBank} className={v.inBank === inBank ? 'btn-primary text-sm' : 'btn-secondary text-sm'} onClick={() => setV((x) => ({ ...x, inBank }))}>{label}</button>
              ))}
            </div>
          </div>
        )}
        {!pocket && n > 0 && have && <HaveCheck label={have.into} checked={useHave} onChange={setFromHave} />}
        <div className="flex gap-2 pt-1">
          <button type="submit" className="btn-primary flex-1" disabled={!ok}>{pocket ? 'Save' : 'Add pocket'}</button>
          <button type="button" onClick={onClose} className="btn-secondary">Cancel</button>
        </div>
      </form>
    </Modal>
  );
}

/** Whether pocket money comes from (or goes back to) money already counted; null = nothing to ask. */
function haveChoice({ source, money, amount, inBank }) {
  if (source === 'typed') return { into: `It’s part of the ${exact(money.typed)} I said I have`, out: 'Put it back in what I have', start: true };
  if (source !== 'bank' || inBank) return null;
  return {
    into: money.cash > 0 ? `Take it from the ${exact(money.cash)} cash I hold` : null,
    out: 'Put it in the cash I hold',
    start: amount < 0 || money.cash >= amount,
  };
}

function HaveCheck({ label, checked, onChange }) {
  if (!label) return null;
  return (
    <label className="flex items-center gap-2.5 text-sm min-h-[36px]">
      <input type="checkbox" className="w-5 h-5 shrink-0" checked={Boolean(checked)} onChange={(e) => onChange(e.target.checked)} />
      {label}
    </label>
  );
}

function PocketCard({ pocket: p, onEdit }) {
  const { state, dispatch } = useFinance();
  const { money } = useFreedom();
  const remove = useUndo();
  const [mode, setMode] = useState(null); // 'add' | 'take'
  const [withHave, setWithHave] = useState(null);
  const source = haveSource(state);
  const bill = p.bill;
  const need = bill ? Math.max(0, (Number(bill.amount) || 0) - p.balance) : 0;
  const pct = bill && bill.amount > 0 ? Math.min(100, (p.balance / bill.amount) * 100) : null;
  const paid = state.transactions.filter((t) => t.pocketId === p.id && t.fromPocket > 0).slice(0, 2);
  const open = (m) => { setMode(m); setWithHave(null); };
  const sign = mode === 'take' ? -1 : 1;
  const choice = (amount) => haveChoice({ source, money, amount: sign * (amount || 0), inBank: p.inBank });
  const move = (amount) => {
    if (!(amount > 0)) return;
    const c = choice(amount);
    const label = c && (sign > 0 ? c.into : c.out);
    dispatch({ type: 'MOVE_POCKET', id: p.id, amount: sign * amount, withHave: Boolean(label && (withHave ?? c.start)) });
    setMode(null);
  };

  return (
    <li className="card p-4 space-y-2 group" data-testid="pocket">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <h3 className="font-semibold break-words">{p.name}</h3>
          <p className="text-xs text-muted-foreground">
            {bill ? `For ${bill.name}, ${exact(bill.amount)} due ${dayName(bill.nextDate)}` : 'Kept apart'}{p.inBank ? ' · in your checking' : ''}
          </p>
        </div>
        <RowActions what="pocket" onEdit={onEdit} onDelete={() => remove({ type: 'DELETE_POCKET', id: p.id }, p.balance > 0 ? `${p.name} deleted. ${exact(p.balance)} is back in what you have` : `${p.name} deleted`)} />
      </div>
      <div className="font-display text-2xl tabular-nums">{exact(p.balance)}</div>
      {pct != null && (
        <>
          <div className="h-2 rounded-full bg-muted overflow-hidden" role="progressbar" aria-valuenow={Math.round(pct)} aria-valuemin={0} aria-valuemax={100} aria-label={`${bill.name} covered`}>
            <div className="h-full bg-income" style={{ width: `${pct}%` }} />
          </div>
          <p className="text-xs text-muted-foreground">{need > 0.005 ? `${exact(need)} more covers it` : 'Covered. Mark the bill paid when you hand it over.'}</p>
        </>
      )}
      {mode ? (
        <AmountForm key={mode} id={`move-${p.id}`} label={mode === 'add' ? `Add to ${p.name}` : `Take out of ${p.name}`} initial={mode === 'add' && need > 0 ? need : ''} submit={mode === 'add' ? 'Add' : 'Take out'} onSave={move} onCancel={() => setMode(null)}>
          {(amount) => {
            const c = choice(amount);
            return c && amount > 0 ? <HaveCheck label={sign > 0 ? c.into : c.out} checked={withHave ?? c.start} onChange={setWithHave} /> : null;
          }}
        </AmountForm>
      ) : (
        <div className="flex gap-2">
          <button type="button" className="btn-primary text-xs flex-1" onClick={() => open('add')}>Add money</button>
          {p.balance > 0 && <button type="button" className="btn-secondary text-xs flex-1" onClick={() => open('take')}>Take out</button>}
        </div>
      )}
      {paid.map((t) => (
        <p key={t.id} className="flex items-center justify-between gap-2 text-xs text-muted-foreground">
          <span className="min-w-0 truncate">{exact(t.fromPocket)} paid {t.name}, {dayName(t.date)}</span>
          <button type="button" className={`${link} shrink-0`} onClick={() => dispatch({ type: 'POCKET_NOT_USED', txnId: t.id })}>Not from here</button>
        </p>
      ))}
    </li>
  );
}

export function Pockets() {
  const { money } = useFreedom();
  const [form, setForm] = useState(null); // 'new' | a pocket id
  const editing = money.pockets.find((p) => p.id === form);
  return (
    <section className="space-y-3">
      <div className="flex items-end justify-between gap-3">
        <div>
          <h2 className="font-display text-2xl">Pockets</h2>
          <p className="text-sm text-muted-foreground">Money kept for one thing, like cash for rent.</p>
        </div>
        <button type="button" className="btn-secondary text-xs shrink-0" onClick={() => setForm('new')}>+ Add pocket</button>
      </div>
      {money.pockets.length > 0 && (
        <ul className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-4 items-start">
          {money.pockets.map((p) => <PocketCard key={p.id} pocket={p} onEdit={() => setForm(p.id)} />)}
        </ul>
      )}
      {(form === 'new' || editing) && <PocketForm key={form} pocket={editing} onClose={() => setForm(null)} />}
    </section>
  );
}
