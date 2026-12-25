import { useEffect, useRef, useState } from 'react';
import { formatCurrency, formatCurrencyExact, DEBT_COLORS, hasPromo, promoPlan } from '../utils/debtCalc.js';
import { parseKlarnaKey } from '../utils/klarna.js';

const shortDate = (iso) => new Date(`${iso}T00:00:00`).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });

/** "22.99%", or "0% until May 15, 2027" while a promo rate lasts. */
function aprLabel(debt) {
  const plan = promoPlan(debt);
  if (plan) return `${plan.promoApr}% until ${shortDate(plan.end)}`;
  return `${debt.apr}%`;
}
import { useFinance } from '../context/FinanceContext.jsx';
import { BillActions, BillSheet } from './Shared/BillActions.jsx';
import { useAgents } from '../lib/agents.js';
import { debtPaidStats } from '../utils/debtLink.js';
import { FREQ_LABELS, fmt } from '../utils/formatters.js';
import { billPays, billDebtIds, billShareFor } from '../utils/billDebts.js';

/** "min $150/mo", never more than what's left; pay-in-4 Klarna as its instalment. */
function minLabel(debt, balance) {
  const k = parseKlarnaKey(debt.klarnaKey);
  if (k && debt.klarnaCadence === 'biweekly' && !debt.scheduleSet) {
    const left = Math.round(balance / k.amount);
    return `${formatCurrencyExact(k.amount)} every 2 weeks${left > 0 ? ` · ${left} of 4 left` : ''}`;
  }
  const min = Math.min(parseFloat(debt.minPayment) || 0, balance);
  return `min ${formatCurrency(min)}/mo`;
}

export function DebtList({ debts, onEdit, onDelete, onPay }) {
  const { state } = useFinance();
  const [celebrating, setCelebrating] = useState(null);
  const agents = useAgents();
  const [sheet, setSheet] = useState(null);
  const prevPaidOffIds = useRef(null); // null until the first run has recorded a baseline

  // Fire a brief celebration the moment a debt's balance hits zero — makes
  // the milestone feel earned instead of just a silent progress-bar flip.
  // The null-check on mount matters: without it, re-opening the app with a
  // debt already at $0 from a prior session would "celebrate" on load.
  useEffect(() => {
    const currentlyPaidOff = new Set(
      debts.filter((d) => parseFloat(d.balance || 0) === 0).map((d) => d.id)
    );

    if (prevPaidOffIds.current === null) {
      prevPaidOffIds.current = currentlyPaidOff;
      return;
    }

    const newlyPaidOff = debts.find(
      (d) => currentlyPaidOff.has(d.id) && !prevPaidOffIds.current.has(d.id)
    );
    prevPaidOffIds.current = currentlyPaidOff;

    if (newlyPaidOff) {
      setCelebrating(newlyPaidOff.name);
      const t = setTimeout(() => setCelebrating(null), 3200);
      return () => clearTimeout(t);
    }
  }, [debts]);

  if (debts.length === 0) return null;

  const totalBalance = debts.reduce((s, d) => s + parseFloat(d.balance || 0), 0);

  return (
    <div className="space-y-2 relative">
      <BillSheet sheet={sheet} agents={agents} onOpen={setSheet} onClose={() => setSheet(null)} />
      {celebrating && <PayoffCelebration name={celebrating} onDone={() => setCelebrating(null)} />}
      {debts.map((debt, i) => {
        const balance = parseFloat(debt.balance || 0);
        const original = parseFloat(debt.originalBalance || debt.balance || balance);
        const paid = Math.max(0, original - balance);
        const paidPct = original > 0 ? Math.min(100, (paid / original) * 100) : 0;
        const color = DEBT_COLORS[i % DEBT_COLORS.length];
        const isFullyPaid = balance === 0;
        // Payments linked to this debt (Pay button, Activity, bank, recurring).
        const stats = debtPaidStats(debt, state.transactions);
        // Paid by a recurring payment: its schedule and amount are this debt's (utils/recurringLink.js).
        const bill = state.recurringItems.find((r) => r.isActive && billPays(r, debt.id));
        const share = bill && billDebtIds(bill).length > 1 ? billShareFor(bill, state.debts, debt.id) : null;

        return (
          <div key={debt.id} className="debt-item group !items-start">
            {/* Color dot */}
            <div className="w-3 h-3 rounded-full flex-shrink-0 mt-1" style={{ backgroundColor: color }} />

            {/* Info */}
            <div className="flex-1 min-w-0">
              <div className="flex items-center gap-2">
                <span className="text-sm font-medium text-slate-800 truncate">{debt.name}</span>
                {isFullyPaid
                  ? <span className="text-xs text-emerald-600 font-semibold flex-shrink-0">Paid off!</span>
                  : <span className="text-xs text-red-500 font-medium flex-shrink-0">{aprLabel(debt)}</span>
                }
              </div>
              {bill && !isFullyPaid && (
                <div className="text-xs text-slate-400">
                  Paid by {bill.name} · {share != null ? `${formatCurrency(share)} of ${formatCurrency(bill.amount)}` : formatCurrency(bill.amount)} {(FREQ_LABELS[bill.frequency] ?? 'Monthly').toLowerCase()}, next {fmt.dateShort(bill.nextDate)}
                </div>
              )}
              {debt.fromRecurringId && (
                <div className="text-xs text-slate-400 truncate">
                  Missed {state.recurringItems.find((r) => r.id === debt.fromRecurringId)?.name ?? 'bill'} payments · no interest
                </div>
              )}

              {/* Progress bar — paid vs original */}
              <div className="mt-1 h-1.5 bg-slate-100 rounded-full overflow-hidden">
                <div
                  className="h-full rounded-full transition-all duration-500"
                  style={{
                    width: `${paidPct}%`,
                    backgroundColor: isFullyPaid ? 'rgb(var(--income))' : color,
                  }}
                />
              </div>

              {!isFullyPaid && <BillActions debtId={debt.id} name={debt.name} canAsk={Boolean(agents)} onOpen={setSheet} className="mt-1.5 text-primary" />}

              <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-xs text-slate-400 mt-1">
                <span className="whitespace-nowrap">
                  {isFullyPaid
                    ? <span className="text-emerald-600 font-medium">Fully paid!</span>
                    : <>{formatCurrency(balance)} remaining</>
                  }
                </span>
                <span className="whitespace-nowrap">
                  {paidPct > 0 && !isFullyPaid && `${paidPct.toFixed(0)}% paid · `}
                  {!isFullyPaid && minLabel(debt, balance)}
                  {!isFullyPaid && debt.dueDay && !bill && ` · due ${ordinal(debt.dueDay)}`}
                </span>
                {!isFullyPaid && hasPromo(debt) && (() => {
                  const plan = promoPlan(debt);
                  if (!plan) return null;
                  return (
                    <span className={`basis-full ${plan.endingSoon ? 'text-attention font-medium' : ''}`}>
                      Then {plan.regularApr}% APR. Pay {formatCurrency(Math.ceil(plan.perMonth))}/mo to clear it before the promo ends
                      {plan.months === 1 ? ' this month' : ` (${plan.months} payments left)`}.
                    </span>
                  );
                })()}
                {(stats.total > 0 || !isFullyPaid) && (
                  <span className="basis-full">
                    <span className={stats.minMet ? 'text-emerald-600 font-medium' : ''}>
                      Paid {formatCurrency(stats.month)} this month{stats.minMet ? ' ✓' : ''}
                    </span>
                    {stats.total > stats.month && ` · ${formatCurrency(stats.total)} logged in total`}
                  </span>
                )}

            {/* Actions — min 44px hit area per touch-target guidelines, even
                though the icon itself stays small/compact visually. */}
            <div className="flex gap-0.5 ml-auto -mr-2 -my-2 can-hover:opacity-0 can-hover:group-hover:opacity-100 can-hover:focus-within:opacity-100 transition-opacity flex-shrink-0">
              {!isFullyPaid && (
                <button
                  onClick={() => onPay(debt)}
                  className="min-w-[40px] min-h-[40px] flex items-center justify-center text-slate-400 hover:text-emerald-600 hover:bg-emerald-50 rounded-lg transition-colors"
                  title="Make a payment"
                >
                  <PayIcon />
                </button>
              )}
              <button
                onClick={() => onEdit(debt)}
                className="min-w-[40px] min-h-[40px] flex items-center justify-center text-slate-400 hover:text-blue-600 hover:bg-blue-50 rounded-lg transition-colors"
                title="Edit"
              >
                <PencilIcon />
              </button>
              <button
                onClick={() => onDelete(debt.id)}
                className="min-w-[40px] min-h-[40px] flex items-center justify-center text-slate-400 hover:text-red-600 hover:bg-red-50 rounded-lg transition-colors"
                title="Delete"
              >
                <TrashIcon />
              </button>
            </div>
              </div>
            </div>
          </div>
        );
      })}

      {/* Total */}
      <div className="flex justify-between text-xs font-medium text-slate-500 px-1 pt-1 border-t border-slate-100">
        <span>{debts.length} debt{debts.length !== 1 ? 's' : ''}</span>
        <span>Remaining: {formatCurrency(totalBalance)}</span>
      </div>
    </div>
  );
}

function ordinal(n) {
  const s = ['th', 'st', 'nd', 'rd'];
  const v = n % 100;
  return n + (s[(v - 20) % 10] || s[v] || s[0]);
}

function PayoffCelebration({ name, onDone }) {
  // Dependency-free celebration: a toast plus a handful of CSS-animated
  // confetti pieces, no canvas/library needed for something this small.
  const pieces = Array.from({ length: 24 }, (_, i) => i);
  const colors = ['#97AC83', '#ECAE84', '#D9A852', '#E0875F', '#C2A3C6'];

  return (
    <div className="fixed inset-x-0 top-0 z-[60] pointer-events-none flex justify-center overflow-hidden" style={{ height: '100vh' }}>
      {pieces.map((i) => {
        const left = 5 + Math.random() * 90;
        const delay = Math.random() * 0.4;
        const duration = 1.8 + Math.random() * 1.2;
        const color = colors[i % colors.length];
        return (
          <span
            key={i}
            className="absolute top-0 w-2 h-2 rounded-sm confetti-piece"
            style={{
              left: `${left}%`,
              backgroundColor: color,
              animationDelay: `${delay}s`,
              animationDuration: `${duration}s`,
            }}
          />
        );
      })}
      <div
        className="pointer-events-auto absolute top-4 left-1/2 -translate-x-1/2 bg-slate-900 text-white rounded-2xl shadow-xl px-5 py-3 flex items-center gap-2.5 animate-fade-in cursor-pointer"
        onClick={onDone}
      >
        <span className="text-xl">🎉</span>
        <span className="text-sm font-medium">
          <strong>{name}</strong> is paid off!
        </span>
      </div>
    </div>
  );
}

function PayIcon() {
  return (
    <svg className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
      <path strokeLinecap="round" strokeLinejoin="round" d="M12 8c-1.657 0-3 .895-3 2s1.343 2 3 2 3 .895 3 2-1.343 2-3 2m0-8c1.11 0 2.08.402 2.599 1M12 8V7m0 1v8m0 0v1m0-1c-1.11 0-2.08-.402-2.599-1M21 12a9 9 0 11-18 0 9 9 0 0118 0z" />
    </svg>
  );
}

function PencilIcon() {
  return (
    <svg className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
      <path strokeLinecap="round" strokeLinejoin="round" d="M15.232 5.232l3.536 3.536m-2.036-5.036a2.5 2.5 0 113.536 3.536L6.5 21.036H3v-3.572L16.732 3.732z" />
    </svg>
  );
}

function TrashIcon() {
  return (
    <svg className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
      <path strokeLinecap="round" strokeLinejoin="round" d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16" />
    </svg>
  );
}
