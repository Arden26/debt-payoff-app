import { describe, it, expect, beforeEach } from 'vitest';
import { createRequire } from 'node:module';
import {
  hashPassword, verifyPassword, readCookie, normalizeEmail, validEmail, newSpaceId, MAX_FAILED_ATTEMPTS,
} from '../../../server/auth.js';
import { onRequest as authRoute } from '../../../functions/api/auth/[action].js';
import { onRequest as middleware } from '../../../functions/api/_middleware.js';
import { onRequest as adminRoute } from '../../../functions/api/admin.js';

// Vite doesn't know node:sqlite yet, so load it through Node's own require.
// (Node 22.13+; on older Node the handler tests below are skipped rather than failing.)
let DatabaseSync = null;
try { ({ DatabaseSync } = createRequire(import.meta.url)('node:sqlite')); } catch { /* older Node */ }
const withDb = DatabaseSync ? describe : describe.skip;

/** Just enough of Cloudflare D1 on top of SQLite to run the real handlers. */
function fakeD1() {
  const sql = new DatabaseSync(':memory:');
  const stmt = (query, args = []) => ({
    bind: (...a) => stmt(query, a),
    run: async () => { const r = sql.prepare(query).run(...args); return { success: true, meta: { changes: Number(r.changes) } }; },
    first: async () => sql.prepare(query).get(...args) ?? null,
    all: async () => ({ results: sql.prepare(query).all(...args) }),
  });
  return { prepare: (q) => stmt(q), batch: async (list) => Promise.all(list.map((s) => s.run())) };
}

const ORIGIN = 'https://app.test';
let env;
beforeEach(() => {
  if (!DatabaseSync) return;
  env = { USAGE_DB: fakeD1(), ADMIN_EMAIL: 'Owner@Example.com', ADMIN_SYNC_CODE: 'abc-123456' };
});

async function call(action, body, cookie) {
  const headers = { 'Content-Type': 'application/json', Origin: ORIGIN };
  if (cookie) headers.Cookie = cookie;
  const request = new Request(`${ORIGIN}/api/auth/${action}`, {
    method: action === 'me' ? 'GET' : 'POST', headers, body: action === 'me' ? undefined : JSON.stringify(body || {}),
  });
  const res = await authRoute({ request, env, params: { action } });
  const setCookie = res.headers.get('Set-Cookie');
  return { status: res.status, body: await res.json(), cookie: setCookie ? setCookie.split(';')[0] : null, setCookie };
}

async function api(path, cookie, { method = 'GET', origin = ORIGIN, body } = {}) {
  const headers = { Origin: origin, 'Content-Type': 'application/json' };
  if (cookie) headers.Cookie = cookie;
  const request = new Request(`${ORIGIN}${path}`, { method, headers, body });
  const data = {};
  const next = async () => (path === '/api/admin'
    ? adminRoute({ request, env, data })
    : new Response(JSON.stringify({ space: data.account.sessionId })));
  const res = await middleware({ request, env, data, next });
  return { status: res.status, body: await res.json() };
}

describe('passwords and helpers', () => {
  it('hashes with a salt and verifies', async () => {
    const a = await hashPassword('correct horse battery');
    const b = await hashPassword('correct horse battery');
    expect(a).not.toBe(b);
    expect(a).not.toContain('correct');
    expect(await verifyPassword('correct horse battery', a)).toBe(true);
    expect(await verifyPassword('wrong horse battery', a)).toBe(false);
    expect(await verifyPassword('x', 'garbage')).toBe(false);
  });

  it('parses cookies and emails', () => {
    const req = new Request('https://x', { headers: { Cookie: 'a=1; fos_session=abc=def; b=2' } });
    expect(readCookie(req)).toBe('abc=def');
    expect(normalizeEmail('  Me@X.COM ')).toBe('me@x.com');
    expect(validEmail('me@x.com')).toBe(true);
    expect(validEmail('nope')).toBe(false);
    expect(newSpaceId()).toMatch(/^[a-z]{3}-\d{6}-[0-9a-z]+$/);
  });
});

withDb('sign-up and sign-in', () => {
  it('lets only the admin email (or invited emails) sign up', async () => {
    const stranger = await call('signup', { email: 'someone@else.com', username: 'someone', password: 'longenough1' });
    expect(stranger.status).toBe(403);

    const admin = await call('signup', { email: 'owner@example.com', username: 'owner', password: 'longenough1' });
    expect(admin.status).toBe(200);
    expect(admin.body.account).toEqual({ email: 'owner@example.com', username: 'owner', role: 'admin', sessionId: 'abc-123456', plaid: true, teller: false, admin: true, ai: true, cloud: true, aiChoices: { server: true, cloud: true, apple: true }, recovery: true });
    expect(admin.setCookie).toMatch(/HttpOnly; Secure; SameSite=Lax/);

    expect((await call('signup', { email: 'owner@example.com', username: 'owner2', password: 'longenough1' })).status).toBe(409);
  });

  it('signs in with a username too, in any letter case', async () => {
    await call('signup', { email: 'owner@example.com', username: 'Ben.Owner', password: 'longenough1' });
    const byName = await call('login', { login: '@BEN.owner', password: 'longenough1' });
    expect(byName.status).toBe(200);
    expect(byName.body.account).toMatchObject({ email: 'owner@example.com', username: 'ben.owner' });
    expect((await call('login', { login: 'ben.owner', password: 'not-the-password' })).status).toBe(401);
    expect((await call('me', null, byName.cookie)).body.account.username).toBe('ben.owner');
  });

  it('keeps usernames unique and well-formed', async () => {
    const admin = await call('signup', { email: 'owner@example.com', username: 'owner', password: 'longenough1' });
    await api('/api/admin', admin.cookie, { method: 'POST', body: JSON.stringify({ action: 'invite', email: 'friend@example.com' }) });
    const taken = await call('signup', { email: 'friend@example.com', username: 'OWNER', password: 'longenough2' });
    expect(taken).toMatchObject({ status: 409, body: { error: 'username_taken' } });
    for (const bad of ['ab', 'has space', 'a@b', '-dash', 'dots..twice', 'x'.repeat(21), '']) {
      const res = await call('signup', { email: 'friend@example.com', username: bad, password: 'longenough2' });
      expect(res.body.error, bad).toBe('bad_username');
    }
    expect((await call('signup', { email: 'friend@example.com', username: 'friend_1', password: 'longenough2' })).status).toBe(200);
  });

  it('lets an account choose or change its username later', async () => {
    const admin = await call('signup', { email: 'owner@example.com', username: 'owner', password: 'longenough1' });
    // An account created before usernames existed
    await env.USAGE_DB.prepare('UPDATE users SET username = NULL').run();
    expect((await call('me', null, admin.cookie)).body.account.username).toBeNull();

    expect((await call('username', { username: 'new.name' })).status).toBe(401);
    expect((await call('username', { username: 'x' }, admin.cookie)).body.error).toBe('bad_username');
    const set = await call('username', { username: 'New.Name' }, admin.cookie);
    expect(set).toMatchObject({ status: 200, body: { account: { username: 'new.name' } } });
    expect((await call('login', { login: 'new.name', password: 'longenough1' })).status).toBe(200);

    await api('/api/admin', admin.cookie, { method: 'POST', body: JSON.stringify({ action: 'invite', email: 'friend@example.com' }) });
    const friend = await call('signup', { email: 'friend@example.com', username: 'friend', password: 'longenough2' });
    expect((await call('username', { username: 'new.name' }, friend.cookie)).body.error).toBe('username_taken');
    expect((await call('username', { username: 'new.name' }, admin.cookie)).status).toBe(200); // keeping your own is fine
  });

  it('does not reveal taken usernames to people who were not invited', async () => {
    await call('signup', { email: 'owner@example.com', username: 'owner', password: 'longenough1' });
    const probe = await call('signup', { email: 'stranger@example.com', username: 'owner', password: 'longenough1' });
    expect(probe.body.error).toBe('not_invited');
  });

  it('rejects short passwords on sign-up', async () => {
    expect((await call('signup', { email: 'owner@example.com', username: 'owner', password: 'short' })).status).toBe(400);
  });

  it('signs in, reports who you are, and signs out', async () => {
    await call('signup', { email: 'owner@example.com', username: 'owner', password: 'longenough1' });
    expect((await call('login', { email: 'owner@example.com', username: 'owner', password: 'wrong-password' })).status).toBe(401);
    const ok = await call('login', { login: 'OWNER@example.com', password: 'longenough1' });
    expect(ok.status).toBe(200);
    expect((await call('me', null, ok.cookie)).body.account.email).toBe('owner@example.com');
    await call('logout', {}, ok.cookie);
    expect((await call('me', null, ok.cookie)).status).toBe(401);
  });

  it('locks out after repeated wrong passwords', async () => {
    await call('signup', { email: 'owner@example.com', username: 'owner', password: 'longenough1' });
    for (let i = 0; i < MAX_FAILED_ATTEMPTS; i++) await call('login', { email: 'owner@example.com', username: 'owner', password: 'bad-password' });
    const res = await call('login', { email: 'owner@example.com', username: 'owner', password: 'longenough1' });
    expect(res.status).toBe(429);
  });
});

withDb('protected API', () => {
  it('needs a session and uses the account’s own data space', async () => {
    expect((await api('/api/load')).status).toBe(401);
    expect((await api('/api/load', 'fos_session=' + 'a'.repeat(64))).status).toBe(401);
    const { cookie } = await call('signup', { email: 'owner@example.com', username: 'owner', password: 'longenough1' });
    const res = await api('/api/load', cookie);
    expect(res).toEqual({ status: 200, body: { space: 'abc-123456' } });
  });

  it('blocks cross-site writes', async () => {
    const { cookie } = await call('signup', { email: 'owner@example.com', username: 'owner', password: 'longenough1' });
    const res = await api('/api/save', cookie, { method: 'POST', origin: 'https://evil.test', body: '{}' });
    expect(res.status).toBe(403);
  });

  it('admin invites a member, who gets a separate data space', async () => {
    const admin = await call('signup', { email: 'owner@example.com', username: 'owner', password: 'longenough1' });
    const invite = await api('/api/admin', admin.cookie, { method: 'POST', body: JSON.stringify({ action: 'invite', email: 'friend@example.com' }) });
    expect(invite.status).toBe(200);

    const friend = await call('signup', { email: 'friend@example.com', username: 'friend', password: 'longenough2' });
    expect(friend.status).toBe(200);
    expect(friend.body.account.role).toBe('user');
    expect(friend.body.account.sessionId).not.toBe('abc-123456');

    expect((await api('/api/admin', friend.cookie)).status).toBe(403);
    const list = await api('/api/admin', admin.cookie);
    expect(list.body.accounts.map((a) => `${a.username} ${a.email}`)).toEqual(['owner owner@example.com', 'friend friend@example.com']);
    expect(list.body.invites).toEqual([]);
  });
});

withDb('account security', () => {
  async function friendAccount() {
    const admin = await call('signup', { email: 'owner@example.com', username: 'owner', password: 'longenough1' });
    await api('/api/admin', admin.cookie, { method: 'POST', body: JSON.stringify({ action: 'invite', email: 'friend@example.com' }) });
    const friend = await call('signup', { email: 'friend@example.com', username: 'friend', password: 'longenough2' });
    return { admin, friend };
  }

  it('changes the password only with the current one, and signs out other devices', async () => {
    const { cookie: phone } = await call('signup', { email: 'owner@example.com', username: 'owner', password: 'longenough1' });
    const { cookie: laptop } = await call('login', { login: 'owner', password: 'longenough1' });
    expect((await call('password', { current: 'nope-nope-nope', password: 'brandnewpass' }, phone)).status).toBe(403);
    expect((await call('password', { current: 'longenough1', password: 'short' }, phone)).status).toBe(400);
    const ok = await call('password', { current: 'longenough1', password: 'brandnewpass' }, phone);
    expect(ok.body).toEqual({ ok: true, ended: 1 });
    expect((await call('me', null, phone)).status).toBe(200);
    expect((await call('me', null, laptop)).status).toBe(401);
    expect((await call('login', { login: 'owner', password: 'longenough1' })).status).toBe(401);
    expect((await call('login', { login: 'owner', password: 'brandnewpass' })).status).toBe(200);
  });

  it('signs out every other device but keeps this one', async () => {
    const { cookie: phone } = await call('signup', { email: 'owner@example.com', username: 'owner', password: 'longenough1' });
    const { cookie: a } = await call('login', { login: 'owner', password: 'longenough1' });
    const { cookie: b } = await call('login', { login: 'owner', password: 'longenough1' });
    expect((await call('signout_others', {}, phone)).body).toEqual({ ok: true, ended: 2 });
    expect((await call('me', null, phone)).status).toBe(200);
    expect((await call('me', null, a)).status).toBe(401);
    expect((await call('me', null, b)).status).toBe(401);
    expect((await call('signout_others', {})).status).toBe(401);
  });

  it('deletes a member account and its data, with the password', async () => {
    const { admin, friend } = await friendAccount();
    const deleted = [];
    env.SUPABASE_URL = 'https://db.test';
    env.SUPABASE_KEY = 'k';
    const realFetch = globalThis.fetch;
    globalThis.fetch = async (url, init) => { deleted.push(`${init?.method} ${url}`); return new Response('[]', { status: 200 }); };
    try {
      expect((await call('delete', { password: 'wrong-password' }, friend.cookie)).status).toBe(403);
      const res = await call('delete', { password: 'longenough2' }, friend.cookie);
      expect(res.status).toBe(200);
      expect(res.setCookie).toContain('Max-Age=0');
    } finally {
      globalThis.fetch = realFetch;
    }
    const space = friend.body.account.sessionId;
    expect(deleted).toEqual([`DELETE https://db.test/rest/v1/sessions?session_id=eq.${encodeURIComponent(space)}`]);
    expect((await call('me', null, friend.cookie)).status).toBe(401);
    expect((await call('login', { login: 'friend', password: 'longenough2' })).status).toBe(401);
    const list = await api('/api/admin', admin.cookie);
    expect(list.body.accounts.map((a) => a.username)).toEqual(['owner']);
  });

  it('never deletes the owner account', async () => {
    const { cookie } = await call('signup', { email: 'owner@example.com', username: 'owner', password: 'longenough1' });
    const res = await call('delete', { password: 'longenough1' }, cookie);
    expect(res).toMatchObject({ status: 403, body: { error: 'owner_cannot_delete' } });
    expect((await call('me', null, cookie)).status).toBe(200);
  });
});
