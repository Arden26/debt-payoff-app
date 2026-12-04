import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { createRequire } from 'node:module';
import { onRequestPost as save } from '../../../functions/api/save.js';
import { onRequestGet as backups } from '../../../functions/api/backups.js';
import { gzipJson, gunzipJson, listBackups, readBackup, saveBackup, KEEP_DAYS } from '../../../server/backups.js';

let DatabaseSync = null;
try { ({ DatabaseSync } = createRequire(import.meta.url)('node:sqlite')); } catch { /* older Node */ }
const withDb = DatabaseSync ? describe : describe.skip;

/** Just enough of Cloudflare D1 on top of SQLite. */
function fakeD1() {
  const sql = new DatabaseSync(':memory:');
  const stmt = (query, args = []) => ({
    bind: (...a) => stmt(query, a),
    run: async () => { sql.prepare(query).run(...args); return { success: true }; },
    first: async () => sql.prepare(query).get(...args) ?? null,
    all: async () => ({ results: sql.prepare(query).all(...args) }),
  });
  return { prepare: (q) => stmt(q), batch: async (list) => Promise.all(list.map((s) => s.run())) };
}

/** A tiny stand-in for Supabase's REST API on the sessions table. */
function fakeSupabase() {
  const rows = new Map();
  const fetchMock = vi.fn(async (url, init = {}) => {
    const u = new URL(url);
    const id = decodeURIComponent((u.searchParams.get('session_id') || '').replace(/^eq\./, ''));
    const method = init.method || 'GET';
    if (method === 'GET') {
      const row = rows.get(id);
      return Response.json(row ? [{ data: row.data }] : []);
    }
    if (method === 'POST') {
      const body = JSON.parse(init.body);
      rows.set(body.session_id, { data: body.data });
      return new Response(null, { status: 201 });
    }
    if (method === 'PATCH') {
      const row = rows.get(id);
      const cond = u.searchParams.get('data->>updatedAt');
      const matches = row && (cond == null || String(row.data?.updatedAt) === cond.replace(/^eq\./, ''));
      if (!matches) return Response.json([]);
      rows.set(id, { data: JSON.parse(init.body).data });
      return Response.json([{ session_id: id }]);
    }
    return new Response(null, { status: 405 });
  });
  return { rows, fetchMock };
}

const SID = 'space-1';
let env;
let supa;

function post(body) {
  return save({
    request: new Request('https://app.test/api/save', { method: 'POST', body: JSON.stringify(body) }),
    env,
    data: { account: { sessionId: SID } },
  });
}

beforeEach(() => {
  supa = fakeSupabase();
  vi.stubGlobal('fetch', supa.fetchMock);
  env = { SUPABASE_URL: 'https://db.test', SUPABASE_KEY: 'k', USAGE_DB: DatabaseSync ? fakeD1() : undefined };
});
afterEach(() => vi.unstubAllGlobals());

withDb('POST /api/save', () => {
  it('saves when the cloud still has the copy the device last saw', async () => {
    supa.rows.set(SID, { data: { updatedAt: 10, transactions: [] } });
    const res = await post({ data: { updatedAt: 20, transactions: [{ id: 'a' }] }, baseAt: 10 });
    expect(res.status).toBe(200);
    expect(supa.rows.get(SID).data.updatedAt).toBe(20);
  });

  it('refuses to overwrite newer data from another device, and sends it back', async () => {
    supa.rows.set(SID, { data: { updatedAt: 15, transactions: [{ id: 'other' }] } });
    const res = await post({ data: { updatedAt: 20, transactions: [] }, baseAt: 10 });
    expect(res.status).toBe(409);
    const body = await res.json();
    expect(body.conflict).toBe(true);
    expect(body.data.transactions[0].id).toBe('other');
    expect(supa.rows.get(SID).data.updatedAt).toBe(15);
  });

  it('creates the row for a new account', async () => {
    const res = await post({ data: { updatedAt: 5 }, baseAt: null });
    expect(res.status).toBe(200);
    expect(supa.rows.get(SID).data.updatedAt).toBe(5);
  });

  it('accepts the same save twice', async () => {
    supa.rows.set(SID, { data: { updatedAt: 20 } });
    const res = await post({ data: { updatedAt: 20 }, baseAt: 10 });
    expect(res.status).toBe(200);
  });

  it('still saves for older app versions that send no baseAt', async () => {
    supa.rows.set(SID, { data: { updatedAt: 99 } });
    const res = await post({ data: { updatedAt: 20 } });
    expect(res.status).toBe(200);
    expect(supa.rows.get(SID).data.updatedAt).toBe(20);
  });

  it('backs up what the first save of the day replaces', async () => {
    supa.rows.set(SID, { data: { updatedAt: 10, transactions: [{ id: 'old' }] } });
    await post({ data: { updatedAt: 20, transactions: [] }, baseAt: 10 });
    await post({ data: { updatedAt: 30, transactions: [] }, baseAt: 20 });
    const list = await listBackups(env.USAGE_DB, SID);
    expect(list).toHaveLength(1);
    const data = await readBackup(env.USAGE_DB, SID, list[0].day);
    expect(data.transactions[0].id).toBe('old');
  });

  it('takes an extra backup before a save that replaces everything', async () => {
    supa.rows.set(SID, { data: { updatedAt: 10, transactions: [{ id: 'keep-me' }] } });
    await post({ data: { updatedAt: 20 }, baseAt: 10 });
    supa.rows.set(SID, { data: { updatedAt: 20, transactions: [{ id: 'afternoon' }] } });
    await post({ data: { updatedAt: 30 }, baseAt: 20, backupFirst: true });
    const list = await listBackups(env.USAGE_DB, SID);
    expect(list).toHaveLength(2);
    const moment = list.find((b) => b.day.includes('T'));
    expect((await readBackup(env.USAGE_DB, SID, moment.day)).transactions[0].id).toBe('afternoon');
  });

  it('rejects data over the size limit', async () => {
    const res = await post({ data: { blob: 'x'.repeat(4 * 1024 * 1024) }, baseAt: null });
    expect(res.status).toBe(413);
  });
});

withDb('backups', () => {
  it('round-trips gzipped JSON', async () => {
    const value = { a: [1, 2, 3], b: 'café' };
    expect(await gunzipJson(await gzipJson(value))).toEqual(value);
  });

  it(`drops backups older than ${KEEP_DAYS} days`, async () => {
    const day = (n) => new Date(Date.UTC(2026, 0, 1) + n * 86400000);
    await saveBackup(env.USAGE_DB, SID, { n: 0 }, day(0));
    await saveBackup(env.USAGE_DB, SID, { n: 40 }, day(40));
    const list = await listBackups(env.USAGE_DB, SID);
    expect(list.map((b) => b.day)).toEqual(['2026-02-10']);
  });

  it('lists and reads only the signed-in account\'s backups', async () => {
    await saveBackup(env.USAGE_DB, SID, { mine: true });
    await saveBackup(env.USAGE_DB, 'someone-else', { mine: false });
    const call = (q = '') => backups({ request: new Request(`https://app.test/api/backups${q}`), env, data: { account: { sessionId: SID } } });
    const list = await (await call()).json();
    expect(list.backups).toHaveLength(1);
    const one = await (await call(`?day=${list.backups[0].day}`)).json();
    expect(one.data).toEqual({ mine: true });
    expect((await call('?day=nope')).status).toBe(400);
  });
});
