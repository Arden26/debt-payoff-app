import { describe, it, expect } from 'vitest';
import { linkKlarnaPayments, refreshKlarnaBalances, klarnaChargesFor, debtFromKlarna, detectKlarnaPlans, parseKlarnaKey } from '../klarna.js';
import { matchDebt, debtPaidStats, debtPaymentSummary } from '../debtLink.js';
import { refreshDerived } from '../../context/FinanceContext.jsx';

const k = (id, date, amount, extra = {}) => ({ id, type: 'expense', name: 'KLARNA* ORDER', amount, date, category: 'Shopping', ...extra });

describe('Klarna payments linked to tracked plans', () => {
  const txns = [
    k('a1', '2026-11-01', 321), k('a2', '2026-11-15', 321),
    k('b1', '2026-11-20', 76.58), k('b2', '2026-12-04', 76.58), k('b3', '2026-11-20', 76.58), // b3: same-day duplicate
    k('c1', '2026-11-22', 246, { category: 'Debt Payment' }),
    k('old', '2026-06-01', 321), // an earlier, finished plan of the same amount
  ];

  it('finds the plan’s own charges', () => {
    const debt = { id: 'd1', klarnaKey: 'klarna:321:2026-11-01', klarnaCadence: 'biweekly' };
    expect(klarnaChargesFor(debt, txns).map((t) => t.id)).toEqual(['a1', 'a2']);
    expect(parseKlarnaKey('klarna:76.58:2026-11-20')).toEqual({ amount: 76.58, start: '2026-11-20' });
  });

  it('links past payments when a suggested plan is added, and progress counts them', () => {
    const plan = detectKlarnaPlans(txns, '2026-12-04').find((p) => p.amount === 321);
    const debt = { ...debtFromKlarna(plan), id: 'd1', originalBalance: plan.leftToPay };
    const state = { debts: [debt], transactions: txns };
    const next = linkKlarnaPayments(state);
    const linked = next.transactions.filter((t) => t.debtId === 'd1').map((t) => t.id);
    expect(linked).toEqual(['a1', 'a2']);
    expect(next.transactions.find((t) => t.id === 'a1').debtApplied).toBe(0);
    expect(next.debts[0].balance).toBe(642); // balance isn't moved by linking
    expect(next.debts[0].originalBalance).toBe(1284); // 4 × $321
    expect(debtPaidStats(next.debts[0], next.transactions, new Date('2026-12-04T12:00:00')).total).toBe(642);
    expect(linkKlarnaPayments(next)).toBe(next); // nothing more to do
  });

  it('moves a Klarna charge linked to the wrong Klarna plan by name', () => {
    const debts = [
      { id: 'd321', name: 'Klarna (4 × $321)', balance: 963, klarnaKey: 'klarna:321:2026-11-01', klarnaCadence: 'biweekly' },
      { id: 'd246', name: 'Klarna (4 × $246)', balance: 246, klarnaKey: 'klarna:246:2026-11-22', klarnaCadence: 'biweekly' },
    ];
    const wrong = txns.map((t) => (t.id === 'c1' || t.id === 'old' ? { ...t, debtId: 'd321', debtApplied: 0 } : t));
    const next = linkKlarnaPayments({ debts, transactions: wrong });
    expect(next.transactions.find((t) => t.id === 'c1').debtId).toBe('d246');
    expect(next.transactions.find((t) => t.id === 'old').debtId).toBeUndefined();
  });

  it('keeps a choice not to link, and links to non-Klarna debts', () => {
    const debts = [{ id: 'd1', klarnaKey: 'klarna:321:2026-11-01', klarnaCadence: 'biweekly', balance: 642 }, { id: 'card', name: 'Visa', balance: 100 }];
    const t = txns.map((x) => (x.id === 'a1' ? { ...x, debtId: '' } : x.id === 'a2' ? { ...x, debtId: 'card', debtApplied: 0 } : x));
    const next = linkKlarnaPayments({ debts, transactions: t });
    expect(next.transactions.find((x) => x.id === 'a1').debtId).toBe('');
    expect(next.transactions.find((x) => x.id === 'a2').debtId).toBe('card');
  });

  it('pay-in-4 balances follow the charges', () => {
    const debts = [{ id: 'd1', klarnaKey: 'klarna:76.58:2026-11-20', klarnaCadence: 'biweekly', balance: 229.74 }];
    expect(refreshKlarnaBalances({ debts, transactions: txns }, '2026-12-04').debts[0].balance).toBe(153.16);
  });

  it('name matching never picks a Klarna plan', () => {
    const debts = [{ id: 'd1', name: 'Klarna (4 × $321)', klarnaKey: 'klarna:321:2026-11-01' }];
    expect(matchDebt({ type: 'expense', category: 'Debt Payment', name: 'Klarna' }, debts)).toBeNull();
  });
});

describe('minimums never above what is left', () => {
  it('caps a pay-in-4 minimum at its last payment', () => {
    const s = debtPaymentSummary({ debts: [{ id: 'x', balance: 76.58, minPayment: 153.16 }], settings: {}, transactions: [] }, { weeks: 0 });
    expect(s.minimums).toBeCloseTo(76.58);
  });
});

describe('refreshDerived', () => {
  it('backfills Klarna links and remakes a plan that is missing debts', () => {
    const state = {
      settings: { extraDebtPayment: 0, debtStrategy: 'avalanche' },
      debts: [
        { id: 'loan', name: 'Loan', balance: 1000, apr: 10, minPayment: 100 },
        { id: 'd1', name: 'Klarna (4 × $321)', balance: 642, apr: 0, minPayment: 642, klarnaKey: 'klarna:321:2026-11-01', klarnaCadence: 'biweekly', originalBalance: 963 },
      ],
      transactions: [k('a1', '2026-11-01', 321), k('a2', '2026-11-15', 321)],
      debtHistory: [],
      debtPlan: { startedAt: '2026-10-01', startMonth: '2026-10', startTotal: 1200, budget: 100, strategy: 'avalanche', debtIds: ['loan'], points: [{ month: '2026-10', total: 1100 }] },
    };
    const next = refreshDerived(state, new Date('2026-12-04T12:00:00'));
    expect(next.debtPlan.debtIds.sort()).toEqual(['d1', 'loan']);
    expect(next.debtPlan.startedAt).toBe('2026-12-04');
    expect(next.debts.find((d) => d.id === 'd1').originalBalance).toBe(1284);
    expect(refreshDerived(next, new Date('2026-12-04T12:00:00'))).toBe(next);
  });
});
