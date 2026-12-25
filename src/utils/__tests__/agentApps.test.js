// Agent apps: one-tap sign-in tickets, connections, and the connector's one-minute data tokens.
import { createRequire } from 'node:module';
import { describe, it, expect, beforeEach } from 'vitest';
import {
  createLink, peekLink, spendLink, addApp, checkApp, listApps, removeAllApps, createDataToken, TICKET_MS,
} from '../../../server/connector.js';
import { onRequest as agents } from '../../../functions/api/agents.js';
import { onRequest as middleware } from '../../../functions/api/_middleware.js';
import { onRequest as connect } from '../../../functions/api/auth/connect.js';
import { ensureAuthSchema, createSession, hashPassword, COOKIE } from '../../../server/auth.js';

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
  return { prepare: (q) => stmt(q), batch: async (list) => { for (const s of list) await s.run(); } };
}

const T = 1_800_000_000_000;
let db;
beforeEach(async () => {
  if (!DatabaseSync) return;
  db = fakeD1();
  await ensureAuthSchema(db);
  for (const [id, role] of [['u1', 'admin'], ['u2', 'user']]) {
    await db.prepare('INSERT INTO users (id, email, pw, role, session_id, created_at) VALUES (?1, ?2, ?3, ?4, ?5, 0)').bind(id, `${id}@example.com`, 'x', role, `space-${id}`).run();
  }
});

withDb('one-tap sign-in tickets', () => {
  it('work once, for ten minutes, and only as the kind they were made', async () => {
    const t = await createLink(db, 'u1', 'ticket', T);
    expect(await peekLink(db, t, 'browser', T)).toBeNull();
    expect(await spendLink(db, t, 'browser', T)).toBeNull();
    expect(await spendLink(db, t, 'ticket', T + 1)).toBe('u1');
    expect(await spendLink(db, t, 'ticket', T + 2)).toBeNull();
    const late = await createLink(db, 'u1', 'ticket', T);
    expect(await spendLink(db, late, 'ticket', T + TICKET_MS)).toBeNull();
    expect(await spendLink(db, 'nope', 'ticket', T)).toBeNull();
    expect(await spendLink(db, null, 'ticket', T)).toBeNull();
  });
});

withDb('connections', () => {
  it('stop counting once removed, and never for another account', async () => {
    const id = await addApp(db, 'u1', 'Claude', T);
    expect(await checkApp(db, 'u1', id, T + 5)).toBe(true);
    expect(await checkApp(db, 'u2', id, T)).toBe(false);
    expect(await checkApp(db, 'u1', undefined, T)).toBe(false);
    await addApp(db, 'u1', 'Never came back', T); // Allow, but the agent app didn't finish
    expect(await listApps(db, 'u1', T + 6)).toEqual([{ id, name: 'Claude', connectedAt: T, lastUsed: T + 5 }]);
    await removeAllApps(db, 'u1');
    expect(await checkApp(db, 'u1', id, T)).toBe(false);
  });
});

const call = (path, { method = 'GET', body, headers } = {}) => {
  const data = {};
  const context = {
    request: new Request(`https://app.test${path}`, { method, headers, ...(body ? { body: JSON.stringify(body) } : {}) }),
    env: { USAGE_DB: db }, data,
    next: async () => (path === '/api/agents' ? agents(context) : Response.json({ space: data.account.sessionId })),
  };
  return middleware(context);
};
const cookie = async (id) => ({ Cookie: `${COOKIE}=${await createSession(db, id)}` });

withDb('/api/agents', () => {
  it('lets the owner make a ticket and disconnect an app; nobody else can', async () => {
    expect((await call('/api/agents')).status).toBe(401);
    const owner = await cookie('u1');
    const other = await cookie('u2');
    const { ticket } = await (await call('/api/agents', { method: 'POST', headers: owner, body: { action: 'link' } })).json();
    expect(await spendLink(db, ticket, 'ticket')).toBe('u1');
    expect((await call('/api/agents', { method: 'POST', headers: other, body: { action: 'link' } })).status).toBe(403);
    expect(await (await call('/api/agents', { headers: other })).json()).toEqual({ allowed: false, apps: [] });

    const id = await addApp(db, 'u1', 'Claude');
    await call('/api/agents', { method: 'POST', headers: other, body: { action: 'disconnect', id } });
    expect(await checkApp(db, 'u1', id)).toBe(true);
    expect((await (await call('/api/agents', { headers: owner })).json()).apps.map((a) => a.id)).toEqual([id]);
    expect((await (await call('/api/agents', { method: 'POST', headers: owner, body: { action: 'disconnect', id } })).json()).apps).toEqual([]);
    expect(await checkApp(db, 'u1', id)).toBe(false);
  });
});

withDb("the connector's data token", () => {
  it('reaches only load and save, only its own account, and only for a minute', async () => {
    const Authorization = await createDataToken(db, 'u2');
    expect(await (await call('/api/load', { headers: { Authorization } })).json()).toEqual({ space: 'space-u2' });
    for (const path of ['/api/agents', '/api/backups', '/api/admin', '/api/plaid']) {
      expect((await call(path, { headers: { Authorization } })).status).toBe(401);
    }
    const old = await createDataToken(db, 'u2', Date.now() - 61000);
    expect((await call('/api/load', { headers: { Authorization: old } })).status).toBe(401);
    expect((await call('/api/load', { headers: { Authorization: `Connector ${'f'.repeat(64)}` } })).status).toBe(401);
  });
});

withDb('signing in on the way to Allow', () => {
  const Q = 'client_id=abc&state=x%26y';
  const go = (init) => connect({ request: new Request(`https://app.test/api/auth/connect?q=${encodeURIComponent(Q)}`, init), env: { USAGE_DB: db } });
  const form = (login, password) => ({ method: 'POST', body: new URLSearchParams({ login, password }) });
  const checkBack = async (res) => {
    expect(res.status).toBe(303);
    const to = new URL(res.headers.get('Location'));
    expect(to.origin + to.pathname).toBe('https://financeos-mcp.spotterlink.app/start');
    expect(to.searchParams.get('to')).toBe('authorize');
    expect(to.searchParams.get('q')).toBe(Q);
    expect(await spendLink(db, to.searchParams.get('ticket'), 'ticket')).toBe('u1');
  };

  it('goes straight back when this browser is signed in', async () => {
    await checkBack(await go({ headers: await cookie('u1') }));
  });
  it('asks for the password otherwise, keeps the email after a typo, and signs this browser in', async () => {
    await db.prepare('UPDATE users SET pw = ?1').bind(await hashPassword('correct horse battery')).run();
    expect(await (await go()).text()).toContain('autocomplete="current-password"');
    const wrong = await go(form('u1@example.com', 'nope'));
    expect(wrong.status).toBe(401);
    expect(await wrong.text()).toContain('value="u1&#64;example.com"'.replace('&#64;', '@'));
    const right = await go(form('u1@example.com', 'correct horse battery'));
    expect(right.headers.getSetCookie().some((c) => c.startsWith(`${COOKIE}=`))).toBe(true);
    await checkBack(right);
    expect((await go(form('u2@example.com', 'correct horse battery'))).status).toBe(403); // owner only
  });
});
