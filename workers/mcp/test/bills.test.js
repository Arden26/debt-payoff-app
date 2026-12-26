// list_bills and mark_bill_paid on plain state (no network).
import { describe, it, expect } from 'vitest';
import { schemas, listBills, markBillPaid, NOT_FOUND } from '../src/finance.js';
import { hydrate } from '../src/store.js';
import { isKnownHost, startUrl } from '../src/apps.js';

const TODAY = '2026-12-24';
const base = () => hydrate({
  updatedAt: 1000,
  transactions: [],
  recurringItems: [
    { id: 'r1', name: 'Electric Company', type: 'bill', amount: 80, frequency: 'monthly', nextDate: '2026-12-20', category: 'Utilities', isActive: true, payLink: 'https://pay.electric.example/' },
    { id: 'r2', name: 'Rent', type: 'bill', amount: 900, frequency: 'monthly', nextDate: '2027-01-20', category: 'Housing', isActive: true },
    { id: 'r3', name: 'Insurance', type: 'bill', amount: 600, frequency: 'yearly', nextDate: '2027-06-01', category: 'Insurance', isActive: true },
    { id: 'r4', name: 'Pay', type: 'income', amount: 700, frequency: 'weekly', nextDate: '2026-12-26', isActive: true },
    { id: 'r5', name: 'Old gym', type: 'bill', amount: 20, frequency: 'monthly', nextDate: '2026-12-26', isActive: false },
    { id: 'r6', name: 'Car loan', type: 'bill', amount: 200, frequency: 'monthly', nextDate: '2026-12-28', category: 'Debt Payment', isActive: true, debtId: 'd2' },
  ],
  debts: [
    { id: 'd1', name: 'Visa', balance: 500, apr: 20, minPayment: 25, dueDay: 5, payLink: 'https://visa.example/pay' },
    { id: 'd2', name: 'Car', balance: 4000, apr: 5, minPayment: 200, dueDay: 28 },
  ],
});
const list = (state, args = {}) => listBills(state, schemas.list_bills.parse({ today: TODAY, ...args })).bills;
const pay = (state, args) => markBillPaid(state, schemas.mark_bill_paid.parse({ paid_on: TODAY, ...args }), 1);

describe('list_bills', () => {
  it('lists what is due soonest first with its pay link, each bill once', () => {
    const bills = list(base());
    expect(bills.map((b) => b.bill_id)).toEqual(['bill:r1', 'bill:r6', 'debt:d1', 'bill:r2']);
    expect(bills[0]).toMatchObject({ amount: 80, due_date: '2026-12-20', status: 'overdue', pay_link: 'https://pay.electric.example/' });
    expect(bills[1].pays_debts).toEqual(['Car']);
    expect(bills[2]).toMatchObject({ name: 'Visa', amount: 25, due_date: '2027-01-05', pay_link: 'https://visa.example/pay' });
    expect(bills[3].pay_link).toBeNull();
  });
  it('reminds the agent to mark a bill paid, only when there is one', () => {
    const all = (query) => listBills(base(), schemas.list_bills.parse({ today: TODAY, query }));
    expect(all('electric').after_paying).toMatch(/mark_bill_paid/);
    expect(all('nothing').after_paying).toBeUndefined();
  });
  it('finds a bill by name however far ahead it is', () => {
    expect(list(base(), { query: 'insurance' }).map((b) => b.due_date)).toEqual(['2027-06-01']);
  });
});

describe('mark_bill_paid', () => {
  it('logs the payment, moves the bill on, and a retry changes nothing', () => {
    const args = { bill_id: 'bill:r1', due_date: '2026-12-20', amount: 81.5, confirmation: 'AB12' };
    const out = pay(base(), args);
    expect(out.result).toMatchObject({ paid: true, next_due_date: '2027-01-20' });
    expect(out.state.transactions).toHaveLength(1);
    expect(out.state.transactions[0]).toMatchObject({ amount: 81.5, date: TODAY, category: 'Utilities', recurringId: 'r1', recurringDue: '2026-12-20', notes: 'Confirmation AB12' });
    const again = pay(out.state, args);
    expect(again.result.already_paid).toBe(true);
    expect(again.state).toBe(out.state);
  });
  it('counts a payment made weeks early for the date it was for', () => {
    const out = pay(base(), { bill_id: 'bill:r2', due_date: '2027-01-20', amount: 900 });
    expect(out.result.next_due_date).toBe('2027-02-20');
    expect(out.state.transactions).toHaveLength(1);
    expect(out.state.transactions[0]).toMatchObject({ recurringId: 'r2', recurringDue: '2027-01-20', date: TODAY });
  });
  it('takes a debt payment off its debt, through its bill or on its own', () => {
    const car = pay(base(), { bill_id: 'bill:r6', due_date: '2026-12-28', amount: 200 });
    expect(car.state.debts.find((d) => d.id === 'd2').balance).toBe(3800);
    const visa = pay(base(), { bill_id: 'debt:d1', due_date: '2027-01-05', amount: 25 });
    expect(visa.state.debts.find((d) => d.id === 'd1').balance).toBe(475);
    // Paid early: not offered again for the same date.
    expect(list(visa.state).some((b) => b.bill_id === 'debt:d1' && b.due_date === '2027-01-05')).toBe(false);
  });
  it('refuses a due date the bill is not on, and unknown bills', () => {
    expect(pay(base(), { bill_id: 'bill:r1', due_date: '2026-11-20', amount: 80 }).error).toMatch(/current due date is 2026-12-20/);
    expect(pay(base(), { bill_id: 'bill:nope', due_date: '2026-12-20', amount: 80 })).toBe(NOT_FOUND);
    expect(pay(base(), { bill_id: 'r1', due_date: '2026-12-20', amount: 80 })).toBe(NOT_FOUND);
  });
});

describe('one-tap connecting', () => {
  it('opens only the agent apps we know, with the connector filled in for Claude', () => {
    const u = new URL(startUrl('claude', 'https://financeos-mcp.spotterlink.app/mcp'));
    expect(u.origin + u.pathname).toBe('https://claude.ai/customize/connectors');
    expect(u.searchParams.get('connectorUrl')).toBe('https://financeos-mcp.spotterlink.app/mcp');
    expect(startUrl('https://evil.example', 'x')).toBeNull();
  });
  it('skips the password only for known hosts', () => {
    for (const h of ['claude.ai', 'www.muse.ai']) expect(isKnownHost(h)).toBe(true);
    // Arden's own attendance app: these exact addresses only.
    for (const h of ['tw-attendance.spotterlink.app', 'my-attendance-log.pages.dev']) expect(isKnownHost(h)).toBe(true);
    for (const h of ['spotterlink.app', 'x.tw-attendance.spotterlink.app', 'preview.my-attendance-log.pages.dev', 'pages.dev']) expect(isKnownHost(h)).toBe(false);
    for (const h of ['evilclaude.ai', 'claude.ai.evil.com', '', undefined]) expect(isKnownHost(h)).toBe(false);
  });
});
