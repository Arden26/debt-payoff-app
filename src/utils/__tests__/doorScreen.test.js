import { createRequire } from 'node:module';
import { describe, expect, it } from 'vitest';
import { doorScreenReport, safeName } from '../doorScreen.js';
import { sendDoorScreen } from '../../../server/doorScreen.js';
import { ensureAuthSchema, hashToken } from '../../../server/auth.js';

const { DatabaseSync } = createRequire(import.meta.url)('node:sqlite');

// Made-up data only.
const data = {
  updatedAt: Date.parse('2027-03-01T15:00:00Z'),
  recurringItems: [
    { id: 'w', name: 'Water acct 99887766', amount: 40, type: 'expense', isActive: true, frequency: 'monthly', nextDate: '2027-02-27', payLink: 'https://pay.example' },
    { id: 's', name: 'Streaming', amount: 12.5, type: 'subscription', isActive: true, frequency: 'monthly', nextDate: '2027-04-04' },
    { id: 'c', name: 'Card payment', amount: 55, type: 'expense', isActive: true, frequency: 'monthly', nextDate: '2027-03-10', debtId: 'card' },
    { id: 'p', name: 'Pay', amount: 1000, type: 'income', isActive: true, frequency: 'weekly', nextDate: '2027-03-05' },
    { id: 'f', name: 'Far away', amount: 9, type: 'expense', isActive: true, frequency: 'yearly', nextDate: '2027-06-01' },
  ],
  debts: [
    { id: 'card', name: 'Example Card', balance: 900, minPayment: 55, dueDay: 10 },
    { id: 'loan', name: 'Example Loan ••1234', balance: 500, minPayment: 30, dueDay: 12 },
  ],
  transactions: [
    { id: 't1', type: 'expense', amount: 12.5, date: '2027-03-01', name: 'Streaming', recurringId: 's', recurringDue: '2027-03-04' },
    { id: 't2', type: 'expense', amount: 30, date: '2027-03-01', name: 'Loan', debtId: 'loan', recurringId: '' },
  ],
};

describe('door screen report', () => {
  const report = doorScreenReport(data, { today: '2027-03-01', timezone: 'America/Los_Angeles' });

  it('lists what is due, overdue and paid once each', () => {
    expect(report.items.map((i) => [i.name, i.due_date, i.amount, i.status])).toEqual([
      ['Water', '2027-02-27', 40, 'overdue'],
      ['Streaming', '2027-03-04', 12.5, 'paid'],
      ['Card payment', '2027-03-10', 55, 'due'], // the debt it pays isn't listed again
      ['Example Loan', '2027-03-12', 30, 'paid'],
    ]);
    expect([report.total_due, report.total_paid, report.total]).toEqual([95, 42.5, 137.5]);
  });

  it('carries nothing but the agreed fields', () => {
    for (const item of report.items) expect(Object.keys(item).sort()).toEqual(['amount', 'autopay', 'due_date', 'kind', 'name', 'status']);
    expect(JSON.stringify(report)).not.toMatch(/balance|pay\.example|99887766|1234/);
  });

  it('stays under 8 KB with the totals still counting everything', () => {
    const many = Array.from({ length: 120 }, (_, i) => ({ id: `b${i}`, name: `Made-up bill é ${i}`, amount: 1, type: 'expense', isActive: true, frequency: 'monthly', nextDate: '2027-03-05' }));
    const long = doorScreenReport({ recurringItems: many }, { today: '2027-03-01', timezone: 'America/Los_Angeles' });
    expect(new TextEncoder().encode(JSON.stringify(long)).length).toBeLessThanOrEqual(8000);
    expect(long.items.length + long.items_omitted).toBe(120);
    expect(long.total).toBe(120);
  });

  it('keeps ordinary names', () => {
    expect(safeName('Phone x3 lines')).toBe('Phone x3 lines');
    expect(safeName('Card ending in 42')).toBe('Card');
    expect(safeName('4111 1111 1111 1111')).toBe('Bill');
  });
});

/** The bits of D1 used here, on SQLite in memory. */
function d1() {
  const db = new DatabaseSync(':memory:');
  const prepare = (sql) => {
    let args = [];
    const q = () => db.prepare(sql.replace(/\?(\d+)/g, '?$1'));
    const run = {
      bind: (...a) => { args = a; return run; },
      run: async () => q().run(...args),
      first: async () => q().get(...args) ?? null,
      all: async () => ({ results: q().all(...args) }),
    };
    return run;
  };
  return { prepare, batch: async (list) => Promise.all(list.map((s) => s.run())) };
}

describe('sending it', () => {
  const setup = async () => {
    const USAGE_DB = d1();
    await ensureAuthSchema(USAGE_DB);
    for (const [id, role] of [['me', 'admin'], ['other', 'user']]) {
      await USAGE_DB.prepare('INSERT INTO users (id, email, pw, role, session_id, created_at) VALUES (?1, ?2, ?3, ?4, ?5, 1)')
        .bind(id, `${id}@example.com`, 'x', role, `s-${id}`).run();
    }
    const calls = [];
    const fetchImpl = async (url, init) => { calls.push({ url, init }); return new Response('ok'); };
    return { env: { USAGE_DB, DOOR_SCREEN_URL: 'https://screen.example/in' }, calls, fetchImpl };
  };
  const now = new Date('2027-03-01T16:00:00Z');

  it('sends nothing while off, but has the hash ready', async () => {
    const { env, calls, fetchImpl } = await setup();
    expect(await sendDoorScreen({ ...env, DOOR_SCREEN_URL: '' }, { data, now, fetchImpl })).toBe('off');
    expect(calls).toHaveLength(0);
    const row = await env.USAGE_DB.prepare('SELECT secret, secret_hash FROM door_screen').first();
    expect(row.secret_hash).toBe(await hashToken(row.secret));
  });

  it('notes the answer when refused, also on a table made before that was kept', async () => {
    const { env, fetchImpl } = await setup();
    await env.USAGE_DB.prepare('CREATE TABLE door_screen (id INTEGER PRIMARY KEY, secret TEXT, secret_hash TEXT, sent_hash TEXT, sent_at INTEGER)').run();
    await env.USAGE_DB.prepare("INSERT INTO door_screen (id, secret, secret_hash) VALUES (1, 'a', 'b')").run();
    await sendDoorScreen({ ...env, DOOR_SCREEN_URL: '' }, { data, now, fetchImpl });
    expect(await sendDoorScreen(env, { data, now, fetchImpl: async () => new Response('', { status: 503 }) })).toBe('failed_503');
    expect(await env.USAGE_DB.prepare('SELECT last_status, sent_at FROM door_screen').first()).toEqual({ last_status: 503, sent_at: null });
  });

  it('sends the owner\'s only, once per change and again after a day', async () => {
    const { env, calls, fetchImpl } = await setup();
    expect(await sendDoorScreen(env, { data, userId: 'other', now, fetchImpl })).toBe('not_owner');
    expect(await sendDoorScreen(env, { data, userId: 'me', now, fetchImpl })).toBe('sent');
    expect(await sendDoorScreen(env, { data, now, fetchImpl })).toBe('unchanged');
    expect(await sendDoorScreen(env, { data, now: new Date(+now + 21 * 3600000), fetchImpl })).toBe('sent');
    expect(calls).toHaveLength(2);
    const { secret } = await env.USAGE_DB.prepare('SELECT secret FROM door_screen').first();
    expect(calls[0].init.headers.Authorization).toBe(`Bearer ${secret}`);
    expect(calls[0].init.redirect).toBe('manual');
    expect((await env.USAGE_DB.prepare('SELECT last_status FROM door_screen').first()).last_status).toBe(200);
  });
});
