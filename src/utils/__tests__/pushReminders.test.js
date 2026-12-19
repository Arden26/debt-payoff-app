import { describe, it, expect, beforeEach } from 'vitest';
import { createRequire } from 'node:module';
import { localNow, remindersToPush, hourLabel } from '../pushReminders.js';
import { getUpcomingReminders } from '../reminders.js';
import { runReminders, saveSubscription } from '../../../server/push.js';
import { generateVapidKeys } from '../../../server/webpush.js';
import { onRequest as pushRoute } from '../../../functions/api/push.js';
import { onRequest as runRoute } from '../../../functions/api/reminders-run.js';

// 9 AM in Los Angeles on Dec 19 2026 is 17:00 UTC.
const at = (hourLA, day = 19) => new Date(Date.UTC(2026, 11, day, hourLA + 8));
const TZ = 'America/Los_Angeles';

const bill = (id, name, nextDate, amount = 50, extra = {}) => ({ id, name, amount, type: 'bill', isActive: true, nextDate, frequency: 'monthly', ...extra });
const stateWith = (items, settings = {}) => ({
  recurringItems: items, debts: [], savingsGoals: [], transactions: [],
  settings: { notificationsEnabled: true, reminderDaysBefore: 3, reminderHour: 9, ...settings },
});

describe('localNow', () => {
  it('gives the date and hour where the person is', () => {
    const { date, hour, today } = localNow(at(9), TZ);
    expect(date).toBe('2026-12-19');
    expect(hour).toBe(9);
    expect(today.getDate()).toBe(19);
    // 11 PM in LA is already tomorrow in UTC.
    expect(localNow(at(23), TZ).date).toBe('2026-12-19');
    expect(localNow(at(23), 'UTC').date).toBe('2026-12-20');
    expect(localNow(at(9), 'Not/AZone').date).toBe('2026-12-19');
  });
  it('labels hours', () => {
    expect([7, 12, 17, 0].map(hourLabel)).toEqual(['7 AM', '12 PM', '5 PM', '12 AM']);
  });
});

describe('getUpcomingReminders with a given day', () => {
  it('counts days from that day, not the device clock', () => {
    const s = stateWith([bill('r1', 'Rent', '2027-01-02')]);
    const [r] = getUpcomingReminders(s, { withinDays: 30, today: new Date('2026-12-30T12:00:00') });
    expect(r.days).toBe(3);
  });
});

describe('remindersToPush', () => {
  const s = stateWith([bill('r1', 'Rent', '2026-12-21', 1200)]);

  it('sends nothing when reminders are off, before the chosen hour, or late at night', () => {
    expect(remindersToPush({ ...s, settings: { ...s.settings, notificationsEnabled: false } }, { now: at(10), tz: TZ }).messages).toEqual([]);
    expect(remindersToPush(s, { now: at(8), tz: TZ }).messages).toEqual([]);
    expect(remindersToPush(s, { now: at(22), tz: TZ }).messages).toEqual([]);
    expect(remindersToPush({ ...s, settings: { ...s.settings, reminderHour: 7 } }, { now: at(7), tz: TZ }).messages).toHaveLength(1);
  });

  it('reminds once when a bill is coming up, and again on the day', () => {
    const first = remindersToPush(s, { now: at(9), tz: TZ });
    expect(first.messages).toEqual([{ title: 'Bill due soon: Rent', body: 'Due in 2 days · $1,200', tag: 'recurring-r1-2026-12-21', url: '/#/subscriptions' }]);
    expect(first.keys).toEqual(['recurring-r1@2026-12-21']);
    const sent = new Set(first.keys);
    expect(remindersToPush(s, { now: at(15), tz: TZ, sent }).messages).toEqual([]);
    expect(remindersToPush(s, { now: at(9, 20), tz: TZ, sent }).messages).toEqual([]);
    const dayOf = remindersToPush(s, { now: at(9, 21), tz: TZ, sent });
    expect(dayOf.messages[0]).toMatchObject({ title: 'Bill due today: Rent', body: 'Due today · $1,200' });
    dayOf.keys.forEach((k) => sent.add(k));
    expect(remindersToPush(s, { now: at(12, 21), tz: TZ, sent }).messages).toEqual([]);
  });

  it('leaves out what is further off than the window, and what is past', () => {
    const later = stateWith([bill('r1', 'Rent', '2026-12-28'), bill('r2', 'Gym', '2026-12-10')]);
    expect(remindersToPush(later, { now: at(9), tz: TZ }).messages).toEqual([]);
  });

  it('a payday that asks to be logged reminds on the day', () => {
    const pay = { id: 'p1', name: 'Work', type: 'income', isActive: true, nextDate: '2026-12-19', frequency: 'biweekly', amount: 900, payMode: 'ask' };
    const out = remindersToPush(stateWith([pay]), { now: at(9), tz: TZ });
    expect(out.messages).toEqual([{ title: 'Payday: Work', body: '$900 is due today. Tap to log what you got.', tag: 'payday-p1-2026-12-19', url: '/#/income' }]);
    expect(remindersToPush(stateWith([pay]), { now: at(10), tz: TZ, sent: new Set(out.keys) }).messages).toEqual([]);
    const logged = remindersToPush(stateWith([{ ...pay, payMode: 'log' }]), { now: at(9), tz: TZ });
    expect(logged.messages).toEqual([]);
  });

  it('three or more at once become one notification', () => {
    const many = stateWith([bill('a', 'Rent', '2026-12-19', 1200), bill('b', 'Phone', '2026-12-20', 60), bill('c', 'Netflix', '2026-12-21', 15)]);
    const out = remindersToPush(many, { now: at(9), tz: TZ });
    expect(out.messages).toEqual([{ title: '3 things coming up', body: 'Rent $1,200 today · Phone $60 tomorrow · Netflix $15 in 2 days', tag: 'reminders-2026-12-19', url: '/' }]);
    expect(out.keys).toHaveLength(4); // Rent is due today: both of its keys
  });
});

// ── Server: subscriptions and the reminder run, on a real SQLite ──────────────

let DatabaseSync = null;
try { ({ DatabaseSync } = createRequire(import.meta.url)('node:sqlite')); } catch { /* older Node */ }
const withDb = DatabaseSync ? describe : describe.skip;

function fakeD1() {
  const sql = new DatabaseSync(':memory:');
  const stmt = (query, args = []) => ({
    bind: (...a) => stmt(query, a),
    run: async () => { sql.prepare(query).run(...args); return { success: true }; },
    first: async () => sql.prepare(query).get(...args) ?? null,
    all: async () => ({ results: sql.prepare(query).all(...args) }),
  });
  return { prepare: (q) => stmt(q), raw: sql };
}

// A real-looking subscription (RFC 8291's example keys).
const SUB = {
  endpoint: 'https://web.push.apple.com/QXyz',
  keys: { p256dh: 'BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4', auth: 'BTBZMqHH6r4Tts7J_aSIgg' },
};

withDb('reminder run', () => {
  let env;
  let pushes;
  let status;
  const fetchImpl = async (url) => { pushes.push(url); return new Response(null, { status }); };
  const data = stateWith([bill('r1', 'Rent', '2026-12-21', 1200)]);
  const load = async (sessionId) => (sessionId === 'space-1' ? data : null);

  beforeEach(async () => {
    const keys = await generateVapidKeys();
    env = { USAGE_DB: fakeD1(), VAPID_PUBLIC_KEY: keys.publicKey, VAPID_PRIVATE_KEY: keys.privateKey };
    env.USAGE_DB.raw.exec("CREATE TABLE users (id TEXT PRIMARY KEY, session_id TEXT); INSERT INTO users VALUES ('u1', 'space-1')");
    pushes = [];
    status = 201;
  });

  it('sends what is due once, to every device, at the person’s hour', async () => {
    expect(await saveSubscription(env.USAGE_DB, 'u1', SUB, TZ)).toBeNull();
    expect(await saveSubscription(env.USAGE_DB, 'u1', { ...SUB, endpoint: 'https://evil.example.com/x' }, TZ)).toBe('bad_subscription');
    expect(await runReminders(env, { now: at(8), fetchImpl, load })).toMatchObject({ accounts: 1, messages: 0 });
    expect(await runReminders(env, { now: at(9), fetchImpl, load })).toMatchObject({ accounts: 1, messages: 1, delivered: 1 });
    expect(pushes).toEqual([SUB.endpoint]);
    expect(await runReminders(env, { now: at(10), fetchImpl, load })).toMatchObject({ messages: 0 });
    expect(pushes).toHaveLength(1);
  });

  it('tries again next run when no device got it, and forgets devices that are gone', async () => {
    await saveSubscription(env.USAGE_DB, 'u1', SUB, TZ);
    status = 500;
    expect(await runReminders(env, { now: at(9), fetchImpl, load })).toMatchObject({ messages: 1, delivered: 0 });
    status = 201;
    expect(await runReminders(env, { now: at(10), fetchImpl, load })).toMatchObject({ messages: 1, delivered: 1 });
    status = 410;
    await runReminders(env, { now: at(9, 21), fetchImpl, load });
    expect(env.USAGE_DB.raw.prepare('SELECT COUNT(*) AS n FROM push_subscriptions').get().n).toBe(0);
  });

  it('does nothing without keys', async () => {
    expect(await runReminders({ USAGE_DB: env.USAGE_DB }, { now: at(9), fetchImpl, load })).toEqual({ error: 'not_configured' });
  });

  it('the push API saves, reports and removes this device for the signed-in account only', async () => {
    const call = (method, body, query = '') => pushRoute({
      request: new Request(`https://app.test/api/push${query}`, { method, body: body && JSON.stringify(body) }),
      env, data: { account: { userId: 'u1' } },
    }).then((r) => r.json());
    expect(await call('GET', null, `?endpoint=${encodeURIComponent(SUB.endpoint)}`)).toEqual({ configured: true, publicKey: env.VAPID_PUBLIC_KEY, subscribed: false });
    expect(await call('POST', { action: 'subscribe', subscription: SUB, tz: TZ })).toEqual({ ok: true });
    expect((await call('GET', null, `?endpoint=${encodeURIComponent(SUB.endpoint)}`)).subscribed).toBe(true);
    // Someone else can't remove it.
    await pushRoute({ request: new Request('https://app.test/api/push', { method: 'POST', body: JSON.stringify({ action: 'unsubscribe', endpoint: SUB.endpoint }) }), env, data: { account: { userId: 'u2' } } });
    expect((await call('GET', null, `?endpoint=${encodeURIComponent(SUB.endpoint)}`)).subscribed).toBe(true);
    expect(await call('POST', { action: 'unsubscribe', endpoint: SUB.endpoint })).toEqual({ ok: true });
    expect((await call('GET', null, `?endpoint=${encodeURIComponent(SUB.endpoint)}`)).subscribed).toBe(false);
  });

  it('the run endpoint only answers the reminder Worker’s secret', async () => {
    const secret = 'x'.repeat(40);
    const post = (auth, e = { ...env, REMINDERS_CRON_SECRET: secret }) => runRoute({
      request: new Request('https://app.test/api/reminders-run', { method: 'POST', headers: auth ? { Authorization: `Bearer ${auth}` } : {} }),
      env: e,
    });
    expect((await post(null)).status).toBe(401);
    expect((await post('wrong')).status).toBe(401);
    expect((await post(secret, { ...env })).status).toBe(401); // no secret set: closed
    expect((await post('short', { ...env, REMINDERS_CRON_SECRET: 'short' })).status).toBe(401);
    // Right secret: it runs (and says Supabase isn't set up in this test).
    expect((await post(secret)).status).toBe(503);
  });
});
