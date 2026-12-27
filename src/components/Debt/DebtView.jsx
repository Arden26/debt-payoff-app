import { lazy, Suspense, useMemo, useState } from 'react';
import { useFinance } from '../../context/FinanceContext.jsx';
import { PayLink } from '../Shared/PayLink.jsx';
import { DebtForm } from '../DebtForm.jsx';
import { DebtList } from '../DebtList.jsx';
import { IncomeSettings } from '../IncomeSettings.jsx';
import { StrategyPanel } from '../StrategyPanel.jsx';
import { TimelineTable } from '../TimelineTable.jsx';
import { Summary } from '../Summary.jsx';
import { ExportButtons } from '../ExportButtons.jsx';
import { simulatePayoff, formatCurrency } from '../../utils/debtCalc.js';
import { Modal } from '../Shared/Modal.jsx';
import { DebtSuggestions } from '../Bank/DebtSuggestions.jsx';
import { isTrackedKlarna, klarnaFormValues, klarnaFormResult } from '../../utils/klarna.js';
import { PageHeader, CardHead } from '../ui/layout.jsx';
import { DebtTools } from '../Freedom/DebtTools.jsx';
import { SectionTabs } from '../ux/SectionTabs.jsx';
import { Collapsible } from '../ux/Collapsible.jsx';
import { useUndo } from '../../hooks/useUndo.js';
import { todayISO } from '../../utils/formatters.js';
import { debtBudget } from '../../utils/insights.js';

// The chart library is large and only this page draws charts, so it loads with them.
const PayoffChart = lazy(() => import('../PayoffChart.jsx').then((m) => ({ default: m.PayoffChart })));
const ProgressCard = lazy(() => import('./ProgressCard.jsx').then((m) => ({ default: m.ProgressCard })));

const TABS = [
  { id: 'chart', label: 'Chart' },
  { id: 'timeline', label: 'Timeline' },
  { id: 'payoff-order', label: 'Payoff Order' },
];

/** `header`: a style's own page top, given a function that opens the add-debt form. */
export function DebtView({ header } = {}) {
  const { state, dispatch } = useFinance();
  const remove = useUndo();
  const [showForm, setShowForm] = useState(false);
  const [editingDebt, setEditingDebt] = useState(null);
  const [payingDebt, setPayingDebt] = useState(null);
  const [activeTab, setActiveTab] = useState('chart');

  const income = state.settings;
  const strategy = state.settings.debtStrategy;
  const debts = state.debts;

  const setIncome = (updater) => {
    const next = typeof updater === 'function' ? updater(income) : updater;
    dispatch({ type: 'UPDATE_SETTINGS', payload: next });
  };

  const setStrategy = (s) => dispatch({ type: 'UPDATE_SETTINGS', payload: { debtStrategy: s } });

  // Minimums + extra payment: what actually goes to debts each month (not total income).
  const monthlyBudget = debtBudget(income, debts);
  const results = debts.length > 0 && monthlyBudget > 0
    ? simulatePayoff(debts, monthlyBudget, strategy)
    : null;

  const handleAddDebt = (data) => {
    dispatch({ type: 'ADD_DEBT', payload: data });
    setShowForm(false);
  };

  // A tracked Klarna debt opens showing its real schedule (every 2 weeks); saving without
  // touching it keeps it automatic (utils/klarna.js).
  const editShown = useMemo(() => (editingDebt ? klarnaFormValues(editingDebt, state.transactions) : null), [editingDebt, state.transactions]);
  const editNote = editingDebt && isTrackedKlarna(editingDebt)
    ? (editingDebt.scheduleSet || editingDebt.klarnaBase
      ? 'Klarna charges still come off this balance. Your own balance and schedule are kept.'
      : 'Worked out from your Klarna charges. Change anything here and your values are kept.')
    : null;
  const handleUpdateDebt = (data) => {
    dispatch({ type: 'UPDATE_DEBT', payload: klarnaFormResult(editingDebt, editShown, data) });
    setEditingDebt(null);
  };

  const totalBalance = debts.reduce((s, d) => s + parseFloat(d.balance || 0), 0);
  const editExtra = (amount) => dispatch({
    type: 'UPDATE_SETTINGS',
    payload: { extraDebtPayment: (parseFloat(income.extraDebtPayment) || 0) + amount },
  });

  return (
    <div className="space-y-6">
      {header ? header(() => { setShowForm(true); setEditingDebt(null); }) : <PageHeader
        title="Debt payoff"
        subtitle={debts.length ? `${debts.length} debt${debts.length !== 1 ? 's' : ''} · ${formatCurrency(totalBalance)} to go` : 'Plan the fastest, cheapest way out of debt.'}
        actions={<button onClick={() => { setShowForm(true); setEditingDebt(null); }} className="btn-primary text-xs">+ Add debt</button>}
      />}

      <SectionTabs page="debt" label="Debt sections" sections={[
        { id: 'debts', label: 'Debts', content: (
          <div className="grid gap-4 md:gap-5 lg:grid-cols-2 items-start">
            <section className="card p-4 md:p-5 min-w-0">
              <div className="flex items-center justify-between gap-3 mb-3">
                <CardHead title="Your debts" />
                {debts.length > 0 && <button type="button" onClick={() => { setShowForm(true); setEditingDebt(null); }} className="btn-secondary text-xs">+ Add debt</button>}
              </div>
              <DebtSuggestions />
              <DebtList
                debts={debts}
                onEdit={(d) => { setEditingDebt(d); setShowForm(false); }}
                onDelete={(id) => remove({ type: 'DELETE_DEBT', id }, `${debts.find((d) => d.id === id)?.name || 'Debt'} deleted`)}
                onPay={(d) => setPayingDebt(d)}
              />
              {debts.length === 0 && !showForm && (
                <button onClick={() => setShowForm(true)} className="w-full mt-1 p-4 border-2 border-dashed border-border rounded-xl text-muted-foreground text-sm hover:border-primary/50 hover:text-foreground transition-colors">
                  + Add your first debt
                </button>
              )}
            </section>

            <Collapsible title="What you put toward debt" defaultOpen={monthlyBudget <= 0}
              value={monthlyBudget > 0 ? `${formatCurrency(monthlyBudget)} a month` : 'Not set yet'}>
              <IncomeSettings income={income} onChange={setIncome} debts={debts} strategy={strategy} />
            </Collapsible>
          </div>
        ) },
        { id: 'progress', label: 'Progress', content: results ? (
          <>
            <Summary results={results} monthlyBudget={monthlyBudget} totalDebt={totalBalance} />
            <Suspense fallback={null}><ProgressCard /></Suspense>
            <section className="card p-4 md:p-5 min-w-0" data-testid="payoff-chart">
              <CardHead title="Month by month" className="mb-3" />
              <div className="flex items-center gap-1 pb-3 border-b border-border flex-wrap">
                {TABS.map((tab) => (
                  <button key={tab.id} onClick={() => setActiveTab(tab.id)} className={`tab ${activeTab === tab.id ? 'tab-active' : 'tab-inactive'}`}>
                    {tab.label}
                  </button>
                ))}
                <div className="ml-auto">
                  <ExportButtons results={results} debts={debts} income={income} strategy={strategy} />
                </div>
              </div>
              <div className="pt-4 overflow-x-auto">
                {activeTab === 'chart' && <Suspense fallback={<div className="h-64" />}><PayoffChart results={results} debts={debts} /></Suspense>}
                {activeTab === 'timeline' && <TimelineTable results={results} debts={debts} />}
                {activeTab === 'payoff-order' && <PayoffOrderPanel results={results} debts={debts} />}
              </div>
            </section>
          </>
        ) : (
          <div className="card p-10 md:p-12 flex flex-col items-center text-center gap-3">
            <span className="text-4xl">💳</span>
            <h3 className="font-display text-xl text-foreground">No payoff date yet</h3>
            <p className="text-sm text-muted-foreground max-w-xs">Add a debt and what you can pay each month.</p>
          </div>
        ) },
        { id: 'strategy', label: 'Pay it faster', content: (
          <>
            {/* A windfall what-if, card utilization and the lower-rate finder. */}
            <section className="debt-strategy card p-4 md:p-5 min-w-0">
              <CardHead title="Strategy" className="mb-3" />
              <StrategyPanel
                strategy={strategy}
                onChange={setStrategy}
                debts={debts}
                monthlyBudget={monthlyBudget}
                onMoveDebt={(id, dir) => dispatch({ type: 'MOVE_DEBT', id, dir })}
                onAddExtra={editExtra}
              />
            </section>
            <DebtTools />
          </>
        ) },
      ]} />

      {showForm && (
        <Modal title="Add Debt" onClose={() => setShowForm(false)}>
          <DebtForm onSave={handleAddDebt} onCancel={() => setShowForm(false)} />
        </Modal>
      )}
      {editingDebt && (
        <Modal title="Edit Debt" onClose={() => setEditingDebt(null)}>
          <DebtForm initialValues={editShown} onSave={handleUpdateDebt} onCancel={() => setEditingDebt(null)} isEditing note={editNote} />
        </Modal>
      )}
      {payingDebt && (
        <Modal title={`Pay — ${payingDebt.name}`} onClose={() => setPayingDebt(null)}>
          <DebtPaymentForm
            debt={payingDebt}
            onSave={(amount, date, notes) => {
              dispatch({ type: 'MAKE_DEBT_PAYMENT', debtId: payingDebt.id, debtName: payingDebt.name, amount, date, notes });
              setPayingDebt(null);
            }}
            onCancel={() => setPayingDebt(null)}
          />
        </Modal>
      )}
    </div>
  );
}

function DebtPaymentForm({ debt, onSave, onCancel }) {
  const balance = parseFloat(debt.balance || 0);
  const [amount, setAmount] = useState(String(debt.minPayment || ''));
  const [date, setDate] = useState(todayISO());
  const [notes, setNotes] = useState('');
  const [error, setError] = useState('');

  const paid = parseFloat(debt.originalBalance || debt.balance || 0) - balance;
  const paidPct = (debt.originalBalance || balance) > 0
    ? Math.min(100, (paid / (debt.originalBalance || balance)) * 100)
    : 0;

  const handleSubmit = (e) => {
    e.preventDefault();
    const val = parseFloat(amount);
    if (isNaN(val) || val <= 0) { setError('Enter a valid amount'); return; }
    if (val > balance) { setError(`Amount exceeds remaining balance of $${balance.toFixed(2)}`); return; }
    onSave(val, date, notes);
  };

  return (
    <form onSubmit={handleSubmit} className="space-y-4">
      <PayLink debtId={debt.id} name={debt.name} label="Pay on their website" className="text-primary" />

      {/* Remaining balance info */}
      <div className="bg-slate-50 rounded-xl p-3 space-y-2">
        <div className="flex justify-between text-sm">
          <span className="text-slate-500">Remaining balance</span>
          <span className="font-semibold text-slate-800">${balance.toLocaleString('en-US', { minimumFractionDigits: 2 })}</span>
        </div>
        {paidPct > 0 && (
          <>
            <div className="h-2 bg-slate-200 rounded-full overflow-hidden">
              <div className="h-full bg-emerald-500 rounded-full transition-all" style={{ width: `${paidPct}%` }} />
            </div>
            <p className="text-xs text-slate-400 text-right">{paidPct.toFixed(1)}% paid off so far</p>
          </>
        )}
      </div>

      {/* Quick amount buttons */}
      <div>
        <label className="label" htmlFor="pay-amount">Payment Amount ($)</label>
        <div className="flex gap-2 mb-2">
          {[debt.minPayment, debt.minPayment * 2, balance].filter(Boolean).map((v, i) => (
            <button
              key={i}
              type="button"
              onClick={() => { setAmount(String(v.toFixed(2))); setError(''); }}
              className="flex-1 py-1.5 text-xs rounded-lg bg-slate-100 text-slate-600 hover:bg-blue-50 hover:text-blue-700 transition-colors font-medium"
            >
              {i === 0 ? 'Min' : i === 1 ? '2× Min' : 'Full'}<br />
              <span className="font-normal">${v.toFixed(0)}</span>
            </button>
          ))}
        </div>
        <input
          id="pay-amount"
          className={`input ${error ? 'border-red-400' : ''}`}
          type="number"
          inputMode="decimal"
          min="0.01"
          max={balance}
          step="0.01"
          placeholder={String(debt.minPayment || '')}
          value={amount}
          onChange={(e) => { setAmount(e.target.value); setError(''); }}
          autoFocus
        />
        {error && <p className="text-xs text-red-500 mt-0.5">{error}</p>}
      </div>

      <div>
        <label className="label" htmlFor="pay-payment-date">Payment Date</label>
        <input id="pay-payment-date" className="input" type="date" value={date} onChange={(e) => setDate(e.target.value)} />
      </div>

      <div>
        <label className="label" htmlFor="pay-notes-optional">Notes (optional)</label>
        <input id="pay-notes-optional" className="input" placeholder="e.g. March payment, extra principal…" value={notes} onChange={(e) => setNotes(e.target.value)} />
      </div>

      <div className="flex gap-2 pt-1">
        <button type="submit" className="btn-primary flex-1">Record Payment</button>
        <button type="button" onClick={onCancel} className="btn-secondary">Cancel</button>
      </div>
    </form>
  );
}


function PayoffOrderPanel({ results, debts }) {
  const debtMap = Object.fromEntries(debts.map((d) => [d.id, d]));
  return (
    <div className="space-y-3 animate-fade-in">
      {results.debtPayoffOrder.map((item, i) => {
        const debt = debtMap[item.id];
        return (
          <div key={item.id} className="flex items-center gap-3 p-3 bg-slate-50 rounded-xl">
            <div className="w-7 h-7 rounded-full bg-blue-600 text-white text-xs font-bold flex items-center justify-center flex-shrink-0">{i + 1}</div>
            <div className="flex-1 min-w-0">
              <div className="font-medium text-slate-800 truncate">{item.name}</div>
              <div className="text-xs text-slate-400">Paid off {item.date} · Month {item.month}</div>
            </div>
            <div className="text-right text-sm">
              <div className="font-medium text-slate-700">${item.totalInterest.toLocaleString()} interest</div>
              {debt && <div className="text-xs text-slate-400">{debt.apr}% APR</div>}
            </div>
          </div>
        );
      })}
    </div>
  );
}
