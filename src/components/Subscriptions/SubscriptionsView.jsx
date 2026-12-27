import { useState, useMemo } from 'react';
import { useFinance } from '../../context/FinanceContext.jsx';
import { Modal } from '../Shared/Modal.jsx';
import { BillActions, BillSheet } from '../Shared/BillActions.jsx';
import { useAgents } from '../../lib/agents.js';
import { RecurringForm } from '../Shared/RecurringForm.jsx';
import { EmptyState } from '../Shared/EmptyState.jsx';
import { fmt, addDays, todayISO, daysUntil, monthlyEquivalent, FREQ_LABELS } from '../../utils/formatters.js';
import { detectRecurring } from '../../utils/insights.js';
import { PageHeader, StatTile } from '../ui/layout.jsx';
import { RowActions, SwipeRow } from '../ux/RowActions.jsx';
import { useUndo } from '../../hooks/useUndo.js';
import { MissedBills, PayBackSheet } from './MissedBills.jsx';
import { notify } from '../../lib/notify.js';
import { pocketList, cashNeeded, cashOf, haveSource, payWithOf } from '../../utils/pockets.js';
import { unpaidMissed, monthsLabel } from '../../utils/missedBills.js';
import { billDebtIds } from '../../utils/billDebts.js';
import { billDebtTotal } from '../../utils/recurringLink.js';
import { RecurringChecks } from './RecurringChecks.jsx';
import { payMode, amountVaries, usualPay, PAY_MODES } from '../../utils/comingIn.js';
import { LogPaySheet } from '../ComingIn/ComingInView.jsx';

export function SubscriptionsView() {
  const { state, dispatch } = useFinance();
  const remove = useUndo();
  const [showForm, setShowForm] = useState(false);
  const [editing, setEditing] = useState(null);
  const [typeFilter, setTypeFilter] = useState('all');
  const [justPaid, setJustPaid] = useState({}); // tracks brief ✓ flash per item
  const [payingBack, setPayingBack] = useState(null); // { billId }

  const [logging, setLogging] = useState(null); // pay that varies: asks what you got
  // Income amounts: pay that varies counts as what you usually get (utils/comingIn.js).
  const amountOf = (r) => (r.type === 'income' ? usualPay(state, r) || 0 : r.amount);

  const pockets = useMemo(() => pocketList(state), [state]);
  const pocketOf = (item) => pockets.find((p) => p.bill?.id === item.id);

  function handlePay(item) {
    if (justPaid[item.id]) return; // a quick second tap would record the payment twice
    if (item.type === 'income' && amountVaries(item)) { setLogging({ itemId: item.id, amount: usualPay(state, item) }); return; }
    dispatch({ type: 'MARK_RECURRING_PAID', id: item.id });
    const pocket = pocketOf(item);
    const fromPocket = Math.min(pocket?.balance || 0, item.amount);
    const fromCash = item.type !== 'income' && payWithOf(state, item) === 'cash' && haveSource(state) !== 'typed' ? Math.min(cashOf(state)?.amount || 0, item.amount - fromPocket) : 0;
    if (fromPocket > 0) notify({ title: `${fmt.currency(fromPocket)} taken from your ${pocket.name} pocket` });
    else if (fromCash > 0) notify({ title: `${fmt.currency(fromCash)} taken from your cash` });
    setJustPaid((p) => ({ ...p, [item.id]: true }));
    setTimeout(() => setJustPaid((p) => ({ ...p, [item.id]: false })), 1500);
  }

  const handleSave = (data) => {
    if (data.id) {
      dispatch({ type: 'UPDATE_RECURRING', payload: data });
    } else {
      dispatch({ type: 'ADD_RECURRING', payload: data });
    }
    setShowForm(false);
    setEditing(null);
  };

  const filtered = state.recurringItems.filter((r) => typeFilter === 'all' || r.type === typeFilter);

  // Group by type
  const grouped = useMemo(() => {
    const map = { income: [], subscription: [], bill: [] };
    filtered.forEach((r) => { (map[r.type] || map.bill).push(r); });
    return map;
  }, [filtered]);

  // Monthly totals
  const agents = useAgents();
  const [sheet, setSheet] = useState(null);

  const monthlyOut = state.recurringItems
    .filter((r) => r.isActive && r.type !== 'income')
    .reduce((s, r) => s + monthlyEquivalent(r.amount, r.frequency), 0);

  const monthlyIn = state.recurringItems
    .filter((r) => r.isActive && r.type === 'income')
    .reduce((s, r) => s + monthlyEquivalent(amountOf(r), r.frequency), 0);

  const TYPE_LABELS = { subscription: 'Subscriptions', bill: 'Bills', income: 'Recurring Income' };
  const TYPE_ICONS = { subscription: '🔄', bill: '📄', income: '💰' };
  const TYPE_ORDER = ['income', 'subscription', 'bill'];

  return (
    <div className="space-y-6">
      <PageHeader
        title="Recurring"
        subtitle="Bills, subscriptions and regular income."
        actions={<button onClick={() => setShowForm(true)} className="btn-primary text-xs">+ Add</button>}
      />

      <div className="grid grid-cols-3 gap-3">
        <StatTile label="Going out" value={fmt.currency(monthlyOut)} sub={`a month · ${fmt.currency(monthlyOut * 12)} a year`} tone="expense" />
        <StatTile label="Coming in" value={fmt.currency(monthlyIn)} sub={`a month · ${fmt.currency(monthlyIn * 12)} a year`} tone="income" colorValue />
        <StatTile label="Difference" value={fmt.currency(monthlyIn - monthlyOut)} sub="a month" tone={monthlyIn - monthlyOut >= 0 ? 'income' : 'destructive'} colorValue />
      </div>

      <CashBills />

      <RecurringChecks />

      <MissedBills />

      <DetectedRecurring />

      {/* Filter tabs */}
      <div className="flex gap-1 bg-muted p-1 rounded-xl md:max-w-md">
        {['all', 'income', 'subscription', 'bill'].map((t) => (
          <button
            key={t}
            onClick={() => setTypeFilter(t)}
            className={`flex-1 text-xs py-1.5 rounded-lg font-medium capitalize transition-all ${
              typeFilter === t ? 'bg-card text-slate-800 shadow-sm' : 'text-slate-500'
            }`}
          >
            {t === 'all' ? 'All' : `${t}s`}
          </button>
        ))}
      </div>

      {filtered.length === 0 ? (
        <EmptyState
          icon="🔄"
          title="No recurring items"
          description="Track subscriptions (Netflix, Spotify), bills (rent, utilities), and regular income."
          action={<button onClick={() => setShowForm(true)} className="btn-primary">+ Add Recurring</button>}
        />
      ) : (
        <div className={`grid gap-6 items-start ${typeFilter === 'all' ? 'lg:grid-cols-2' : ''}`}>
          {TYPE_ORDER.map((type) => {
            const items = grouped[type];
            if (!items?.length || (typeFilter !== 'all' && typeFilter !== type)) return null;
            const groupMonthly = items.reduce((s, r) => s + monthlyEquivalent(amountOf(r), r.frequency), 0);
            return (
              <div key={type} className="min-w-0">
                <div className="flex items-center justify-between mb-2 px-1">
                  <span className="eyebrow">
                    {TYPE_ICONS[type]} {TYPE_LABELS[type]}
                  </span>
                  <span className="text-xs text-slate-400">{fmt.currency(groupMonthly)}/mo</span>
                </div>
                <div className="card divide-y divide-slate-50">
                  {items.sort((a, b) => a.nextDate.localeCompare(b.nextDate)).map((item) => {
                    const days = daysUntil(item.nextDate);
                    const urgent = days <= 3 && type !== 'income';
                    // Missed payments added as a debt: what's left to pay back, read from that debt.
                    const behind = type !== 'income' ? unpaidMissed(state, item) : null;
                    return (
                      <SwipeRow key={item.id} onEdit={() => setEditing(item)} onDelete={() => remove({ type: 'DELETE_RECURRING', id: item.id }, `${item.name} deleted`)}>
                      <div className="flex flex-wrap items-center gap-x-3 gap-y-2 px-4 py-3 hover:bg-slate-50/60 group transition-colors">
                        {/* Pay / Receive checkbox. A payday that's "Just show it" has nothing to tick. */}
                        {type === 'income' && payMode(item) === 'info' ? (
                          <span className="w-6 h-6 flex-shrink-0" aria-hidden="true" />
                        ) : (
                        <button
                          onClick={() => handlePay(item)}
                          title={type === 'income' ? 'Mark received' : 'Mark paid'}
                          aria-label={type === 'income' ? `Mark ${item.name} as received` : `Mark ${item.name} as paid`}
                          className={`w-6 h-6 rounded-full border-2 flex items-center justify-center flex-shrink-0 transition-all ${
                            justPaid[item.id]
                              ? 'bg-emerald-500 border-emerald-500 text-white scale-110'
                              : 'border-slate-300 hover:border-emerald-400 hover:bg-emerald-50 text-transparent hover:text-emerald-400'
                          }`}
                        >
                          <svg viewBox="0 0 12 10" className="w-3 h-3" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                            <polyline points="1,5 4.5,9 11,1" />
                          </svg>
                        </button>
                        )}

                        <div className="w-9 h-9 rounded-xl flex items-center justify-center text-sm font-bold flex-shrink-0 text-white" style={{ backgroundColor: item.color }}>
                          {item.name.slice(0, 2).toUpperCase()}
                        </div>
                        <div className="flex-1 min-w-0">
                          <div className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5">
                            <span className="text-sm font-medium text-slate-800 truncate max-w-full">{item.name}</span>
                            {urgent && <span className="badge badge-red text-xs whitespace-nowrap">{days < 0 ? 'Overdue' : 'Due soon'}</span>}
                          </div>
                          <div className="text-xs text-slate-400">
                            {FREQ_LABELS[item.frequency]} ·{' '}
                            {type !== 'income' && (payWithOf(state, item) === 'cash' ? <b className="font-semibold text-foreground">💵 Cash · </b> : '💳 ')}
                            {type === 'income' ? `Next: ${fmt.dateShort(item.nextDate)} · ${PAY_MODES.find((m) => m.id === payMode(item))?.short}` : days < 0 ? 'Overdue' : days === 0 ? 'Due today' : `Due in ${days}d`}
                          </div>
                          {type !== 'income' && (() => {
                            const paid = billDebtIds(item).map((id) => state.debts.find((d) => d.id === id)).filter(Boolean);
                            if (!paid.length) return null;
                            const total = billDebtTotal(state, item);
                            return (
                              <div className="text-xs text-slate-500">
                                <div className="truncate">Pays {paid.length > 1 ? `${paid.length} debts: ${paid.map((d) => d.name).join(', ')}` : paid[0].name}</div>
                                {total && total.owed > 0 && total.owed !== behind?.owed && <div>{fmt.currency(total.owed)} left to pay{paid.length > 1 ? ' in total' : ''}</div>}
                              </div>
                            );
                          })()}
                          {pocketOf(item) && (
                            <a href="#/savings" className="block text-xs text-primary font-medium hover:underline">
                              {pocketOf(item).name} pocket: {fmt.currency(pocketOf(item).balance)} of {fmt.currency(item.amount)}
                            </a>
                          )}
                          {item.priceChange && Math.abs(item.priceChange.to - item.amount) < 0.005 && (
                            <div className="text-xs text-slate-500">
                              {item.priceChange.to > item.priceChange.from ? 'Went up' : 'Went down'} from {fmt.currencyExact(item.priceChange.from)} on {fmt.dateShort(item.priceChange.at)}, from your bank
                            </div>
                          )}
                          {behind && (
                            <div className="flex flex-wrap items-center gap-x-2 text-xs mt-0.5">
                              <span className="text-attention font-medium">{fmt.currency(behind.owed)} behind</span>
                              {behind.count > 0 && (
                                <span className="basis-full order-last text-slate-500">
                                  {behind.count} missed payment{behind.count === 1 ? '' : 's'}: {monthsLabel(behind.dates)}{behind.partial ? ', oldest partly paid' : ''}
                                </span>
                              )}
                              <button
                                onClick={() => setPayingBack({ billId: item.id })}
                                className="text-primary font-medium underline-offset-2 hover:underline"
                                aria-label={`Pay back ${item.name}`}
                              >
                                Pay back
                              </button>
                            </div>
                          )}
                        </div>
                        <div className="text-right">
                          <div className={`text-sm font-semibold ${type === 'income' ? 'text-emerald-600' : 'text-slate-700'}`}>
                            {type === 'income' && amountVaries(item) ? (amountOf(item) ? `≈ ${fmt.currency(amountOf(item))}` : 'Varies') : fmt.currency(item.amount)}
                          </div>
                          <div className="text-xs text-slate-400">{amountOf(item) ? `${fmt.currency(monthlyEquivalent(amountOf(item), item.frequency))}/mo` : 'varies'}</div>
                        </div>
                        <RowActions what="subscription" onEdit={() => setEditing(item)} onDelete={() => remove({ type: 'DELETE_RECURRING', id: item.id }, `${item.name} deleted`)} className="ml-1 sr-only can-hover:not-sr-only" />
                        {/* On its own line, so both buttons sit side by side on a phone. */}
                        {type !== 'income' && <BillActions recurringId={item.id} name={item.name} agents={agents} onOpen={setSheet} className="basis-full pl-9 text-primary" />}
                      </div>
                      </SwipeRow>
                    );
                  })}
                </div>
              </div>
            );
          })}
        </div>
      )}

      <BillSheet sheet={sheet} agents={agents} onOpen={setSheet} onClose={() => setSheet(null)} />

      {logging && <LogPaySheet payday={logging} onClose={() => setLogging(null)} />}

      {payingBack && <PayBackSheet {...payingBack} onClose={() => setPayingBack(null)} />}

      {(showForm || editing) && (
        <Modal title={editing ? 'Edit Recurring Item' : 'Add Recurring Item'} onClose={() => { setShowForm(false); setEditing(null); }}>
          <RecurringForm initialValues={editing} onSave={handleSave} onCancel={() => { setShowForm(false); setEditing(null); }} />
        </Modal>
      )}
    </div>
  );
}

/** Bills you pay in cash over the next month, against the cash you hold. */
function CashBills() {
  const { state } = useFinance();
  const c = cashNeeded(state, addDays(todayISO(), 30));
  if (!c?.need) return null;
  const known = c.have != null && haveSource(state) !== 'typed';
  const short = known && c.have < c.need;
  return (
    <a href="#/savings" className="card block p-4 space-y-2" data-testid="cash-bills">
      <div className="flex items-baseline justify-between gap-3">
        <span className="text-sm font-semibold">💵 Cash for bills</span>
        <span className="text-sm tabular-nums">{known && <><b className={short ? 'text-expense' : 'text-income'}>{fmt.currency(c.have)}</b> of </>}<b>{fmt.currency(c.need)}</b></span>
      </div>
      {known && (
        <div className="h-2.5 rounded-full bg-muted overflow-hidden" aria-hidden="true">
          <div className={`h-full rounded-full ${short ? 'bg-expense' : 'bg-income'}`} style={{ width: `${Math.max(2, Math.min(100, (c.have / c.need) * 100))}%` }} />
        </div>
      )}
      <p className="text-xs text-muted-foreground truncate">{c.bills.map((b) => b.name).join(', ')} · next 30 days</p>
    </a>
  );
}

/**
 * Charges that repeat on a schedule in your transactions but aren't tracked here yet —
 * usually subscriptions people forget about. Found locally, no AI involved.
 */
function DetectedRecurring() {
  const { state, dispatch } = useFinance();
  const dismissed = state.settings.dismissedRecurring || [];
  const found = useMemo(
    () => detectRecurring(state.transactions, state.recurringItems).filter((r) => !dismissed.includes(r.key)),
    [state.transactions, state.recurringItems, dismissed]
  );
  if (!found.length) return null;

  const yearly = found.reduce((s, r) => s + r.monthly * 12, 0);
  const track = (r) => dispatch({
    type: 'ADD_RECURRING',
    payload: {
      name: r.name,
      amount: r.amount,
      frequency: r.frequency,
      nextDate: r.nextDate,
      category: r.category === 'Other' ? 'Subscriptions' : r.category,
      type: r.category === 'Utilities' || r.category === 'Housing' ? 'bill' : 'subscription',
      color: '#A88BB0',
    },
  });
  const dismiss = (r) => dispatch({ type: 'UPDATE_SETTINGS', payload: { dismissedRecurring: [...dismissed, r.key] } });

  return (
    <div className="card needs-you p-4 space-y-3">
      <div>
        <div className="eyebrow !text-attention">Found in your transactions</div>
        <p className="text-sm text-muted-foreground mt-1">
          {found.length} payment{found.length !== 1 ? 's' : ''} that repeat{found.length === 1 ? 's' : ''} but {found.length !== 1 ? 'aren’t' : 'isn’t'} in Recurring yet, about{' '}
          <b className="text-foreground">{fmt.currency(yearly)} a year</b>. Track them to get reminders, or ignore any you’ve cancelled.
        </p>
      </div>
      <div className="divide-y divide-border">
        {found.slice(0, 6).map((r) => (
          <div key={r.key} className="flex items-center gap-3 py-2.5">
            <div className="flex-1 min-w-0">
              <div className="text-sm font-semibold text-foreground truncate">{r.name}</div>
              <div className="font-mono text-[11px] uppercase tracking-wider text-muted-foreground">
                {fmt.currency(r.amount)} {(FREQ_LABELS[r.frequency] ?? r.frequency).toLowerCase()} · seen {r.count}×
              </div>
            </div>
            <button onClick={() => track(r)} className="btn-secondary !py-1 !px-3 text-xs">Track</button>
            <button
              onClick={() => dismiss(r)}
              className="text-xs text-muted-foreground hover:text-foreground"
              aria-label={`Not recurring: ${r.name}`}
            >
              Ignore
            </button>
          </div>
        ))}
      </div>
    </div>
  );
}
