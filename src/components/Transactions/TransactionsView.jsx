import { useState, useMemo } from 'react';
import { useFinance } from '../../context/FinanceContext.jsx';
import { RowActions, SwipeRow } from '../ux/RowActions.jsx';
import { useUndo } from '../../hooks/useUndo.js';
import { Modal } from '../Shared/Modal.jsx';
import { TransactionForm } from '../Shared/TransactionForm.jsx';
import { offerSplit } from '../Split/Paycheck.jsx';
import { CSVImport } from './CSVImport.jsx';
import { EmptyState } from '../Shared/EmptyState.jsx';
import { PageHeader, StatTile, MonthStepper } from '../ui/layout.jsx';
import { ReviewPanel } from './ReviewPanel.jsx';
import { findDuplicates } from '../../utils/cleanup.js';
import { spendingTotals, spendingNote, asksIfPast } from '../../utils/spending.js';
import { findSameMoney, incomeStatus, notCountedText } from '../../utils/incomeSource.js';
import { findCategoryFixes, REVIEW_DAYS } from '../../utils/categorySuggest.js';
import { addDays, toISODate } from '../../utils/formatters.js';
import { cn } from '../../lib/utils.js';
import { fmt, monthISO } from '../../utils/formatters.js';
import { getCategoryConfig, EXPENSE_CATEGORIES, INCOME_CATEGORIES } from '../../utils/categoryConfig.js';
import { accountsById, bankSummary, bankDetailRows, bankSearchText } from '../../utils/bankDetails.js';
import { ChevronDown } from 'lucide-react';

const ALL_CATS = ['All', ...EXPENSE_CATEGORIES.map((c) => c.name), ...INCOME_CATEGORIES.map((c) => c.name).filter((n) => n !== 'Other')];

export function TransactionsView() {
  const { state, dispatch } = useFinance();
  const [showForm, setShowForm] = useState(false);
  // 'list' | 'review'. Today's "Needs you" can ask to open straight on the review tab.
  const [view, setView] = useState(() => {
    try {
      const wanted = sessionStorage.getItem('financeos_activity_view');
      sessionStorage.removeItem('financeos_activity_view');
      return wanted === 'review' ? 'review' : 'list';
    } catch { return 'list'; }
  });
  const duplicates = useMemo(
    () => findDuplicates(state.transactions, state.settings.keptDuplicates),
    [state.transactions, state.settings.keptDuplicates]
  );
  const categoryFixes = useMemo(
    () => findCategoryFixes(state.transactions, { debts: state.debts, since: addDays(toISODate(new Date()), -REVIEW_DAYS) }),
    [state.transactions, state.debts]
  );
  // Bank deposits that look like cash already logged (Main income: Both). A pair the general
  // duplicate check already shows isn't shown twice.
  const sameMoney = useMemo(() => {
    const inDuplicates = new Set(duplicates.flatMap((g) => g.items.map((t) => t.id)));
    return findSameMoney(state.transactions, state.settings).filter((p) => !inDuplicates.has(p.bank.id));
  }, [state.transactions, state.settings, duplicates]);
  const flagged = useMemo(
    () => new Set(findSameMoney(state.transactions, state.settings).map((p) => p.bank.id)),
    [state.transactions, state.settings]
  );
  const past = useMemo(() => state.transactions.filter(asksIfPast), [state.transactions]);
  const reviewCount = past.length + (state.bankInbox?.length || 0) + duplicates.length + categoryFixes.length + sameMoney.length;
  const [showImport, setShowImport] = useState(false);
  const [showFilters, setShowFilters] = useState(false);
  const [editing, setEditing] = useState(null);
  const [openId, setOpenId] = useState(null); // transaction whose bank details are showing
  const accounts = useMemo(() => accountsById(state.bankLinks), [state.bankLinks]);
  const [filter, setFilter] = useState({ month: monthISO(new Date()), type: 'all', category: 'All', search: '' });

  const activeFilters = (filter.type !== 'all' ? 1 : 0) + (filter.category !== 'All' ? 1 : 0);

  // Navigate months
  const changeMonth = (dir) => {
    const [y, m] = filter.month.split('-').map(Number);
    const d = new Date(y, m - 1 + dir, 1);
    setFilter((f) => ({ ...f, month: monthISO(d) }));
  };

  const filtered = useMemo(() => {
    return state.transactions.filter((t) => {
      if (!t.date?.startsWith(filter.month)) return false;
      if (filter.type !== 'all' && t.type !== filter.type) return false;
      if (filter.category !== 'All' && t.category !== filter.category) return false;
      if (filter.search) {
        const q = filter.search.toLowerCase();
        if (!t.name.toLowerCase().includes(q) && !bankSearchText(t).includes(q)) return false;
      }
      return true;
    }).sort((a, b) => b.date.localeCompare(a.date));
  }, [state.transactions, filter]);

  const totalIncome = filtered.filter((t) => incomeStatus(t, state.settings, flagged).counted).reduce((s, t) => s + t.amount, 0);
  const totals = spendingTotals(filtered);
  const totalExpenses = totals.spent;

  const handleSave = (data) => {
    if (data.id) {
      dispatch({ type: 'UPDATE_TRANSACTION', payload: data });
    } else {
      dispatch({ type: 'ADD_TRANSACTION', payload: data });
      if (data.type === 'income') offerSplit(Number(data.amount));
    }
    setShowForm(false);
    setEditing(null);
  };

  const remove = useUndo();
  const handleDelete = (id) => remove({ type: 'DELETE_TRANSACTION', id }, 'Transaction deleted');

  // Group by date
  const grouped = useMemo(() => {
    const map = {};
    filtered.forEach((t) => {
      if (!map[t.date]) map[t.date] = [];
      map[t.date].push(t);
    });
    return Object.entries(map).sort((a, b) => b[0].localeCompare(a[0]));
  }, [filtered]);

  return (
    <div className="space-y-6">
      <PageHeader
        title="Activity"
        actions={
          <>
            <MonthStepper label={fmt.monthYear(filter.month + '-01')} onPrev={() => changeMonth(-1)} onNext={() => changeMonth(1)} />
            <button onClick={() => setShowImport(true)} className="btn-secondary text-xs">⬆ Import CSV</button>
          </>
        }
      />

      <div role="tablist" aria-label="Activity view" className="seg inline-flex rounded-full border border-border bg-card/60 p-1 gap-1">
        {[['list', 'Transactions'], ['review', 'To review']].map(([id, label]) => (
          <button
            key={id}
            role="tab"
            aria-selected={view === id}
            onClick={() => setView(id)}
            className={cn(
              'seg-item flex items-center gap-1.5 rounded-full px-3.5 py-1.5 text-sm transition-colors',
              view === id ? 'bg-primary text-primary-foreground font-semibold' : 'text-muted-foreground hover:text-foreground'
            )}
          >
            {label}
            {id === 'review' && reviewCount > 0 && (
              <span className={cn('min-w-[18px] h-[18px] px-1 rounded-full text-[11px] font-bold flex items-center justify-center',
                view === id ? 'bg-primary-foreground/20' : 'bg-attention text-background')}>
                {reviewCount}
              </span>
            )}
          </button>
        ))}
      </div>

      {view === 'review' ? <div className="max-w-3xl"><ReviewPanel past={past} duplicates={duplicates} categoryFixes={categoryFixes} sameMoney={sameMoney} /></div> : (
      <>
      {/* Wide screens: totals and filters stay pinned on the left while the list scrolls. */}
      <div className="grid gap-6 xl:grid-cols-[300px_minmax(0,1fr)] xl:items-start">
      <aside className="space-y-4 xl:sticky xl:top-6">
      <div className="grid grid-cols-3 xl:grid-cols-1 gap-3">
        <StatTile label="Income" value={fmt.currency(totalIncome)} tone="income" colorValue />
        <StatTile label="Spent" value={fmt.currency(totalExpenses)} tone="expense" />
        <StatTile label="Net" value={fmt.currency(totalIncome - totalExpenses - totals.saved)} tone={totalIncome - totalExpenses - totals.saved >= 0 ? 'income' : 'destructive'} colorValue />
      </div>
      {spendingNote(totals) && <p className="text-xs text-muted-foreground">{spendingNote(totals)}</p>}

      {/* Filters: search always, the two dropdowns tucked behind one button on a phone. */}
      <div className="space-y-2">
        <div className="flex gap-2">
          <input
            className="input flex-1 min-w-0 text-sm py-1.5"
            placeholder="Search…"
            aria-label="Search transactions"
            value={filter.search}
            onChange={(e) => setFilter((f) => ({ ...f, search: e.target.value }))}
          />
          <button type="button" className="btn-secondary text-xs xl:hidden min-h-[40px] shrink-0" aria-expanded={showFilters} onClick={() => setShowFilters((v) => !v)}>
            Filters{activeFilters > 0 && <span className="ml-1.5 inline-flex min-w-[18px] h-[18px] px-1 items-center justify-center rounded-full bg-primary text-primary-foreground text-[11px] font-bold">{activeFilters}</span>}
          </button>
        </div>
        <div className={cn('gap-2 flex-wrap xl:flex-col xl:flex', showFilters ? 'flex' : 'hidden')}>
          <select className="input w-auto xl:w-full text-sm py-1.5" aria-label="Type" value={filter.type} onChange={(e) => setFilter((f) => ({ ...f, type: e.target.value }))}>
            <option value="all">Income and expenses</option>
            <option value="income">Income</option>
            <option value="expense">Expenses</option>
          </select>
          <select className="input w-auto xl:w-full text-sm py-1.5" aria-label="Category" value={filter.category} onChange={(e) => setFilter((f) => ({ ...f, category: e.target.value }))}>
            {ALL_CATS.map((c) => <option key={c} value={c}>{c === 'All' ? 'All categories' : c}</option>)}
          </select>
        </div>
      </div>

      </aside>

      <div className="min-w-0">
      {/* Transaction list */}
      {grouped.length === 0 ? (
        <EmptyState
          icon="↕️"
          title="No transactions"
          description="Add income or expenses to start tracking your cash flow."
          action={<button onClick={() => setShowForm(true)} className="btn-primary">+ Add Transaction</button>}
        />
      ) : (
        <div className="space-y-4">
          {grouped.map(([date, txs]) => (
            <div key={date}>
              <div className="eyebrow mb-2 px-1">{fmt.date(date)}</div>
              <div className="card tx-group divide-y divide-slate-50">
                {txs.map((t) => {
                  const cat = getCategoryConfig(t.category, t.type);
                  const extra = bankSummary(t, accounts);
                  const details = bankDetailRows(t, accounts);
                  const open = openId === t.id && details.length > 0;
                  const status = t.type === 'income' ? incomeStatus(t, state.settings, flagged) : null;
                  const subtitle = [
                    status && !status.counted ? notCountedText(status.reason, state.settings) : null,
                    t.pending ? 'Pending' : null,
                    t.category,
                    ...(extra.length ? extra : t.bankTxnId ? ['from bank'] : []),
                    t.notes,
                  ].filter(Boolean).join(' · ');
                  return (
                    <div key={t.id}>
                    <SwipeRow onEdit={() => setEditing(t)} onDelete={() => handleDelete(t.id)}>
                    <div className="flex items-center gap-3 px-4 py-3 hover:bg-slate-50/60 group transition-colors">
                      <div className="icon-badge w-9 h-9 rounded-xl flex items-center justify-center text-lg flex-shrink-0" style={{ backgroundColor: cat.color + '20' }}>
                        {cat.icon}
                      </div>
                      {details.length > 0 ? (
                        <button
                          type="button"
                          onClick={() => setOpenId(open ? null : t.id)}
                          aria-expanded={open}
                          title={open ? 'Hide bank details' : 'Show bank details'}
                          className="flex-1 min-w-0 text-left"
                        >
                          <div className="text-sm font-medium text-slate-800 truncate flex items-center gap-1">
                            <span className="truncate">{t.name}</span>
                            <ChevronDown className={cn('w-3.5 h-3.5 shrink-0 text-slate-400 transition-transform', open && 'rotate-180')} aria-hidden />
                          </div>
                          <div className="text-xs text-slate-400 truncate">{subtitle}</div>
                        </button>
                      ) : (
                        <div className="flex-1 min-w-0">
                          <div className="text-sm font-medium text-slate-800 truncate">{t.name}</div>
                          <div className="text-xs text-slate-400 truncate">{subtitle}</div>
                        </div>
                      )}
                      <span className={cn('text-sm font-semibold', t.type === 'income' ? 'amt-in text-emerald-600' : 'amt-out text-slate-700', status && !status.counted && 'line-through opacity-60')}>
                        {t.type === 'income' ? '+' : '−'}{fmt.currency(t.amount)}
                      </span>
                      <RowActions what="transaction" onEdit={() => setEditing(t)} onDelete={() => handleDelete(t.id)} className="ml-1 sr-only can-hover:not-sr-only" />
                    </div>
                    </SwipeRow>
                    {open && <BankDetailsList rows={details} className="px-4 pb-3 sm:pl-16" />}
                    </div>
                  );
                })}
              </div>
            </div>
          ))}
        </div>
      )}

      </div>
      </div>
      </>
      )}

      {(showForm || editing) && (
        <Modal title={editing ? 'Edit Transaction' : 'Add Transaction'} onClose={() => { setShowForm(false); setEditing(null); }}>
          {editing && bankDetailRows(editing, accounts).length > 0 && (
            <div className="mb-4 rounded-xl bg-muted/50 p-3">
              <div className="eyebrow mb-2">From your bank</div>
              <BankDetailsList rows={bankDetailRows(editing, accounts)} />
            </div>
          )}
          <TransactionForm initialValues={editing} onSave={handleSave} onCancel={() => { setShowForm(false); setEditing(null); }} />
        </Modal>
      )}
      {showImport && (
        <Modal title="Import CSV" size="lg" onClose={() => setShowImport(false)}>
          <CSVImport onClose={() => setShowImport(false)} />
        </Modal>
      )}
    </div>
  );
}

/** What the bank sent beyond name and amount, as a small label/value list. */
function BankDetailsList({ rows, className }) {
  return (
    <dl className={cn('grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1 text-xs', className)}>
      {rows.map(([label, value]) => (
        <div key={label} className="contents">
          <dt className="text-muted-foreground">{label}</dt>
          <dd className="text-foreground break-words">{value}</dd>
        </div>
      ))}
    </dl>
  );
}
