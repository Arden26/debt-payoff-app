import { describe, it, expect, beforeEach } from 'vitest';
import { createRequire } from 'node:module';
import { MAX_FAILED_ATTEMPTS, MAX_FAILED_ALL_ADDRESSES } from '../../../server/auth.js';
import { makeCode, normalizeCode, ALPHABET } from '../../../server/recovery.js';
import { onRequest as authRoute } from '../../../functions/api/auth/[action].js';

// Vite doesn't know node:sqlite yet, so load it through Node's own require.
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
  return { prepare: (q) => stmt(q), batch: async (list) => Promise.all(list.map((s) => s.run())) };
}

let env;
beforeEach(() => {
  if (DatabaseSync) env = { USAGE_DB: fakeD1(), ADMIN_EMAIL: 'owner@example.com' };
});

/** `jar` collects cookies like a browser would, so two jars are two devices. */
async function call(action, body, { jar = {}, ip = '1.1.1.1' } = {}) {
  const headers = { 'Content-Type': 'application/json', 'CF-Connecting-IP': ip };
  const cookie = Object.entries(jar).map(([k, v]) => `${k}=${v}`).join('; ');
  if (cookie) headers.Cookie = cookie;
  const request = new Request(`https://app.test/api/auth/${action}`, {
    method: action === 'me' ? 'GET' : 'POST', headers, body: action === 'me' ? undefined : JSON.stringify(body || {}),
  });
  const res = await authRoute({ request, env, params: { action } });
  for (const c of res.headers.getSetCookie()) {
    const [k, v] = c.split(';')[0].split('=');
    jar[k] = v;
  }
  return { status: res.status, body: await res.json() };
}

const PW = 'longenough1';
const signUp = (jar) => call('signup', { email: 'owner@example.com', username: 'owner', password: PW }, { jar });

describe('codes', () => {
  it('uses only letters that can be copied by hand', () => {
    const code = makeCode();
    expect(code).toMatch(new RegExp(`^([${ALPHABET}]{4}-){3}[${ALPHABET}]{4}$`));
    expect(makeCode()).not.toBe(code);
    expect(normalizeCode(' abcd-efgh jkmn-pqrs ')).toBe('ABCDEFGHJKMNPQRS');
  });
});

withDb('forgot password with a recovery code', () => {
  it('gives one at sign-up, sets a new password with it once, and signs other devices out', async () => {
    const phone = {};
    const { body } = await signUp(phone);
    expect(body.recovery).toBeTruthy();
    expect(body.account.recovery).toBe(true);

    const laptop = {};
    const typed = body.recovery.toLowerCase().replace(/-/g, ' ');
    const used = await call('recover', { login: 'owner', code: typed, password: 'brand-new-pass' }, { jar: laptop });
    expect(used.status).toBe(200);
    expect(used.body.recovery).not.toBe(body.recovery);
    expect((await call('me', null, { jar: phone })).status).toBe(401);
    expect((await call('me', null, { jar: laptop })).status).toBe(200);
    expect((await call('login', { login: 'owner', password: PW })).status).toBe(401);
    expect((await call('login', { login: 'owner', password: 'brand-new-pass' })).status).toBe(200);

    const again = await call('recover', { login: 'owner', code: body.recovery, password: 'another-pass-1' });
    expect(again).toMatchObject({ status: 400, body: { error: 'bad_code' } });
  });

  it('says the same thing for a wrong code and an unknown account, and limits guesses', async () => {
    await signUp({});
    const bad = { code: 'AAAA-AAAA-AAAA-AAAA', password: 'brand-new-pass' };
    expect((await call('recover', { login: 'nobody', ...bad })).body.error).toBe('bad_code');
    for (let i = 1; i < MAX_FAILED_ATTEMPTS; i++) expect((await call('recover', { login: 'owner', ...bad })).body.error).toBe('bad_code');
    expect((await call('recover', { login: 'owner', ...bad })).status).toBe(429);
  });

  it('replaces the code only with the password', async () => {
    const jar = {};
    const first = (await signUp(jar)).body.recovery;
    expect((await call('recovery_new', { password: 'nope-nope-nope' }, { jar })).status).toBe(403);
    const next = (await call('recovery_new', { password: PW }, { jar })).body.recovery;
    expect((await call('recover', { login: 'owner', code: first, password: 'brand-new-pass' })).status).toBe(400);
    expect((await call('recover', { login: 'owner', code: next, password: 'brand-new-pass' })).status).toBe(200);
  });
});

withDb('wrong guesses and the owner', () => {
  const guess = (ip) => call('login', { login: 'owner', password: 'wrong-password' }, { ip });

  it('locks the guesser’s address, not the owner', async () => {
    await signUp({});
    for (let i = 0; i < MAX_FAILED_ATTEMPTS; i++) await guess('6.6.6.6');
    expect((await guess('6.6.6.6')).status).toBe(429);
    expect((await call('login', { login: 'owner', password: PW }, { ip: '2.2.2.2' })).status).toBe(200);
  });

  it('after guesses from many addresses, only browsers that signed in before get through', async () => {
    const phone = {};
    await signUp(phone);
    for (let i = 0; i < MAX_FAILED_ALL_ADDRESSES; i++) await guess(`9.9.9.${i}`);
    expect((await call('login', { login: 'owner', password: PW }, { ip: '3.3.3.3' })).status).toBe(429);
    delete phone.fos_session;
    expect((await call('login', { login: 'owner', password: PW }, { jar: phone, ip: '3.3.3.3' })).status).toBe(200);
  });
});
