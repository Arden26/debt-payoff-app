import { describe, it, expect, beforeEach } from 'vitest';
import { createRequire } from 'node:module';
import { onRequest as authRoute } from '../../../functions/api/auth/[action].js';
import { onRequest as middleware } from '../../../functions/api/_middleware.js';
import { onRequest as adminRoute } from '../../../functions/api/admin.js';
import { onRequest as usageRoute } from '../../../functions/api/usage.js';
import { onRequest as feedbackRoute } from '../../../functions/api/feedback.js';
import { cleanUsage, cleanFeedback, isOwner, lastDays, FEATURES } from '../../../server/usage.js';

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
  return { prepare: (q) => stmt(q), batch: async (list) => Promise.all(list.map((s) => s.run())), raw: sql };
}

const ORIGIN = 'https://app.test';
const ROUTES = { '/api/admin': adminRoute, '/api/usage': usageRoute, '/api/feedback': feedbackRoute };
let env;
beforeEach(() => {
  if (!DatabaseSync) return;
  env = { USAGE_DB: fakeD1(), ADMIN_EMAIL: 'owner@example.com' };
});

async function auth(action, body) {
  const request = new Request(`${ORIGIN}/api/auth/${action}`, {
    method: 'POST', headers: { 'Content-Type': 'application/json', Origin: ORIGIN }, body: JSON.stringify(body),
  });
  const res = await authRoute({ request, env, params: { action } });
  const set = res.headers.get('Set-Cookie');
  return { status: res.status, body: await res.json(), cookie: set ? set.split(';')[0] : null };
}

async function api(path, cookie, body) {
  const headers = { Origin: ORIGIN, 'Content-Type': 'application/json' };
  if (cookie) headers.Cookie = cookie;
  const request = new Request(`${ORIGIN}${path}`, { method: body ? 'POST' : 'GET', headers, body: body ? JSON.stringify(body) : undefined });
  const data = {};
  const res = await middleware({ request, env, data, next: async () => ROUTES[path]({ request, env, data }) });
  return { status: res.status, body: await res.json() };
}

async function ownerAndFriend() {
  const owner = await auth('signup', { email: 'owner@example.com', username: 'owner', password: 'longenough1' });
  await api('/api/admin', owner.cookie, { action: 'invite', email: 'friend@example.com' });
  const friend = await auth('signup', { email: 'friend@example.com', username: 'friend', password: 'longenough2' });
  return { owner, friend };
}

describe('cleaning what the browser sends', () => {
  it('keeps only known feature names and sane counts', () => {
    expect(cleanUsage({ 'page:budget': 2, 'page:evil': 5, 'add:quick': 1e9, 'page:debt': -1, 'page:plan': 'x' }))
      .toEqual([['page:budget', 2], ['add:quick', 200]]);
    expect(cleanUsage(null)).toEqual([]);
    expect(cleanUsage(['page:budget'])).toEqual([]);
    expect(cleanUsage({ __proto__: { 'page:budget': 1 } })).toEqual([]);
  });

  it('validates feedback', () => {
    expect(cleanFeedback({ kind: 'bug', message: '  It crashed  ', page: 'budget' })).toMatchObject({ kind: 'bug', message: 'It crashed', page: 'budget' });
    expect(cleanFeedback({ kind: 'rant', message: 'hello' }).error).toBe('bad_kind');
    expect(cleanFeedback({ kind: 'idea', message: 'x' }).error).toBe('too_short');
    expect(cleanFeedback({ kind: 'idea', message: 'x'.repeat(2001) }).error).toBe('too_long');
    expect(cleanFeedback({ kind: 'idea', message: 'fine', page: '<script>' }).page).toBeNull();
  });

  it('knows who the owner is', () => {
    expect(isOwner({ ADMIN_EMAIL: 'Owner@Example.com' }, { email: 'owner@example.com', role: 'user' })).toBe(true);
    expect(isOwner({}, { email: 'x@y.z', role: 'admin' })).toBe(true);
    expect(isOwner({ ADMIN_EMAIL: 'owner@example.com' }, { email: 'friend@example.com', role: 'user' })).toBe(false);
    expect(isOwner({}, null)).toBe(false);
  });

  it('lists the last days oldest first', () => {
    expect(lastDays(3, Date.parse('2026-12-04T10:00:00Z'))).toEqual(['2026-12-02', '2026-12-03', '2026-12-04']);
    expect(Object.keys(FEATURES).every((k) => /^[a-z]+:[a-z]+$/.test(k))).toBe(true);
  });
});

withDb('admin panel API', () => {
  it('only the owner can open it; members get the flag false', async () => {
    const { owner, friend } = await ownerAndFriend();
    expect(owner.body.account.admin).toBe(true);
    expect(friend.body.account.admin).toBe(false);
    expect((await api('/api/admin', friend.cookie)).status).toBe(403);
    expect((await api('/api/admin', friend.cookie, { action: 'feedback_delete', id: 'x' })).status).toBe(403);
    expect((await api('/api/admin', null)).status).toBe(401);
    expect((await api('/api/admin', owner.cookie)).status).toBe(200);
  });

  it('counts sign-ups, sign-ins and feature use, without any money data', async () => {
    const { owner, friend } = await ownerAndFriend();
    await auth('login', { login: 'friend', password: 'longenough2' });
    await auth('login', { login: 'friend', password: 'wrong-password' }); // failures don't count
    expect((await api('/api/usage', friend.cookie, { counts: { 'page:budget': 3, 'add:quick': 1, 'page:nope': 4 } })).body.kept).toBe(2);
    await api('/api/usage', owner.cookie, { counts: { 'page:budget': 1 } });

    const { body } = await api('/api/admin', owner.cookie);
    expect(body.totals).toMatchObject({ accounts: 2, signups30: 2, logins30: 1, active7: 2, newFeedback: 0 });
    expect(body.series.signups.at(-1)).toBe(2);
    expect(body.series.logins.at(-1)).toBe(1);
    expect(body.series.active.at(-1)).toBe(2);
    expect(body.days).toHaveLength(30);
    expect(body.features[0]).toEqual({ id: 'page:budget', label: 'Budget', uses: 4, people: 2 });
    expect(body.features.map((f) => f.id)).not.toContain('page:nope');

    const fr = body.accounts.find((a) => a.username === 'friend');
    expect(fr).toMatchObject({ email: 'friend@example.com', role: 'user', logins: 1, days_30d: 1, uses_30d: 4 });
    expect(fr.last_login).toBeGreaterThan(0);
    // Nothing that could carry money or the data-space id leaves the server.
    expect(Object.keys(fr).sort()).toEqual(['created_at', 'days_30d', 'email', 'last_active', 'last_login', 'logins', 'role', 'username', 'uses_30d']);
    expect(JSON.stringify(body)).not.toMatch(/session_id|"pw"|pbkdf2/);
  });

  it('takes feedback from anyone signed in, and the owner reads and files it', async () => {
    const { owner, friend } = await ownerAndFriend();
    expect((await api('/api/feedback', null, { kind: 'bug', message: 'Broken' })).status).toBe(401);
    expect((await api('/api/feedback', friend.cookie, { kind: 'bug', message: 'x' })).body.error).toBe('too_short');
    const sent = await api('/api/feedback', friend.cookie, { kind: 'bug', message: 'Budget bars overlap on my phone', page: 'budget', version: '2026-12-04' });
    expect(sent.status).toBe(200);

    let list = (await api('/api/admin', owner.cookie)).body;
    expect(list.totals.newFeedback).toBe(1);
    expect(list.feedback[0]).toMatchObject({ kind: 'bug', message: 'Budget bars overlap on my phone', page: 'budget', status: 'new', from: '@friend' });

    const id = list.feedback[0].id;
    expect((await api('/api/admin', owner.cookie, { action: 'feedback_status', id, status: 'weird' })).status).toBe(400);
    expect((await api('/api/admin', owner.cookie, { action: 'feedback_status', id, status: 'done' })).status).toBe(200);
    list = (await api('/api/admin', owner.cookie)).body;
    expect(list.feedback[0].status).toBe('done');
    expect(list.totals.newFeedback).toBe(0);

    await api('/api/admin', owner.cookie, { action: 'feedback_delete', id });
    expect((await api('/api/admin', owner.cookie)).body.feedback).toEqual([]);
  });

  it('limits feedback to 10 a day per account', async () => {
    const { friend } = await ownerAndFriend();
    for (let i = 0; i < 10; i++) await api('/api/feedback', friend.cookie, { kind: 'idea', message: `Idea number ${i}` });
    const res = await api('/api/feedback', friend.cookie, { kind: 'idea', message: 'One more idea' });
    expect(res).toMatchObject({ status: 429, body: { error: 'too_many' } });
  });

  it('keeps invites working from the panel', async () => {
    const { owner } = await ownerAndFriend();
    await api('/api/admin', owner.cookie, { action: 'invite', email: 'next@example.com' });
    expect((await api('/api/admin', owner.cookie)).body.invites.map((i) => i.email)).toEqual(['next@example.com']);
  });
});

withDb('AI assistant access', () => {
  const me = async (cookie) => {
    const request = new Request(`${ORIGIN}/api/auth/me`, { headers: { Cookie: cookie, Origin: ORIGIN } });
    return (await (await authRoute({ request, env, params: { action: 'me' } })).json()).account;
  };

  it('is the owner’s only, until the owner adds someone’s email', async () => {
    const { owner, friend } = await ownerAndFriend();
    expect(owner.body.account.ai).toBe(true);
    expect(friend.body.account.ai).toBe(false);
    expect((await me(friend.cookie)).ai).toBe(false);

    // Only the owner can read or change the list.
    const on = (feature, value = true) => ({ action: 'access', email: 'Friend@Example.com ', feature, on: value });
    expect((await api('/api/admin', friend.cookie, on('assistant'))).status).toBe(403);
    expect((await api('/api/admin', friend.cookie)).status).toBe(403);
    expect((await api('/api/admin', owner.cookie, on('everything'))).status).toBe(400);
    expect((await api('/api/admin', owner.cookie, on('assistant'))).status).toBe(200);
    expect(await me(friend.cookie)).toMatchObject({ ai: true, cloud: false, plaid: false, aiChoices: { server: true, cloud: false, apple: true } });

    await api('/api/admin', owner.cookie, on('cloud'));
    await api('/api/admin', owner.cookie, on('plaid'));
    expect(await me(friend.cookie)).toMatchObject({ ai: true, cloud: true, plaid: true });
    expect((await api('/api/admin', owner.cookie)).body.access).toEqual([{ email: 'friend@example.com', features: ['assistant', 'cloud', 'plaid'], locked: [] }]);

    for (const feature of ['assistant', 'cloud', 'plaid']) await api('/api/admin', owner.cookie, on(feature, false));
    expect(await me(friend.cookie)).toMatchObject({ ai: false, cloud: false, plaid: false });
    expect((await api('/api/admin', owner.cookie)).body.access).toEqual([]);
  });

  it('keeps the older assistant list, cloud included, and lets it be switched off for good', async () => {
    const { owner, friend } = await ownerAndFriend();
    await env.USAGE_DB.prepare('CREATE TABLE IF NOT EXISTS ai_access (email TEXT PRIMARY KEY, created_at INTEGER NOT NULL)').run();
    await env.USAGE_DB.prepare('INSERT INTO ai_access (email, created_at) VALUES (?1, ?2)').bind('friend@example.com', 1).run();
    // The move happens when a freshly started server first looks: give it a new handle.
    const db = env.USAGE_DB;
    env.USAGE_DB = { prepare: (sql) => db.prepare(sql), batch: (list) => db.batch(list) };
    expect(await me(friend.cookie)).toMatchObject({ ai: true, cloud: true, plaid: false });
    await api('/api/admin', owner.cookie, { action: 'access', email: 'friend@example.com', feature: 'cloud', on: false });
    expect(await me(friend.cookie)).toMatchObject({ ai: true, cloud: false });
  });
});
