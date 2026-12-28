/** Sign in with Trailhead and combining accounts, through the real handlers with a pretend Trailhead and Supabase. */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { createRequire } from 'node:module';
import { onRequest as authRoute } from '../../../functions/api/auth/[action].js';
import { onRequest as stepRoute } from '../../../functions/api/auth/trailhead/[step].js';
import { ISSUER, forgetKeys, freshSignIn, reportStatus, verifyIdToken } from '../../../server/trailhead.js';
import { onRequest as adminRoute } from '../../../functions/api/admin.js';
import { approveRequest, setSignupMode } from '../../../server/signupAccess.js';
import { purgeOldMerges } from '../../../server/accountMerge.js';
import { listBackups } from '../../../server/backups.js';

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
  return { prepare: (q) => stmt(q), batch: async (list) => { const out = []; for (const s of list) out.push(await s.run()); return out; } };
}

const ORIGIN = 'https://financeos.spotterlink.app';
const OLD_ORIGIN = 'https://debt-payoff-app.pages.dev';
const PW = 'longenough1';
const b64 = (x) => Buffer.from(typeof x === 'string' ? x : JSON.stringify(x)).toString('base64url');
const keys = await crypto.subtle.generateKey({ name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' }, true, ['sign', 'verify']);
const jwk = { ...(await crypto.subtle.exportKey('jwk', keys.publicKey)), kid: 'k1' };
async function sign(claims, header = {}) {
  const body = `${b64({ alg: 'RS256', kid: 'k1', ...header })}.${b64(claims)}`;
  const sig = await crypto.subtle.sign('RSASSA-PKCS1-v1_5', keys.privateKey, new TextEncoder().encode(body));
  return `${body}.${Buffer.from(sig).toString('base64url')}`;
}
const goodClaims = (over = {}) => ({ iss: ISSUER, aud: 'financeos', exp: Date.now() / 1000 + 300, iat: Date.now() / 1000, sub: 'th-1', nonce: 'n', ...over });

let env;
let cloud; // session_id → data
let person; // who is signed in at Trailhead
let sent; // what we sent Trailhead
let nonce;

beforeEach(() => {
  if (!DatabaseSync) return;
  forgetKeys();
  cloud = new Map();
  sent = [];
  person = { sub: 'th-1', email: 'me@trailhead.test', name: 'Me' };
  env = {
    USAGE_DB: fakeD1(), ADMIN_EMAIL: 'owner@example.com', ADMIN_SYNC_CODE: 'abc-123456', TRAILHEAD_CLIENT_SECRET: 's3cret',
    TRAILHEAD_STATUS_TOKEN: 'tok', ENVIRONMENT: 'production', SUPABASE_URL: 'https://db.test', SUPABASE_KEY: 'k',
  };
  vi.stubGlobal('fetch', async (input, init = {}) => {
    const url = new URL(String(input));
    const reply = (body, status = 200) => new Response(JSON.stringify(body), { status });
    if (url.pathname.endsWith('/jwks.json')) return reply({ keys: [jwk] });
    if (url.pathname === '/oauth/token') {
      sent.push(Object.fromEntries(new URLSearchParams(init.body)));
      return reply({ access_token: 'at', id_token: await sign(goodClaims({ ...person, nonce })) });
    }
    if (url.pathname === '/api/status') { sent.push(JSON.parse(init.body)); return reply({ ok: true }); }
    if (url.pathname === '/rest/v1/sessions') {
      const id = url.searchParams.get('session_id')?.replace('eq.', '');
      if (init.method === 'POST') { const row = JSON.parse(init.body); cloud.set(row.session_id, row.data); return reply([]); }
      if (init.method === 'DELETE') { cloud.delete(id); return reply([]); }
      const at = url.searchParams.get('data->>updatedAt');
      if (init.method === 'PATCH') {
        if (!cloud.has(id) || (at && at !== `eq.${cloud.get(id).updatedAt}`)) return reply([]);
        cloud.set(id, JSON.parse(init.body).data);
        return reply([{ session_id: id }]);
      }
      return reply(cloud.has(id) ? [{ data: cloud.get(id) }] : []);
    }
    throw new Error(`unexpected ${url}`);
  });
});
afterEach(() => vi.unstubAllGlobals());

/** A browser: keeps its cookies between calls. */
function browser(origin = ORIGIN) {
  const jar = new Map();
  async function send(path, { body, method } = {}) {
    const url = new URL(path, origin);
    const how = method ?? (body ? 'POST' : 'GET');
    const headers = { Cookie: [...jar].map(([k, v]) => `${k}=${v}`).join('; ') };
    const request = new Request(url, { method: how, headers, body: body ? JSON.stringify(body) : undefined });
    const parts = url.pathname.split('/').slice(3);
    const res = parts[0] === 'trailhead'
      ? await stepRoute({ request, env, params: { step: parts[1] } })
      : await authRoute({ request, env, params: { action: parts[0] } });
    for (const c of res.headers.getSetCookie()) {
      const [k, v] = c.split(';')[0].split(/=(.*)/s);
      if (v) jar.set(k, v); else jar.delete(k);
    }
    const text = await res.text();
    return { status: res.status, to: res.headers.get('Location'), body: text && text[0] === '{' ? JSON.parse(text) : null };
  }
  const api = {
    jar,
    get: (p) => send(`/api/auth/${p}`),
    post: (p, body = {}) => send(`/api/auth/${p}`, { body }),
    /** Goes to Trailhead and back. Resolves to what the app is told happened. */
    async trip(to) {
      const url = new URL(to ?? (await api.get('trailhead/start')).to);
      nonce = url.searchParams.get('nonce');
      const res = await send(`/api/auth/trailhead/callback?code=c&state=${url.searchParams.get('state')}`);
      return new URL(res.to, origin).searchParams.get('trailhead');
    },
  };
  return api;
}
async function signUp(email, username) {
  await env.USAGE_DB.prepare('CREATE TABLE IF NOT EXISTS invites (email TEXT PRIMARY KEY, created_at INTEGER NOT NULL)').run();
  await env.USAGE_DB.prepare('INSERT INTO invites (email, created_at) VALUES (?1, 1) ON CONFLICT DO NOTHING').bind(email).run();
  const b = browser();
  const res = await b.post('signup', { email, username, password: PW });
  expect(res.status).toBe(200);
  return Object.assign(b, { account: res.body.account, recovery: res.body.recovery });
}
const connect = async (b) => b.trip((await b.post('trailhead/connect', { password: PW })).body.url);

withDb('the ID token', () => {
  it('is accepted only when everything checks out', async () => {
    expect((await verifyIdToken(await sign(goodClaims()), 'n')).sub).toBe('th-1');
    const bad = [
      goodClaims({ iss: 'https://evil.test' }), goodClaims({ aud: 'other' }), goodClaims({ aud: ['financeos', 'other'] }),
      goodClaims({ exp: Date.now() / 1000 - 120 }), goodClaims({ nonce: 'other' }), goodClaims({ sub: '' }), goodClaims({ iat: Date.now() / 1000 + 900 }),
    ];
    for (const c of bad) await expect(verifyIdToken(await sign(c), 'n')).rejects.toThrow();
    const [h, , s] = (await sign(goodClaims())).split('.');
    await expect(verifyIdToken(`${h}.${b64(goodClaims({ sub: 'someone-else' }))}.${s}`, 'n')).rejects.toThrow('signature');
    await expect(verifyIdToken(await sign(goodClaims(), { alg: 'none' }), 'n')).rejects.toThrow('alg');
    await expect(verifyIdToken(await sign(goodClaims(), { kid: 'nope' }), 'n')).rejects.toThrow('key');
  });
});

withDb('signing in', () => {
  it('is hidden without the secret, and points to the main address from the others', async () => {
    expect((await browser().get('me')).body.trailhead).toBe(true);
    const old = browser(OLD_ORIGIN);
    expect((await old.get('me')).body.trailhead).toBe('elsewhere');
    expect((await old.get('trailhead/start')).status).toBe(404);
    expect((await old.get('trailhead/start?for=reset')).status).toBe(404);
    await signUp('a@x.test', 'aaa');
    expect((await old.post('login', { login: 'aaa', password: PW })).body.account.trailhead).toEqual({ linked: false, elsewhere: true });
    delete env.TRAILHEAD_CLIENT_SECRET;
    expect((await browser().get('me')).body.trailhead).toBeUndefined();
    expect((await browser().get('trailhead/start')).status).toBe(404);
  });

  it('sends PKCE, state and nonce, and only takes back its own trip, once', async () => {
    const b = browser();
    const url = new URL((await b.get('trailhead/start')).to);
    expect(url.origin + url.pathname).toBe(`${ISSUER}/oauth/authorize`);
    expect(Object.fromEntries(url.searchParams)).toMatchObject({ client_id: 'financeos', redirect_uri: `${ORIGIN}/api/auth/trailhead/callback`, code_challenge_method: 'S256', scope: 'openid profile email' });
    nonce = url.searchParams.get('nonce');
    const back = `trailhead/callback?code=c&state=${url.searchParams.get('state')}`;
    expect((await browser().get(back)).to).toContain('trailhead=expired');
    expect((await b.get('trailhead/callback?code=c&state=wrong')).to).toContain('trailhead=expired');
    expect((await b.get(back)).to).toContain('trailhead=expired'); // the wrong state used it up
    expect(sent).toEqual([]);
    expect(await b.trip()).toBe('new');
    const digest = Buffer.from(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(sent[0].code_verifier))).toString('base64url');
    expect(digest).toHaveLength(43);
    expect(sent[0]).toMatchObject({ grant_type: 'authorization_code', client_id: 'financeos', client_secret: 's3cret' });
  });

  it('never joins accounts because the emails match, but does with the password', async () => {
    await signUp('me@trailhead.test', 'mee');
    const b = browser();
    expect(await b.trip()).toBe('new');
    expect((await b.get('me')).status).toBe(401);
    expect((await b.get('trailhead/person')).body).toMatchObject({ email: 'me@trailhead.test' });
    expect((await b.post('login', { login: 'mee', password: 'wrong-password', trailhead: true })).status).toBe(401);
    expect((await b.post('login', { login: 'mee', password: PW, trailhead: true })).body.account.trailhead.linked).toBe(true);
    const again = browser();
    expect(await again.trip()).toBe('in');
    expect((await again.get('me')).body.account.username).toBe('mee');
  });

  it('follows who can join: invite only, invited, ask first, open', async () => {
    const join = (b, email = 'me@trailhead.test') => b.post('signup', { email, username: 'mee', trailhead: true });
    const b = browser();
    await b.trip();
    expect((await join(b)).body.error).toBe('not_invited');

    await setSignupMode(env.USAGE_DB, 'approval');
    expect((await join(b)).body).toEqual({ requested: true });
    expect(await browser().trip()).toBe('waiting');
    await approveRequest(env.USAGE_DB, env, 'me@trailhead.test');
    const c = browser();
    expect(await c.trip()).toBe('in');
    expect((await c.get('me')).body.account).toMatchObject({ password: false, recovery: false });
    expect((await c.post('recovery_new', {})).body.recovery).toBeTruthy();
    expect((await c.post('recovery_new', {})).status).toBe(403); // only the first one is free

    person = { sub: 'th-2', email: 'two@trailhead.test' };
    await setSignupMode(env.USAGE_DB, 'open');
    const d = browser();
    await d.trip();
    const made = await d.post('signup', { email: 'two@trailhead.test', username: 'two', trailhead: true });
    expect(made.body).toMatchObject({ account: { username: 'two', password: false, trailhead: { linked: true } } });
    // The recovery code sets the first password.
    expect((await browser().post('recover', { login: 'two', code: made.body.recovery, password: PW })).status).toBe(200);
    expect((await d.post('login', { login: 'two', password: PW })).body.account.password).toBeUndefined();
  });

  it('needs a real trip to sign up without a password', async () => {
    await setSignupMode(env.USAGE_DB, 'open');
    expect((await browser().post('signup', { email: 'x@y.zz', username: 'xyz', trailhead: true })).body.error).toBe('trailhead_expired');
  });

  it('obeys app_access and a refusal', async () => {
    await setSignupMode(env.USAGE_DB, 'open');
    person.app_access = 'invite_required';
    const b = browser();
    expect(await b.trip()).toBe('new');
    expect((await b.post('signup', { email: 'me@trailhead.test', username: 'mee', trailhead: true })).body.error).toBe('trailhead_existing_only');
    person.app_access = 'blocked';
    expect(await browser().trip()).toBe('blocked');
    const c = browser();
    const state = new URL((await c.get('trailhead/start')).to).searchParams.get('state');
    expect((await c.get(`trailhead/callback?error=access_denied&state=${state}`)).to).toContain('trailhead=denied');
  });
});

withDb('connecting from Settings', () => {
  it('needs the password, and can be undone', async () => {
    const b = await signUp('a@x.test', 'aaa');
    expect((await b.post('trailhead/connect', { password: 'not-it-at-all' })).status).toBe(403);
    expect(await connect(b)).toBe('connected');
    expect((await b.get('trailhead/status')).body).toMatchObject({ linked: true, email: 'me@trailhead.test', merge: null });
    expect((await b.post('trailhead/connect', { password: PW })).body.error).toBe('already_connected');
    expect((await b.post('trailhead/disconnect', { password: PW })).status).toBe(200);
    expect(await browser().trip()).toBe('new');
  });

  it('doesn’t connect an account that signed out or changed on the way', async () => {
    const b = await signUp('a@x.test', 'aaa');
    const { url } = (await b.post('trailhead/connect', { password: PW })).body;
    await b.post('login', { login: (await signUp('b@x.test', 'bbb')).account.username, password: PW });
    expect(await b.trip(url)).toBe('expired');
  });
});

withDb('forgot password through Trailhead', () => {
  const NEW = 'a-brand-new-one';
  const now = () => Math.floor(Date.now() / 1000);
  const start = async (b) => (await b.get('trailhead/start?for=reset')).to;
  /** Goes to Trailhead, signs in there again, and comes back. */
  async function trip(b, over = {}) {
    const to = await start(b);
    person = { sub: 'th-1', email: 'me@trailhead.test', auth_time: now(), ...over };
    return b.trip(to);
  }
  const choose = (b, password = NEW) => b.post('reset', { trailhead: true, password });
  const canUse = async (login, password) => (await browser().post('login', { login, password })).status === 200;
  async function connected(email = 'a@x.test', name = 'aaa') {
    const b = await signUp(email, name);
    expect(await connect(b)).toBe('connected');
    return b;
  }

  it('asks Trailhead to check the person again; an ordinary sign-in doesn’t', async () => {
    const b = browser();
    expect(new URL(await start(b)).searchParams.get('prompt')).toBe('login');
    expect(new URL((await b.get('trailhead/start')).to).searchParams.get('prompt')).toBeNull();
  });

  it('sets the new password, ends every other session, and works once', async () => {
    const other = await connected();
    const b = browser();
    expect(await trip(b)).toBe('reset');
    expect((await b.get('me')).status).toBe(401); // coming back signs nobody in
    expect((await choose(b, 'short')).body.error).toBe('weak_password'); // and doesn't use it up
    const done = await choose(b);
    expect(done.body).toMatchObject({ account: { username: 'aaa', trailhead: { linked: true } } });
    expect(done.body.recovery).toBeTruthy();
    expect((await b.get('me')).status).toBe(200);
    expect((await other.get('me')).status).toBe(401);
    expect(await canUse('aaa', PW)).toBe(false);
    expect(await canUse('aaa', NEW)).toBe(true);
    expect((await browser().post('recover', { login: 'aaa', code: other.recovery, password: 'yet-another-one' })).status).toBe(400);
    expect((await choose(b, 'one-more-time-x')).body.error).toBe('trailhead_expired');
  });

  it('refuses a sign-in from before we asked, or one that doesn’t say when', async () => {
    await connected();
    for (const auth_time of [now() - 5, now() - 86400, undefined, null, 'now', now() + 3600]) {
      const b = browser();
      expect(await trip(b, { auth_time })).toBe('stale');
      expect(b.jar.has('fos_th_next')).toBe(false);
    }
    expect(await canUse('aaa', PW)).toBe(true);
    const flow = { startedAt: 1000900 };
    expect(freshSignIn(flow, 1000, 1001000)).toBe(true); // the same second
    expect(freshSignIn(flow, 999, 1001000)).toBe(false);
    expect(freshSignIn({}, 1000, 1001000)).toBe(false);
  });

  it('refuses a Trailhead account that isn’t connected, even with the same email', async () => {
    await connected('me@trailhead.test', 'mee');
    const b = browser();
    expect(await trip(b, { sub: 'th-2' })).toBe('noreset');
    expect((await choose(b)).status).toBe(400);
    expect((await b.get('trailhead/person')).status).toBe(404);
  });

  it('never opens the owner’s account, and says the same as for one that isn’t connected', async () => {
    await connected('owner@example.com', 'boss');
    const b = browser();
    expect(await trip(b)).toBe('noreset');
    expect((await choose(b)).status).toBe(400);
    expect(await canUse('boss', PW)).toBe(true);
  });

  it('refuses a used or foreign state, and an ID token made for another trip', async () => {
    await connected();
    const b = browser();
    const to = new URL(await start(b));
    person.auth_time = now();
    nonce = to.searchParams.get('nonce');
    const back = `trailhead/callback?code=c&state=${to.searchParams.get('state')}`;
    expect((await browser().get(back)).to).toContain('trailhead=expired');
    expect((await b.get(back)).to).toContain('trailhead=reset');
    expect((await b.get(back)).to).toContain('trailhead=expired');
    const c = browser();
    const next = new URL(await start(c)); // the pretend Trailhead still answers with the first nonce
    expect((await c.get(`trailhead/callback?code=c&state=${next.searchParams.get('state')}`)).to).toContain('trailhead=error');
    expect((await choose(c)).status).toBe(400);
  });

  it('an ordinary Trailhead sign-in can’t be used to change the password', async () => {
    await connected();
    const b = browser();
    person.auth_time = now();
    expect(await b.trip()).toBe('in');
    expect((await choose(b)).body.error).toBe('trailhead_expired');
    const c = browser();
    person.sub = 'th-9';
    expect(await c.trip()).toBe('new');
    expect((await choose(c)).body.error).toBe('trailhead_expired');
  });

  it('checks the connection again at the last step', async () => {
    const a = await connected();
    const b = browser();
    expect(await trip(b)).toBe('reset');
    expect((await a.post('trailhead/disconnect', { password: PW })).status).toBe(200);
    expect((await choose(b)).body.error).toBe('trailhead_expired');
    expect(await canUse('aaa', PW)).toBe(true);
  });

  it('stops after ten refusals', async () => {
    await connected();
    for (let i = 0; i < 10; i++) expect(await trip(browser(), { auth_time: 1 })).toBe('stale');
    expect(await trip(browser())).toBe('locked');
  });

  it('gives an account that only ever used Trailhead its first password', async () => {
    await setSignupMode(env.USAGE_DB, 'open');
    const b = browser();
    await b.trip();
    await b.post('signup', { email: 'me@trailhead.test', username: 'mee', trailhead: true });
    expect((await b.post('trailhead/disconnect', { password: 'x' })).body.error).toBe('set_password_first');
    expect(await trip(b)).toBe('reset');
    expect((await choose(b)).status).toBe(200);
    expect(await canUse('mee', NEW)).toBe(true);
  });
});

withDb('what the security review asked for', () => {
  const NEW = 'a-brand-new-one';
  const fresh = () => Math.floor(Date.now() / 1000);
  const db = () => env.USAGE_DB;
  const count = async (table) => (await db().prepare(`SELECT COUNT(*) AS n FROM ${table}`).first()).n;
  async function readyToChoose(b) {
    const { to } = await b.get('trailhead/start?for=reset');
    person.auth_time = fresh();
    expect(await b.trip(to)).toBe('reset');
  }
  const choose = (b) => b.post('reset', { trailhead: true, password: NEW });

  it('the owner’s one tap needs a browser that used the password before', async () => {
    const boss = await signUp('owner@example.com', 'boss');
    await connect(boss);
    const thief = browser();
    expect(await thief.trip()).toBe('device');
    expect((await thief.get('me')).status).toBe(401);
    await boss.post('logout');
    expect(await boss.trip()).toBe('in');
    await thief.post('login', { login: 'boss', password: PW });
    await thief.post('logout');
    expect(await thief.trip()).toBe('in');
  });

  it('the admin panel makes no reset link for the owner', async () => {
    await signUp('owner@example.com', 'boss');
    await signUp('a@x.test', 'aaa');
    const ask = (email) => adminRoute({
      request: new Request(`${ORIGIN}/api/admin`, { method: 'POST', body: JSON.stringify({ action: 'reset_link', email }) }),
      env, data: { account: { email: 'owner@example.com', role: 'admin' } },
    });
    expect((await ask('owner@example.com')).status).toBe(403);
    expect((await ask('a@x.test')).status).toBe(200);
  });

  for (const how of ['trailhead', 'recovery code', 'password change', 'reset link']) {
    it(`a merge begun with the old password dies with it (${how})`, async () => {
      const victim = await signUp('a@x.test', 'aaa');
      await connect(victim);
      const thief = await signUp('t@x.test', 'ttt');
      expect((await thief.post('trailhead/merge_other', { proof: PW, login: 'aaa', password: PW })).status).toBe(200);
      const waiting = browser();
      await readyToChoose(waiting);
      const b = browser();
      let res;
      if (how === 'trailhead') { await readyToChoose(b); res = await choose(b); }
      if (how === 'recovery code') res = await b.post('recover', { login: 'aaa', code: victim.recovery, password: NEW });
      if (how === 'password change') res = await victim.post('password', { current: PW, password: NEW });
      if (how === 'reset link') {
        const { createResetToken } = await import('../../../server/passwordReset.js');
        const { id } = await db().prepare("SELECT id FROM users WHERE username = 'aaa'").first();
        res = await b.post('reset', { token: await createResetToken(db(), id, 60000), password: NEW });
      }
      expect(res.status).toBe(200);
      expect((await thief.post('trailhead/merge_preview')).body.error).toBe('merge_gone');
      expect((await waiting.post('reset', { trailhead: true, password: 'the-second-reset' })).body.error).toBe('trailhead_expired');
    });
  }

  it('a step works once, even for a browser that keeps its cookie', async () => {
    const a = await signUp('a@x.test', 'aaa');
    await connect(a);
    const b = browser();
    const { to } = await b.get('trailhead/start?for=reset');
    const flow = b.jar.get('fos_th');
    person.auth_time = fresh();
    expect(await b.trip(to)).toBe('reset');
    b.jar.set('fos_th', flow);
    expect(await b.trip(to)).toBe('expired');
    const step = b.jar.get('fos_th_next');
    expect((await choose(b)).status).toBe(200);
    b.jar.set('fos_th_next', step);
    expect((await choose(b)).body.error).toBe('trailhead_expired');
  });

  it('a step is only good for its own kind, and for ten minutes', async () => {
    const a = await signUp('a@x.test', 'aaa');
    await connect(a);
    const b = browser();
    await readyToChoose(b);
    await db().prepare("UPDATE trailhead_steps SET kind = 'merge' WHERE kind = 'reset'").run();
    expect((await choose(b)).body.error).toBe('trailhead_expired');
    const c = browser();
    await readyToChoose(c);
    const left = (await db().prepare("SELECT expires_at FROM trailhead_steps WHERE kind = 'reset'").first()).expires_at - Date.now();
    expect(left).toBeLessThanOrEqual(600000);
    await db().prepare('UPDATE trailhead_steps SET expires_at = ?1').bind(Date.now() - 1).run();
    expect((await choose(c)).body.error).toBe('trailhead_expired');
  });

  it('leaves 30 minutes at Trailhead, then has to start again', async () => {
    const a = await signUp('a@x.test', 'aaa');
    await connect(a);
    const b = browser();
    const { to } = await b.get('trailhead/start?for=reset');
    const left = async () => (await db().prepare("SELECT expires_at FROM trailhead_steps WHERE kind = 'flow'").first()).expires_at - Date.now();
    expect(await left()).toBeGreaterThan(20 * 60000);
    expect(await left()).toBeLessThanOrEqual(30 * 60000);
    await db().prepare("UPDATE trailhead_steps SET expires_at = ?1 WHERE kind = 'flow'").bind(Date.now() - 1).run();
    person.auth_time = fresh();
    expect(await b.trip(to)).toBe('expired');
  });

  it('checks for the owner again at the last step', async () => {
    const a = await signUp('a@x.test', 'aaa');
    await connect(a);
    const b = browser();
    await readyToChoose(b);
    env.ADMIN_EMAIL = 'a@x.test';
    expect((await choose(b)).body.error).toBe('trailhead_expired');
  });

  it('locks by address and by Trailhead account, each on its own', async () => {
    const a = await signUp('a@x.test', 'aaa');
    await connect(a);
    const win = Math.floor(Date.now() / 900000);
    for (const key of ['ip:local', 'trailhead_reset:th-1']) {
      await db().prepare('DELETE FROM auth_attempts').run();
      await db().prepare('INSERT INTO auth_attempts (key, win, count) VALUES (?1, ?2, 10)').bind(key, win).run();
      const b = browser();
      const { to } = await b.get('trailhead/start?for=reset');
      person.auth_time = fresh();
      expect(await b.trip(to)).toBe('locked');
    }
    await db().prepare('DELETE FROM auth_attempts').run();
    const c = browser();
    await readyToChoose(c);
    await db().prepare("INSERT INTO auth_attempts (key, win, count) VALUES ('ip:local', ?1, 10)").bind(win).run();
    expect((await choose(c)).status).toBe(429);
  });

  it('forgets remembered devices and reset links too', async () => {
    const a = await signUp('a@x.test', 'aaa');
    await connect(a);
    const { createResetToken } = await import('../../../server/passwordReset.js');
    const { id } = await db().prepare('SELECT id FROM users').first();
    await createResetToken(db(), id, 60000);
    const b = browser();
    await readyToChoose(b);
    expect((await choose(b)).status).toBe(200);
    expect(await count('password_resets')).toBe(0);
    expect(await count('known_devices')).toBe(1); // this browser
    expect(await count('auth_sessions')).toBe(1);
  });

  it('a right recovery code never counts as a wrong try', async () => {
    const a = await signUp('a@x.test', 'aaa');
    await signUp('b@x.test', 'bbb');
    for (let i = 0; i < 12; i++) expect((await a.post('trailhead/merge_other', { proof: a.recovery, login: 'bbb', password: PW })).status).toBe(200);
  });
});

withDb('I have another account', () => {
  async function pair() {
    const a = await signUp('a@x.test', 'aaa');
    const b = await signUp('b@x.test', 'bbb');
    for (const x of [a, b]) cloud.set(x.account.sessionId, { updatedAt: 10, transactions: [{ id: `t-${x.account.username}`, type: 'expense', name: 'Coffee', amount: 5, date: '2026-12-01' }] });
    return { a, b };
  }
  const ask = (x, over) => x.post('trailhead/merge_other', { proof: PW, login: 'bbb', password: PW, ...over });

  it('needs both accounts’ own proof', async () => {
    const { a } = await pair();
    expect((await browser().post('trailhead/merge_other', { proof: PW, login: 'bbb', password: PW })).status).toBe(401);
    expect((await ask(a, { proof: 'not-this-one' })).body.error).toBe('wrong_password');
    expect((await ask(a, { password: 'not-this-one' })).body.error).toBe('wrong');
    expect((await ask(a, { login: 'nobody', password: PW })).body.error).toBe('wrong');
    expect((await ask(a, { login: 'aaa' })).body.error).toBe('same_account');
    expect((await a.post('trailhead/merge_preview')).body.error).toBe('merge_gone');
    expect((await ask(a, { proof: a.recovery })).status).toBe(200);
  });

  it('combines them without duplicates and keeps the connection', async () => {
    const { a, b } = await pair();
    await connect(a);
    expect((await ask(a)).status).toBe(200);
    const p = (await a.post('trailhead/merge_preview')).body;
    const keepId = p.accounts.find((x) => x.name === '@bbb').id;
    const q = (await a.post('trailhead/merge_preview', { keepId })).body;
    expect((await a.post('trailhead/merge', { keepId, seen: q.seen })).status).toBe(200);
    expect(cloud.get(b.account.sessionId).transactions).toHaveLength(1);
    expect((await a.get('me')).body.account).toMatchObject({ username: 'bbb', trailhead: { linked: true } });
  });

  it('refuses two accounts that each have a Trailhead, before anything is written', async () => {
    const { a, b } = await pair();
    await connect(a);
    expect((await ask(a)).status).toBe(200); // b connects its own while a is choosing
    person = { sub: 'th-2', email: 'two@trailhead.test' };
    await connect(b);
    const p = (await a.post('trailhead/merge_preview')).body;
    const before = structuredClone([...cloud]);
    expect((await a.post('trailhead/merge', { keepId: p.keepId, seen: p.seen })).body.error).toBe('merge_links');
    expect([...cloud]).toEqual(before);
    expect((await ask(a)).body.error).toBe('merge_links');
  });
});

withDb('combining two accounts', () => {
  const coffee = (id) => ({ id, type: 'expense', name: 'Coffee', amount: 5, date: '2026-12-01' });
  /** a: a regular account. b: another, joined to Trailhead. a then connects Trailhead. */
  async function two() {
    const b = await signUp('b@x.test', 'bbb');
    await connect(b);
    const a = await signUp('a@x.test', 'aaa');
    cloud.set(a.account.sessionId, { updatedAt: 10, transactions: [coffee('a1')], debts: [], settings: { currency: 'USD' } });
    cloud.set(b.account.sessionId, { updatedAt: 20, transactions: [coffee('b1'), { ...coffee('b2'), name: 'Rent' }], debts: [{ id: 'd', name: 'Loan', balance: 90 }] });
    const originals = structuredClone([...cloud]);
    expect(await connect(a)).toBe('merge');
    return { a, b, originals };
  }
  const idOf = (preview, name) => preview.accounts.find((x) => x.name === name).id;

  it('shows nothing until the other account is proven too', async () => {
    const { a } = await two();
    expect((await a.post('trailhead/merge_preview')).body.error).toBe('wrong_proof');
    expect((await a.post('trailhead/merge', { keepId: 'x', seen: {} })).body.error).toBe('wrong_proof');
    expect((await a.post('trailhead/merge_open', { proof: 'not-it-at-all' })).status).toBe(403);
    expect((await a.post('trailhead/merge_open', { proof: PW })).status).toBe(200);
    expect((await a.post('trailhead/merge_preview')).body.accounts).toHaveLength(2);
  });

  it('takes the recovery code as proof, and stops guessing', async () => {
    const { a, b } = await two();
    for (let i = 0; i < 9; i++) await a.post('trailhead/merge_open', { proof: `wrong-guess-${i}` });
    const other = await two2(b);
    expect(other).toBe(true);
    async function two2() { return (await a.post('trailhead/merge_open', { proof: b.recovery.toLowerCase() })).status === 200; }
    await a.post('trailhead/merge_open', { proof: 'wrong-again-1' });
    expect((await a.post('trailhead/merge_open', { proof: PW })).status).toBe(429);
  });

  for (const keep of ['aaa', 'bbb']) {
    it(`keeps @${keep}, closes the other, and undo brings both back exactly`, async () => {
      const { a, b, originals } = await two();
      await a.post('trailhead/merge_open', { proof: PW });
      const first = (await a.post('trailhead/merge_preview')).body;
      expect(first.keepId).toBe(idOf(first, '@bbb')); // the fuller one
      const keepId = idOf(first, `@${keep}`);
      const p = (await a.post('trailhead/merge_preview', { keepId })).body;
      expect(p.matches).toMatchObject([{ list: 'transactions', combine: true }]);
      expect([...cloud]).toEqual(originals); // looking changes nothing

      expect((await a.post('trailhead/merge', { keepId, choices: {}, seen: p.seen })).status).toBe(200);
      const [kept, closed] = keep === 'aaa' ? [a, b] : [b, a];
      const now = cloud.get(kept.account.sessionId);
      expect(now.transactions).toHaveLength(2);
      expect(now.debts).toHaveLength(1);
      expect(cloud.get(closed.account.sessionId)).toEqual(originals.find(([k]) => k === closed.account.sessionId)[1]);
      expect((await a.get('me')).body.account).toMatchObject({ username: keep, trailhead: { linked: true } });
      if (keep === 'aaa') expect((await b.get('me')).status).toBe(401);
      expect(await browser().trip()).toBe('in');

      const old = await browser().post('login', { login: closed.account.username, password: PW });
      expect(old.body).toEqual({ error: 'merged', into: `@${keep}` });
      expect((await browser().post('recover', { login: closed.account.username, code: closed.recovery, password: 'another-long-one' })).status).toBe(400);

      const { merge } = (await a.get('trailhead/status')).body;
      expect(merge.name).toBe(`@${closed.account.username}`);
      expect((await a.post('trailhead/merge_undo', { id: merge.id })).body.ok).toBe(true);
      expect(await listBackups(env.USAGE_DB, kept.account.sessionId)).toHaveLength(1); // what it held until the undo
      const strip = ({ updatedAt, ...rest }) => rest; // eslint-disable-line no-unused-vars
      for (const [k, v] of originals) expect(strip(cloud.get(k))).toEqual(strip(v));
      expect((await browser().post('login', { login: 'aaa', password: PW })).status).toBe(200);
      expect((await browser().post('login', { login: 'bbb', password: PW })).body.account.trailhead.linked).toBe(true);
      expect((await a.post('trailhead/merge_undo', { id: merge.id })).status).toBe(409);
    });
  }

  it('stops when either account changed since the preview', async () => {
    const { a, b } = await two();
    await a.post('trailhead/merge_open', { proof: PW });
    const p = (await a.post('trailhead/merge_preview')).body;
    cloud.get(a.account.sessionId).updatedAt = 11;
    expect((await a.post('trailhead/merge', { keepId: p.keepId, seen: p.seen })).body.error).toBe('merge_changed');
    expect((await b.get('me')).status).toBe(200);
  });

  it('a failure half way closes nothing, and trying again finishes the job', async () => {
    const { a, b } = await two();
    await a.post('trailhead/merge_open', { proof: PW });
    const p = (await a.post('trailhead/merge_preview')).body;
    const db = env.USAGE_DB;
    const { batch } = db;
    let n = 0;
    db.batch = async (list) => { n += 1; if (cloud.get(b.account.sessionId).updatedAt > 20 && n > 1) throw new Error('down'); return batch(list); };
    expect((await a.post('trailhead/merge', { keepId: p.keepId, seen: p.seen })).status).toBe(503);
    db.batch = batch;
    const half = cloud.get(b.account.sessionId);
    expect(half.transactions).toHaveLength(2);
    expect((await a.get('me')).body.account.username).toBe('aaa');
    const again = (await a.post('trailhead/merge_preview', { keepId: p.keepId })).body;
    expect((await a.post('trailhead/merge', { keepId: p.keepId, seen: again.seen })).status).toBe(200);
    expect(cloud.get(b.account.sessionId).transactions).toHaveLength(2);
  });

  it('always keeps the owner’s account', async () => {
    const b = await signUp('b@x.test', 'bbb');
    await connect(b);
    const owner = await signUp('owner@example.com', 'boss');
    cloud.set(b.account.sessionId, { updatedAt: 1, transactions: [coffee('b1')] });
    expect(await connect(owner)).toBe('merge');
    await owner.post('trailhead/merge_open', { proof: PW });
    const p = (await owner.post('trailhead/merge_preview', { keepId: 'anything' })).body;
    expect(p).toMatchObject({ forced: true, keepId: idOf(p, '@boss') });
    expect((await owner.post('trailhead/merge', { keepId: idOf(p, '@bbb'), seen: p.seen })).body.error).toBe('merge_owner');
    expect((await owner.post('trailhead/merge', { keepId: p.keepId, seen: p.seen })).status).toBe(200);
    expect(cloud.get('abc-123456').transactions).toHaveLength(1);
  });

  it('deletes the closed account after 30 days, not before, and never one in use', async () => {
    const { a, b } = await two();
    await a.post('trailhead/merge_open', { proof: PW });
    const p = (await a.post('trailhead/merge_preview')).body;
    await a.post('trailhead/merge', { keepId: p.keepId, seen: p.seen });
    const count = async () => (await env.USAGE_DB.prepare('SELECT COUNT(*) AS n FROM users').first()).n;
    await purgeOldMerges(env, p.keepId, Date.now() + 29 * 86400000);
    expect(await count()).toBe(2);
    await purgeOldMerges(env, p.keepId, Date.now() + 31 * 86400000);
    expect(await count()).toBe(1);
    expect([...cloud.keys()]).toEqual([b.account.sessionId]);
    expect((await env.USAGE_DB.prepare('SELECT COUNT(*) AS n FROM account_merge_copies').first()).n).toBe(0);
  });
});

withDb('telling Trailhead who can join', () => {
  it('only when it changes', async () => {
    const db = env.USAGE_DB;
    expect(await reportStatus(env, db)).toBe(true);
    expect(await reportStatus(env, db)).toBe(false);
    await setSignupMode(db, 'approval');
    expect(await reportStatus(env, db)).toBe(true);
    expect(sent).toMatchObject([{ app: 'financeos', ready: true, signup_mode: 'invite' }, { signup_mode: 'ask' }]);
    delete env.TRAILHEAD_STATUS_TOKEN;
    await setSignupMode(db, 'open');
    expect(await reportStatus(env, db)).toBe(false);
  });
});
