import { useState, useMemo } from 'react';
import { useFinance } from '../../context/FinanceContext.jsx';
import { Modal } from '../Shared/Modal.jsx';
import { RecurringForm } from '../Shared/RecurringForm.jsx';
import { EmptyState } from '../Shared/EmptyState.jsx';
import { fmt, daysUntil, monthlyEquivalent, FREQ_LABELS } from '../../utils/formatters.js';
import { detectRecurring } from '../../utils/insights.js';

export function SubscriptionsView() {
  const { state, dispatch } = useFinance();
  const [showForm, setShowForm] = useState(false);
  const [editing, setEditing] = useState(null);
  const [typeFilter, setTypeFilter] = useState('all');
  const [justPaid, setJustPaid] = useState({}); // tracks brief ✓ flash per item

  function handlePay(item) {
    dispatch({ type: 'MARK_RECURRING_PAID', id: item.id });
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
  const monthlyOut = state.recurringItems
    .filter((r) => r.isActive && r.type !== 'income')
    .reduce((s, r) => s + monthlyEquivalent(r.amount, r.frequency), 0);

  const monthlyIn = state.recurringItems
    .filter((r) => r.isActive && r.type === 'income')
    .reduce((s, r) => s + monthlyEquivalent(r.amount, r.frequency), 0);

  const TYPE_LABELS = { subscription: 'Subscriptions', bill: 'Bills', income: 'Recurring Income' };
  const TYPE_ICONS = { subscription: '🔄', bill: '📄', income: '💰' };
  const TYPE_ORDER = ['income', 'subscription', 'bill'];

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <h1 className="font-display text-3xl font-normal tracking-tight text-foreground">Recurring</h1>
        <button onClick={() => setShowForm(true)} className="btn-primary text-xs">+ Add</button>
      </div>

      {/* Summary */}
      <div className="grid grid-cols-3 gap-3">
        <div className="card p-3 text-center">
          <div className="text-xs text-slate-400 mb-0.5">Monthly Out</div>
          <div className="font-bold text-red-500">{fmt.currency(monthlyOut)}</div>
          <div className="text-xs text-slate-400">{fmt.currency(monthlyOut * 12)}/yr</div>
        </div>
        <div className="card p-3 text-center">
          <div className="text-xs text-slate-400 mb-0.5">Monthly In</div>
          <div className="font-bold text-emerald-600">{fmt.currency(monthlyIn)}</div>
          <div className="text-xs text-slate-400">{fmt.currency(monthlyIn * 12)}/yr</div>
        </div>
        <div className="card p-3 text-center">
          <div className="text-xs text-slate-400 mb-0.5">Net Monthly</div>
          <div className={`font-bold ${monthlyIn - monthlyOut >= 0 ? 'text-emerald-600' : 'text-slate-700'}`}>
            {fmt.currency(monthlyIn - monthlyOut)}
          </div>
        </div>
      </div>

      <DetectedRecurring />

      {/* Filter tabs */}
      <div className="flex gap-1 bg-slate-100 p-1 rounded-xl">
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
        <div className="space-y-4">
          {TYPE_ORDER.map((type) => {
            const items = grouped[type];
            if (!items?.length || (typeFilter !== 'all' && typeFilter !== type)) return null;
            const groupMonthly = items.reduce((s, r) => s + monthlyEquivalent(r.amount, r.frequency), 0);
            return (
              <div key={type}>
                <div className="flex items-center justify-between mb-2">
                  <span className="text-xs font-semibold text-slate-500 uppercase tracking-wide">
                    {TYPE_ICONS[type]} {TYPE_LABELS[type]}
                  </span>
                  <span className="text-xs text-slate-400">{fmt.currency(groupMonthly)}/mo</span>
                </div>
                <div className="card divide-y divide-slate-50">
                  {items.sort((a, b) => a.nextDate.localeCompare(b.nextDate)).map((item) => {
                    const days = daysUntil(item.nextDate);
                    const urgent = days <= 3 && type !== 'income';
                    return (
                      <div key={item.id} className="flex items-center gap-3 px-4 py-3 hover:bg-slate-50/60 group transition-colors">
                        {/* Pay / Receive checkbox */}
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

                        <div className="w-9 h-9 rounded-xl flex items-center justify-center text-sm font-bold flex-shrink-0 text-white" style={{ backgroundColor: item.color }}>
                          {item.name.slice(0, 2).toUpperCase()}
                        </div>
                        <div className="flex-1 min-w-0">
                          <div className="flex items-center gap-1.5">
                            <span className="text-sm font-medium text-slate-800 truncate">{item.name}</span>
                            {urgent && <span className="badge badge-red text-xs">Due soon!</span>}
                          </div>
                          <div className="text-xs text-slate-400">
                            {FREQ_LABELS[item.frequency]} ·{' '}
                            {type === 'income' ? `Next: ${fmt.dateShort(item.nextDate)}` : days < 0 ? 'Overdue' : days === 0 ? 'Due today' : `Due in ${days}d`}
                          </div>
                        </div>
                        <div className="text-right">
                          <div className={`text-sm font-semibold ${type === 'income' ? 'text-emerald-600' : 'text-slate-700'}`}>
                            {fmt.currency(item.amount)}
                          </div>
                          <div className="text-xs text-slate-400">{fmt.currency(monthlyEquivalent(item.amount, item.frequency))}/mo</div>
                        </div>
                        <div className="flex gap-1 opacity-100 sm:opacity-0 sm:group-hover:opacity-100 sm:focus-within:opacity-100 transition-opacity ml-1">
                          <button onClick={() => setEditing(item)} aria-label="Edit subscription" title="Edit subscription" className="p-1 text-slate-400 hover:text-blue-600 hover:bg-blue-50 rounded-lg">✏️</button>
                          <button onClick={() => { if (window.confirm('Delete?')) dispatch({ type: 'DELETE_RECURRING', id: item.id }); }} aria-label="Delete subscription" title="Delete subscription" className="p-1 text-slate-400 hover:text-red-600 hover:bg-red-50 rounded-lg">🗑️</button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {(showForm || editing) && (
        <Modal title={editing ? 'Edit Recurring Item' : 'Add Recurring Item'} onClose={() => { setShowForm(false); setEditing(null); }}>
          <RecurringForm initialValues={editing} onSave={handleSave} onCancel={() => { setShowForm(false); setEditing(null); }} />
        </Modal>
      )}
    </div>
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
          {found.length} repeating charge{found.length !== 1 ? 's' : ''} you aren't tracking, about{' '}
          <b className="text-foreground">{fmt.currency(yearly)}/yr</b>. Still using them all?
        </p>
      </div>
      <div className="divide-y divide-border">
        {found.slice(0, 6).map((r) => (
          <div key={r.key} className="flex items-center gap-3 py-2.5">
            <div className="flex-1 min-w-0">
              <div className="text-sm font-semibold text-foreground truncate">{r.name}</div>
              <div className="font-mono text-[10px] uppercase tracking-wider text-muted-foreground">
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
