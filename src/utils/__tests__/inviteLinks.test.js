import { describe, it, expect, beforeEach } from 'vitest';
import { createRequire } from 'node:module';
import { onRequest as authRoute } from '../../../functions/api/auth/[action].js';
import { onRequest as middleware } from '../../../functions/api/_middleware.js';
import { onRequest as adminRoute } from '../../../functions/api/admin.js';
import { INVITE_LINK_DAYS, createInviteLink, checkInviteLink, redeemInviteLink } from '../../../server/inviteLinks.js';

let DatabaseSync = null;
try { ({ DatabaseSync } = createRequire(import.meta.url)('node:sqlite')); } catch { /* older Node */ }
const withDb = DatabaseSync ? describe : describe.skip;

function fakeD1() {
  const sql = new DatabaseSync(':memory:');
  const stmt = (query, args = []) => ({
    bind: (...a) => stmt(query, a),
    run: async () => { const r = sql.prepare(query).run(...args); return { success: true, meta: { changes: Number(r.changes) } }; },
    first: async () => sql.prepare(query).get(...args) ?? null,
    all: async () => ({ results: sql.prepare(query).all(...args) }),
  });
  return { prepare: (q) => stmt(q), batch: async (list) => { for (const s of list) await s.run(); } };
}

const ORIGIN = 'https://app.test';
let env;
beforeEach(() => { if (DatabaseSync) env = { USAGE_DB: fakeD1(), ADMIN_EMAIL: 'owner@example.com' }; });

async function call(action, body) {
  const request = new Request(`${ORIGIN}/api/auth/${action}`, {
    method: 'POST', headers: { 'Content-Type': 'application/json', Origin: ORIGIN }, body: JSON.stringify(body),
  });
  const res = await authRoute({ request, env, params: { action } });
  const setCookie = res.headers.get('Set-Cookie');
  return { status: res.status, body: await res.json(), cookie: setCookie ? setCookie.split(';')[0] : null };
}

async function admin(cookie, body) {
  const request = new Request(`${ORIGIN}/api/admin`, {
    method: body ? 'POST' : 'GET', headers: { Origin: ORIGIN, Cookie: cookie, 'Content-Type': 'application/json' }, body: body && JSON.stringify(body),
  });
  const data = {};
  const res = await middleware({ request, env, data, next: () => adminRoute({ request, env, data }) });
  return { status: res.status, body: await res.json() };
}

const signUp = (name, invite) => call('signup', { email: `${name}@example.com`, username: name, password: 'longenough1', invite });
const tokenOf = (url) => /#invite=([0-9a-f]{64})$/.exec(url)[1];
const owner = async () => (await signUp('owner')).cookie;
const newLink = async (cookie) => tokenOf((await admin(cookie, { action: 'invite_link' })).body.url);

withDb('one-time invite links', () => {
  it('lets one person sign up with any email, once', async () => {
    const boss = await owner();
    const token = await newLink(boss);
    expect((await signUp('stranger')).body.error).toBe('not_invited');
    // Opening the link doesn't use it up.
    expect((await call('invite', { token })).body).toEqual({ ok: true });
    expect((await call('invite', { token })).body).toEqual({ ok: true });
    const joined = await signUp('friend', token);
    expect(joined.status).toBe(200);
    expect(joined.body.account).toMatchObject({ email: 'friend@example.com', role: 'user', admin: false });
    expect((await call('invite', { token })).body.error).toBe('bad_invite');
    expect((await signUp('second', token)).body.error).toBe('bad_invite');
  });

  it('gives only one account when two sign up at the same moment', async () => {
    const token = await newLink(await owner());
    const results = await Promise.all([signUp('first', token), signUp('second', token)]);
    expect(results.map((r) => r.status).sort()).toEqual([200, 403]);
  });

  it('keeps the link after a mistake in the form', async () => {
    const token = await newLink(await owner());
    expect((await signUp('owner', token)).body.error).toBe('exists');
    expect((await call('signup', { email: 'f@example.com', username: 'owner', password: 'longenough1', invite: token })).body.error).toBe('username_taken');
    expect((await signUp('friend', token)).status).toBe(200);
  });

  it('refuses made-up, expired and cancelled links', async () => {
    const boss = await owner();
    expect((await signUp('friend', 'a'.repeat(64))).body.error).toBe('bad_invite');

    const { token, expiresAt } = await createInviteLink(env.USAGE_DB, 1000);
    expect(expiresAt).toBe(1000 + INVITE_LINK_DAYS * 86400000);
    expect(await checkInviteLink(env.USAGE_DB, token, expiresAt + 1)).toBe(false);
    expect(await redeemInviteLink(env.USAGE_DB, token, expiresAt + 1)).toBe(null);

    const live = await newLink(boss);
    const [row] = (await admin(boss)).body.inviteLinks;
    expect(row.id).not.toBe(live); // the database holds no usable link
    await admin(boss, { action: 'invite_link_revoke', id: row.id });
    expect((await admin(boss)).body.inviteLinks).toEqual([]);
    expect((await signUp('friend', live)).body.error).toBe('bad_invite');
  });

  it('only the owner can make links', async () => {
    const token = await newLink(await owner());
    const friend = (await signUp('friend', token)).cookie;
    expect((await admin(friend, { action: 'invite_link' })).status).toBe(403);
  });
});

const setMode = async (cookie, mode) => admin(cookie, { action: 'signup_mode', mode });
const login = (name, password = 'longenough1') => call('login', { login: name, password });
const me = async () => {
  const res = await authRoute({ request: new Request(`${ORIGIN}/api/auth/me`), env, params: { action: 'me' } });
  return res.json();
};

withDb('who can join', () => {
  it('is invite only until the owner changes it, and only the owner can', async () => {
    const boss = await owner();
    expect((await me()).signup).toBe('invite');
    expect((await setMode(boss, 'whatever')).status).toBe(400);
    await setMode(boss, 'open');
    expect((await me()).signup).toBe('open');
    const friend = await signUp('friend');
    expect(friend.status).toBe(200);
    expect((await setMode(friend.cookie, 'invite')).status).toBe(403);
  });

  it('ask first: no account until approved', async () => {
    const boss = await owner();
    await setMode(boss, 'open');
    await signUp('old');
    await setMode(boss, 'approval');
    const asked = await signUp('friend');
    expect(asked.body).toEqual({ requested: true });
    expect(asked.cookie).toBe(null);
    expect((await login('friend')).body.error).toBe('pending');
    expect((await login('friend', 'not-the-password')).body.error).toBe('wrong');
    // An existing account gets the same answer and no request is stored.
    expect((await call('signup', { email: 'old@example.com', username: 'x.y.z', password: 'longenough1' })).body).toEqual({ requested: true });
    const [request, ...rest] = (await admin(boss)).body.requests;
    expect(rest).toEqual([]);
    expect(request).toEqual({ email: 'friend@example.com', username: 'friend', created_at: request.created_at });

    expect((await admin(boss, { action: 'request_approve', email: request.email })).status).toBe(200);
    expect((await login('friend')).body.account).toMatchObject({ email: 'friend@example.com', role: 'user', admin: false, ai: false });
    expect((await admin(boss)).body.requests).toEqual([]);
  });

  it('ask first: declining removes it, and requests are limited per address', async () => {
    const boss = await owner();
    await setMode(boss, 'approval');
    await signUp('one');
    await admin(boss, { action: 'request_decline', email: 'one@example.com' });
    expect((await login('one')).body.error).toBe('wrong');
    await signUp('two');
    await signUp('three');
    expect((await signUp('four')).body.error).toBe('locked');
  });

  it('a stranger cannot claim an email that was given the AI assistant', async () => {
    const boss = await owner();
    await admin(boss, { action: 'access', email: 'vip@example.com', feature: 'assistant', on: true });
    await setMode(boss, 'open');
    expect((await signUp('vip')).body.error).toBe('not_invited');
    expect((await signUp('vip', await newLink(boss))).body.error).toBe('bad_invite');
  });
});
