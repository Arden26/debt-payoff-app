// store.js against a fake Supabase: the account filter on every request, the conditional save
// that never overwrites another device's change, and the row-level-security token.
import { describe, it, expect, vi, afterEach } from 'vitest';
import { mutate, accountFor, isAllowed, loadData } from '../src/store.js';
import { addTransaction, schemas } from '../src/finance.js';
import { scopedSupabaseToken } from '../src/supabaseJwt.js';

const account = { userId: 'u1', sessionId: 'abc-000001-x' };
const env = { SUPABASE_URL: 'https://db.test', SUPABASE_KEY: 'service' };

afterEach(() => vi.unstubAllGlobals());

/** A fake PostgREST holding one row; `interfere` changes the row before the n-th PATCH. */
function fakeSupabase(row, { interfere } = {}) {
  const calls = [];
  let patches = 0;
  vi.stubGlobal('fetch', async (url, init = {}) => {
    const u = new URL(url);
    calls.push({ method: init.method || 'GET', query: u.search, headers: init.headers });
    if (!init.method) return Response.json(row.data ? [{ data: row.data }] : []);
    if (init.method === 'PATCH') {
      patches += 1;
      if (interfere && patches === 1) row.data = interfere(row.data);
      const want = u.searchParams.get('data->>updatedAt');
      if (want !== `eq.${row.data.updatedAt}`) return Response.json([]);
      row.data = JSON.parse(init.body).data;
      return Response.json([{ ok: 1 }]);
    }
    return new Response(null, { status: 405 });
  });
  return calls;
}

const add = (description) => (state) => addTransaction(state, schemas.add_transaction.parse({
  date: '2026-12-05', amount: 5, type: 'expense', category: 'Food', description,
}));

describe('store', () => {
  it('every request is filtered to the account row', async () => {
    const row = { data: { updatedAt: 1, transactions: [] } };
    const calls = fakeSupabase(row);
    await loadData(env, account);
    await mutate(env, account, 'add_transaction', add('Lunch'));
    expect(calls.length).toBeGreaterThan(1);
    for (const c of calls) expect(new URLSearchParams(c.query).get('session_id')).toBe('eq.abc-000001-x');
  });

  it("a save from another device in between is kept: the change is worked out again on top of it", async () => {
    const row = { data: { updatedAt: 1, transactions: [] } };
    const calls = fakeSupabase(row, {
      interfere: (data) => ({ ...data, updatedAt: 2, transactions: [{ id: 'phone', type: 'expense', name: 'Bus', amount: 2, date: '2026-12-04', category: 'Transport' }] }),
    });
    await mutate(env, account, 'add_transaction', add('Lunch'));
    expect(row.data.transactions.map((t) => t.name).sort()).toEqual(['Bus', 'Lunch']);
    expect(calls.filter((c) => c.method === 'PATCH')).toHaveLength(2);
  });

  it('uses a short-lived token for this row when row-level security is set up', async () => {
    const row = { data: { updatedAt: 1, transactions: [] } };
    const calls = fakeSupabase(row);
    await loadData({ SUPABASE_URL: 'https://db.test', SUPABASE_ANON_KEY: 'anon', SUPABASE_JWT_SECRET: 's'.repeat(40) }, account);
    expect(calls[0].headers.apikey).toBe('anon');
    const jwt = calls[0].headers.Authorization.replace('Bearer ', '');
    const claims = JSON.parse(Buffer.from(jwt.split('.')[1], 'base64url').toString());
    expect(claims).toMatchObject({ role: 'authenticated', sub: 'u1', session_id: 'abc-000001-x' });
    expect(claims.exp - claims.iat).toBe(60);
  });

  it('the JWT is a valid HS256 signature', async () => {
    const { createHmac } = await import('node:crypto');
    const secret = 'k'.repeat(40);
    const jwt = await scopedSupabaseToken(secret, account, 0);
    const [h, p, sig] = jwt.split('.');
    expect(createHmac('sha256', secret).update(`${h}.${p}`).digest('base64url')).toBe(sig);
  });
});

describe('allowlist', () => {
  it('only ids in MCP_ALLOWED_USER_IDS, and none when it is empty', async () => {
    expect(isAllowed({ MCP_ALLOWED_USER_IDS: 'a, b' }, 'b')).toBe(true);
    expect(isAllowed({ MCP_ALLOWED_USER_IDS: 'a, b' }, 'c')).toBe(false);
    expect(isAllowed({}, 'a')).toBe(false);
    expect(isAllowed({ MCP_ALLOWED_USER_IDS: 'a' }, undefined)).toBe(false);
    const db = { prepare: () => ({ bind: () => ({ first: async () => ({ id: 'a', session_id: 's' }) }) }) };
    expect(await accountFor({ MCP_ALLOWED_USER_IDS: 'a', USAGE_DB: db }, 'a')).toEqual({ userId: 'a', sessionId: 's' });
    expect(await accountFor({ MCP_ALLOWED_USER_IDS: 'b', USAGE_DB: db }, 'a')).toBeNull();
  });
});

describe("through the app's own load and save (no database keys on the Worker)", () => {
  const stmt = { bind: () => stmt, run: async () => ({}), first: async () => null };
  const appEnv = { APP_URL: 'https://app.test', USAGE_DB: { prepare: () => stmt, batch: async () => {} } };

  it('sends a short-lived token, and works the change out again when another device saved first', async () => {
    let cloud = { updatedAt: 1, transactions: [] };
    const calls = [];
    let saves = 0;
    vi.stubGlobal('fetch', async (url, init) => {
      const u = new URL(url);
      calls.push(`${u.host}${u.pathname}`);
      expect(init.headers.Authorization).toMatch(/^Connector [0-9a-f]{64}$/);
      if (u.pathname === '/api/load') return Response.json({ data: cloud });
      saves += 1;
      if (saves === 1) cloud = { updatedAt: 2, transactions: [{ id: 'phone', type: 'expense', name: 'Bus', amount: 3, date: '2026-12-05', category: 'Transport' }] };
      const body = JSON.parse(init.body);
      if (body.baseAt !== cloud.updatedAt) return Response.json({ ok: false, conflict: true }, { status: 409 });
      cloud = body.data;
      return Response.json({ ok: true });
    });
    await mutate(appEnv, account, 'add_transaction', add('Lunch'));
    expect(cloud.transactions.map((t) => t.name).sort()).toEqual(['Bus', 'Lunch']);
    expect(new Set(calls)).toEqual(new Set(['app.test/api/load', 'app.test/api/save']));
  });

  it('a failed load is an error, never an empty account', async () => {
    vi.stubGlobal('fetch', async () => Response.json({ error: 'db' }, { status: 503 }));
    await expect(loadData(appEnv, account)).rejects.toThrow('db');
  });
});
