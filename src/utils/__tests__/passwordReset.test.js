import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { createRequire } from 'node:module';
import { onRequest as authRoute } from '../../../functions/api/auth/[action].js';
import { onRequest as middleware } from '../../../functions/api/_middleware.js';
import { onRequest as adminRoute } from '../../../functions/api/admin.js';
import { createResetToken, resetEmail, sendEmail, FORGOT_PER_ACCOUNT } from '../../../server/passwordReset.js';
import { supabaseKeyKind } from '../../../server/dataSafety.js';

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
let sent;
const realFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = realFetch; });
beforeEach(() => {
  sent = [];
  if (!DatabaseSync) return;
  env = { USAGE_DB: fakeD1(), ADMIN_EMAIL: 'owner@example.com' };
});

async function call(action, body, cookie) {
  const headers = { 'Content-Type': 'application/json', Origin: ORIGIN };
  if (cookie) headers.Cookie = cookie;
  const request = new Request(`${ORIGIN}/api/auth/${action}`, {
    method: action === 'me' ? 'GET' : 'POST', headers, body: action === 'me' ? undefined : JSON.stringify(body || {}),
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

const tokenOf = (url) => /#reset=([0-9a-f]{64})$/.exec(url)[1];

/** Email on, with a fake Cloudflare send API that records what went out. */
function emailOn() {
  Object.assign(env, { EMAIL_API_TOKEN: 't', EMAIL_FROM: 'noreply@app.test', CF_ACCOUNT_ID: 'acc' });
  globalThis.fetch = async (url, init) => { sent.push({ url, body: JSON.parse(init.body) }); return new Response('{}', { status: 200 }); };
}

async function owner() {
  return call('signup', { email: 'owner@example.com', username: 'owner', password: 'longenough1' });
}

withDb('forgot password', () => {
  it('emails a one-time link that sets a new password and signs out everywhere else', async () => {
    emailOn();
    const first = await owner();
    const res = await call('forgot', { login: 'Owner@Example.com' });
    expect(res).toMatchObject({ status: 200, body: { ok: true, email: true } });
    expect(sent).toHaveLength(1);
    expect(sent[0].url).toBe('https://api.cloudflare.com/client/v4/accounts/acc/email/sending/send');
    expect(sent[0].body.to).toBe('owner@example.com');
    const token = /#reset=([0-9a-f]{64})/.exec(sent[0].body.text)[1];

    expect((await call('reset', { token, password: 'short' })).body.error).toBe('weak_password');
    const done = await call('reset', { token, password: 'brand-new-password' });
    expect(done.status).toBe(200);
    expect(done.body.account.email).toBe('owner@example.com');
    expect((await call('me', null, done.cookie)).status).toBe(200);
    expect((await call('me', null, first.cookie)).status).toBe(401); // old device signed out
    expect((await call('login', { login: 'owner', password: 'longenough1' })).status).toBe(401);
    expect((await call('login', { login: 'owner', password: 'brand-new-password' })).status).toBe(200);
    // Used once only.
    expect((await call('reset', { token, password: 'another-password' })).body.error).toBe('bad_link');
  });

  it('gives the same answer for unknown accounts and sends nothing', async () => {
    emailOn();
    await owner();
    const res = await call('forgot', { login: 'nobody@example.com' });
    expect(res).toMatchObject({ status: 200, body: { ok: true, email: true } });
    expect(sent).toHaveLength(0);
  });

  it('says when email is not set up, without looking the account up', async () => {
    await owner();
    expect((await call('forgot', { login: 'owner' })).body).toEqual({ ok: true, email: false });
  });

  it('limits how many links one account can be sent', async () => {
    emailOn();
    await owner();
    for (let i = 0; i < FORGOT_PER_ACCOUNT; i++) expect((await call('forgot', { login: 'owner' })).status).toBe(200);
    expect((await call('forgot', { login: 'owner' })).status).toBe(429);
    expect(sent).toHaveLength(FORGOT_PER_ACCOUNT);
  });

  it('refuses expired, unknown and replaced links', async () => {
    await owner();
    const user = await env.USAGE_DB.prepare('SELECT id FROM users').first();
    const old = await createResetToken(env.USAGE_DB, user.id, 60000, Date.now() - 120000);
    expect((await call('reset', { token: old, password: 'brand-new-password' })).body.error).toBe('bad_link');
    expect((await call('reset', { token: 'f'.repeat(64), password: 'brand-new-password' })).body.error).toBe('bad_link');
    const a = await createResetToken(env.USAGE_DB, user.id, 60000);
    const b = await createResetToken(env.USAGE_DB, user.id, 60000);
    expect((await call('reset', { token: a, password: 'brand-new-password' })).body.error).toBe('bad_link');
    expect((await call('reset', { token: b, password: 'brand-new-password' })).status).toBe(200);
  });

  it('lets only the owner make a reset link for someone, and shows the key kind, never the key', async () => {
    const own = await owner();
    await admin(own.cookie, { action: 'invite', email: 'friend@example.com' });
    const friend = await call('signup', { email: 'friend@example.com', username: 'friend', password: 'longenough2' });

    expect((await admin(friend.cookie, { action: 'reset_link', email: 'owner@example.com' })).status).toBe(403);
    expect((await admin(own.cookie, { action: 'reset_link', email: 'nobody@example.com' })).status).toBe(404);
    const link = await admin(own.cookie, { action: 'reset_link', email: 'friend@example.com' });
    expect(link.body.url).toMatch(/^https:\/\/app\.test\/#reset=[0-9a-f]{64}$/);
    const done = await call('reset', { token: tokenOf(link.body.url), password: 'friends-new-pass' });
    expect(done.body.account.email).toBe('friend@example.com');

    env.SUPABASE_KEY = 'sb_secret_abc';
    const overview = await admin(own.cookie);
    expect(overview.body.safety).toEqual({ dbKey: 'server', resetEmail: false, use: { dbBytes: 0, trafficBytes: 0, level: 'ok' } });
    expect(JSON.stringify(overview.body)).not.toContain('sb_secret_abc');
  });
});

describe('helpers', () => {
  const jwt = (payload) => `x.${btoa(JSON.stringify(payload)).replace(/=+$/, '').replace(/\+/g, '-').replace(/\//g, '_')}.y`;
  it('tells Supabase key kinds apart', () => {
    expect(supabaseKeyKind(undefined)).toBe('missing');
    expect(supabaseKeyKind('sb_secret_123')).toBe('server');
    expect(supabaseKeyKind('sb_publishable_123')).toBe('public');
    expect(supabaseKeyKind(jwt({ role: 'service_role' }))).toBe('server');
    expect(supabaseKeyKind(jwt({ role: 'anon' }))).toBe('public');
    expect(supabaseKeyKind('nonsense')).toBe('unknown');
  });

  it('writes the email and reports a failed send', async () => {
    const mail = resetEmail('https://a.test/#reset=abc');
    expect(mail.text).toContain('https://a.test/#reset=abc');
    expect(mail.html).toContain('href="https://a.test/#reset=abc"');
    expect(await sendEmail({}, { to: 'x' })).toBe(false);
    const env2 = { EMAIL_API_TOKEN: 't', EMAIL_FROM: 'f@a.test', CF_ACCOUNT_ID: 'a' };
    expect(await sendEmail(env2, { to: 'x' }, async () => new Response('', { status: 403 }))).toBe(false);
    expect(await sendEmail(env2, { to: 'x' }, async () => { throw new Error('down'); })).toBe(false);
  });
});
