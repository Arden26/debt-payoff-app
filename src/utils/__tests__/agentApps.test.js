// Agent apps: one-tap sign-in tickets, connections, and the connector's one-minute data tokens.
import { createRequire } from 'node:module';
import { describe, it, expect, beforeEach } from 'vitest';
import {
  createLink, peekLink, spendLink, addApp, checkApp, listApps, removeAllApps, createDataToken, TICKET_MS,
} from '../../../server/connector.js';
import { onRequest as agents } from '../../../functions/api/agents.js';
import { onRequest as middleware } from '../../../functions/api/_middleware.js';
import { ensureAuthSchema, createSession, COOKIE } from '../../../server/auth.js';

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
