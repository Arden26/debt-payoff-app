// The real connector Worker, run locally by wrangler (workerd, local D1 and KV), against a small
// stand-in for Supabase's REST API. Covers the OAuth flow (dynamic registration, PKCE, sign-in,
// allowlist), token checks, revoking, account isolation and every tool.
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { createServer } from 'node:http';
import { createHash, randomBytes } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { unstable_dev } from 'wrangler';
import { hashPassword } from '../../../server/auth.js';

const ROOT = new URL('..', import.meta.url).pathname;
const REDIRECT = 'https://claude.ai/api/mcp/auth_callback';
const PASSWORD = 'correct horse battery';
const RESOURCE = 'https://financeos-mcp.spotterlink.app/mcp';

// Three accounts: Arden and Casey may connect; Blake has a FinanceOS login but isn't allowed.
const USERS = {
  arden: { id: 'u-arden', email: 'arden@example.com', username: 'arden', session: 'aaa-000001-arden' },
  casey: { id: 'u-casey', email: 'casey@example.com', username: 'casey', session: 'ccc-000003-casey' },
  blake: { id: 'u-blake', email: 'blake@example.com', username: 'blake', session: 'bbb-000002-blake' },
};

// ── A stand-in for Supabase's `sessions` table ───────────────────────────────

const rows = new Map();
const supabaseCalls = [];
function seedRows() {
  rows.clear();
  rows.set(USERS.arden.session, {
    updatedAt: 1000,
    transactions: [{ id: 'arden-t1', type: 'income', name: 'Tips', amount: 200, date: '2026-12-01', category: 'Salary', notes: '' }],
    debts: [],
  });
  rows.set(USERS.casey.session, {
    updatedAt: 2000,
    transactions: [{ id: 'casey-t1', type: 'expense', name: 'Casey rent', amount: 900, date: '2026-12-01', category: 'Housing', notes: 'secret' }],
    friendDebts: [{ id: 'casey-d1', person: 'Pat', direction: 'i_owe', amount: 50, balance: 50, date: '2026-12-01', note: '', status: 'open', payments: [] }],
  });
}

function startSupabase() {
  const server = createServer(async (req, res) => {
    let body = '';
    for await (const chunk of req) body += chunk;
    const url = new URL(req.url, 'http://x');
    supabaseCalls.push({ method: req.method, path: url.pathname, query: url.search });
    const send = (status, value) => { res.writeHead(status, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(value)); };
    if (req.headers.apikey !== 'test-service-key') return send(401, { message: 'bad key' });
    if (url.pathname !== '/rest/v1/sessions') return send(404, {});
    const sid = url.searchParams.get('session_id')?.replace(/^eq\./, '');
    if (req.method === 'GET') return send(200, rows.has(sid) ? [{ data: rows.get(sid) }] : []);
    if (req.method === 'POST') {
      const row = JSON.parse(body);
      if (rows.has(row.session_id)) return send(409, { message: 'duplicate' });
      rows.set(row.session_id, row.data);
      return send(201, []);
    }
    if (req.method === 'PATCH') {
      const cur = rows.get(sid);
      const want = url.searchParams.get('data->>updatedAt');
      const matches = cur && (want === 'is.null' ? cur.updatedAt == null : want === `eq.${cur.updatedAt}`);
      if (!matches) return send(200, []);
      rows.set(sid, JSON.parse(body).data);
      return send(200, [{ session_id: sid }]);
    }
    return send(405, {});
  });
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(server)));
}

// ── The Worker ───────────────────────────────────────────────────────────────

let supabase;
let persist;
let main;   // allowlist: arden, casey
let short;  // 60-second access tokens (the shortest KV allows), allowlist: arden only (same KV and D1 as `main`)

const freePort = () => new Promise((resolve) => {
  const s = createServer();
  s.listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => resolve(port)); });
});

async function startWorker(vars) {
  const port = await freePort();
  const worker = await unstable_dev(join(ROOT, 'src/index.js'), {
    config: join(ROOT, 'wrangler.toml'),
    ip: '127.0.0.1',
    port,
    persistTo: persist,
    logLevel: 'error',
    upstreamProtocol: 'https',
    vars: {
      MCP_RESOURCE: RESOURCE,
      SUPABASE_URL: `http://127.0.0.1:${supabase.address().port}`,
      SUPABASE_KEY: 'test-service-key',
      ...vars,
    },
    experimental: { disableExperimentalWarning: true, testMode: true },
  });
  const base = `http://127.0.0.1:${port}`;
  // wrangler dev hands the Worker requests under its route's hostname, like production.
  return { worker, base, resource: RESOURCE };
}

async function seedUsers() {
  const sql = [
    `CREATE TABLE IF NOT EXISTS users (id TEXT PRIMARY KEY, email TEXT NOT NULL UNIQUE, pw TEXT NOT NULL, role TEXT NOT NULL DEFAULT 'user', session_id TEXT NOT NULL UNIQUE, created_at INTEGER NOT NULL, username TEXT);`,
  ];
  for (const u of Object.values(USERS)) {
    sql.push(`INSERT INTO users (id, email, pw, role, session_id, created_at, username) VALUES ('${u.id}', '${u.email}', '${await hashPassword(PASSWORD)}', 'user', '${u.session}', 0, '${u.username}');`);
  }
  const file = join(persist, 'seed.sql');
  writeFileSync(file, sql.join('\n'));
  execFileSync('npx', ['wrangler', 'd1', 'execute', 'USAGE_DB', '--local', '--persist-to', persist, '--file', file, '--config', join(ROOT, 'wrangler.toml')], { cwd: ROOT, stdio: 'pipe' });
}

beforeAll(async () => {
  persist = mkdtempSync(join(tmpdir(), 'fos-mcp-'));
  supabase = await startSupabase();
  seedRows();
  await seedUsers();
  main = await startWorker({ MCP_ALLOWED_USER_IDS: `${USERS.arden.id}, ${USERS.casey.id}` });
  short = await startWorker({ MCP_ALLOWED_USER_IDS: USERS.arden.id, MCP_ACCESS_TOKEN_TTL: '60' });
});

afterAll(async () => {
  await main?.worker.stop();
  await short?.worker.stop();
  supabase?.close();
  if (persist) rmSync(persist, { recursive: true, force: true });
});

// ── An OAuth client, like Claude's ───────────────────────────────────────────

const b64url = (buf) => buf.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

async function register(srv, redirect = REDIRECT) {
  const res = await fetch(`${srv.base}/register`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      client_name: 'Claude', redirect_uris: [redirect], token_endpoint_auth_method: 'none',
      grant_types: ['authorization_code', 'refresh_token'], response_types: ['code'],
    }),
  });
  expect(res.status).toBe(201);
  return (await res.json()).client_id;
}

/** Runs /authorize as a browser would. Returns the final response (302 to Claude, or a page). */
async function authorize(srv, clientId, { login, password = PASSWORD, decision = 'approve' }) {
  const verifier = b64url(randomBytes(32));
  const challenge = b64url(createHash('sha256').update(verifier).digest());
  const q = new URLSearchParams({
    response_type: 'code', client_id: clientId, redirect_uri: REDIRECT, state: 'st4te',
    code_challenge: challenge, code_challenge_method: 'S256', resource: srv.resource, fos_signed_in: '1',
  });
  const url = `${srv.base}/authorize?${q}`;
  const page = await fetch(url);
  expect(page.status).toBe(200);
  const html = await page.text();
  const handle = html.match(/name="handle" value="([^"]+)"/)[1];
  const cookie = page.headers.getSetCookie().map((c) => c.split(';')[0]).join('; ');
  const res = await fetch(url, {
    method: 'POST',
    redirect: 'manual',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded', Cookie: cookie },
    body: new URLSearchParams({ handle, login, password, decision }),
  });
  return { res, verifier, url, cookie, handle };
}

async function connect(srv, login) {
  const clientId = await register(srv);
  const { res, verifier } = await authorize(srv, clientId, { login });
  expect(res.status).toBe(302);
  const code = new URL(res.headers.get('Location')).searchParams.get('code');
  expect(code).toBeTruthy();
  const tok = await fetch(`${srv.base}/token`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'authorization_code', code, redirect_uri: REDIRECT, client_id: clientId,
      code_verifier: verifier, resource: srv.resource,
    }),
  });
  expect(tok.status).toBe(200);
  return { ...(await tok.json()), clientId };
}

// ── MCP over Streamable HTTP ─────────────────────────────────────────────────

let rpcId = 0;
async function rpc(srv, token, method, params) {
  const headers = { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream', 'MCP-Protocol-Version': '2025-06-18' };
  if (token) headers.Authorization = `Bearer ${token}`;
  const res = await fetch(`${srv.base}/mcp`, { method: 'POST', headers, body: JSON.stringify({ jsonrpc: '2.0', id: ++rpcId, method, params }) });
  const text = await res.text();
  if (process.env.DEBUG_MCP && !res.ok) console.log('RPC', res.status, res.headers.get('WWW-Authenticate'), text.slice(0, 300));
  let body = null;
  if (res.ok) {
    const json = text.trim().startsWith('{') ? text : text.split('\n').filter((l) => l.startsWith('data:')).map((l) => l.slice(5)).pop();
    body = JSON.parse(json);
  }
  return { status: res.status, headers: res.headers, body };
}

async function tool(srv, token, name, args = {}) {
  const { status, body } = await rpc(srv, token, 'tools/call', { name, arguments: args });
  expect(status).toBe(200);
  const result = body.result;
  const text = result.content?.[0]?.text ?? '';
  return { isError: Boolean(result.isError), text, data: result.isError ? null : JSON.parse(text) };
}

// ── Tests ────────────────────────────────────────────────────────────────────

describe('OAuth', () => {
  it('advertises protected-resource and authorization-server metadata', async () => {
    const prm = await fetch(`${main.base}/.well-known/oauth-protected-resource/mcp`);
    expect(prm.status).toBe(200);
    const as = await fetch(`${main.base}/.well-known/oauth-authorization-server`);
    const meta = await as.json();
    expect(meta.code_challenge_methods_supported).toContain('S256');
    expect(meta.registration_endpoint).toMatch(/\/register$/);
  });

  it('connects with one Allow tap after the app’s Connect button, once, and only a known agent app', async () => {
    const ticket = async () => {
      const token = randomBytes(32).toString('hex');
      const sql = `CREATE TABLE IF NOT EXISTS agent_links (token_hash TEXT PRIMARY KEY, kind TEXT NOT NULL, user_id TEXT NOT NULL, expires_at INTEGER NOT NULL);
        INSERT INTO agent_links VALUES ('${createHash('sha256').update(token).digest('hex')}', 'ticket', '${USERS.arden.id}', ${Date.now() + 600000});`;
      execFileSync('npx', ['wrangler', 'd1', 'execute', 'USAGE_DB', '--local', '--persist-to', persist, '--command', sql, '--config', join(ROOT, 'wrangler.toml')], { cwd: ROOT, stdio: 'pipe' });
      return token;
    };
    const t = await ticket();
    const go = await fetch(`${main.base}/start?to=claude&ticket=${t}`, { redirect: 'manual' });
    expect(go.status).toBe(303);
    expect(go.headers.get('Location')).toMatch(/^https:\/\/claude\.ai\/customize\/connectors\?modal=add-custom-connector/);
    const me = go.headers.getSetCookie()[0].split(';')[0];
    expect((await fetch(`${main.base}/start?to=claude&ticket=${t}`, { redirect: 'manual' })).headers.getSetCookie()).toEqual([]); // used
    expect((await fetch(`${main.base}/start?to=https://evil.example`, { redirect: 'manual' })).status).toBe(404);

    const open = async (redirect) => {
      const clientId = await register(main, redirect);
      const q = new URLSearchParams({
        response_type: 'code', client_id: clientId, redirect_uri: redirect, state: 's',
        code_challenge: b64url(createHash('sha256').update('v'.repeat(43)).digest()), code_challenge_method: 'S256', resource: RESOURCE,
      });
      const url = `${main.base}/authorize?${q}`;
      const page = await fetch(url, { headers: { Cookie: me }, redirect: 'manual' });
      const html = await page.text();
      const cookie = [me, ...page.headers.getSetCookie().map((c) => c.split(';')[0])].join('; ');
      const allow = () => fetch(url, {
        method: 'POST', redirect: 'manual',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded', Cookie: cookie },
        body: new URLSearchParams({ handle: html.match(/name="handle" value="([^"]+)"/)[1], decision: 'allow' }),
      });
      return { html, allow };
    };
    const stranger = await open('https://evil.example/cb');
    expect(stranger.html).not.toContain('Signed in as');
    expect((await stranger.allow()).status).toBe(401);
    // The attendance app gets the same one Allow, and without a sign-in here it asks for one first.
    const attendance = await open('https://tw-attendance.spotterlink.app/financeos');
    expect(attendance.html).toContain('arden@example.com');
    const noOne = new URLSearchParams({
      response_type: 'code', client_id: await register(main, 'https://tw-attendance.spotterlink.app/financeos'), redirect_uri: 'https://tw-attendance.spotterlink.app/financeos', state: 's',
      code_challenge: b64url(createHash('sha256').update('v'.repeat(43)).digest()), code_challenge_method: 'S256', resource: RESOURCE,
    });
    const toSignIn = await fetch(`${main.base}/authorize?${noOne}`, { redirect: 'manual' });
    expect(toSignIn.status).toBe(302);
    expect(toSignIn.headers.get('Location')).toMatch(/^https:\/\/debt-payoff-app\.pages\.dev\/api\/auth\/connect/);
    const claude = await open(REDIRECT);
    expect(claude.html).toContain('arden@example.com');
    const done = await claude.allow();
    expect(done.status).toBe(302);
    expect(new URL(done.headers.get('Location')).searchParams.get('code')).toBeTruthy();
    // It worked for one connection. The next one signs in on the app's own address, then comes back.
    const clientId = await register(main);
    const q = new URLSearchParams({
      response_type: 'code', client_id: clientId, redirect_uri: REDIRECT, state: 's',
      code_challenge: b64url(createHash('sha256').update('v'.repeat(43)).digest()), code_challenge_method: 'S256', resource: RESOURCE,
    });
    const away = await fetch(`${main.base}/authorize?${q}`, { headers: { Cookie: me }, redirect: 'manual' });
    expect(away.status).toBe(302);
    const signIn = new URL(away.headers.get('Location'));
    expect(signIn.origin + signIn.pathname).toBe('https://debt-payoff-app.pages.dev/api/auth/connect');
    const back = await fetch(`${main.base}/start?${new URLSearchParams({ to: 'authorize', ticket: await ticket(), q: signIn.searchParams.get('q') })}`, { redirect: 'manual' });
    const dest = new URL(back.headers.get('Location'), 'https://worker.test');
    expect(dest.host + dest.pathname).toBe('worker.test/authorize');
    const allow = await fetch(`${main.base}${dest.pathname}${dest.search}`, { headers: { Cookie: back.headers.getSetCookie()[0].split(';')[0] }, redirect: 'manual' });
    expect(allow.status).toBe(200);
    expect(await allow.text()).toContain('Signed in as');
  });

  it('rejects requests with no token or a made-up token', async () => {
    const none = await rpc(main, null, 'tools/list');
    expect(none.status).toBe(401);
    expect(none.headers.get('WWW-Authenticate')).toMatch(/Bearer/);
    expect((await rpc(main, 'u-arden:abc:def', 'tools/list')).status).toBe(401);
    expect((await rpc(main, 'not-a-token', 'tools/list')).status).toBe(401);
  });

  it('a wrong password shows the form again and issues nothing', async () => {
    const clientId = await register(main);
    const { res } = await authorize(main, clientId, { login: 'arden', password: 'wrong password!!' });
    expect(res.status).toBe(401);
    expect(res.headers.get('Location')).toBeNull();
    expect(await res.text()).toMatch(/don’t match/);
  });

  it('a FinanceOS account that is not on the allowlist cannot finish connecting', async () => {
    const clientId = await register(main);
    const { res, url, cookie, handle } = await authorize(main, clientId, { login: USERS.blake.email });
    expect(res.status).toBe(403);
    expect(res.headers.get('Location')).toBeNull();
    // The one-time handle is used up: posting it again (even with an allowed login) fails.
    const again = await fetch(url, {
      method: 'POST', redirect: 'manual',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded', Cookie: cookie },
      body: new URLSearchParams({ handle, login: 'arden', password: PASSWORD, decision: 'approve' }),
    });
    expect(again.status).toBe(400);
  });

  it('Deny sends Claude back with access_denied', async () => {
    const clientId = await register(main);
    const { res } = await authorize(main, clientId, { login: 'arden', decision: 'deny' });
    expect(res.status).toBe(302);
    expect(new URL(res.headers.get('Location')).searchParams.get('error')).toBe('access_denied');
  });

  it('a code only works with its PKCE verifier', async () => {
    const clientId = await register(main);
    const { res } = await authorize(main, clientId, { login: 'arden' });
    const code = new URL(res.headers.get('Location')).searchParams.get('code');
    const tok = await fetch(`${main.base}/token`, {
      method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ grant_type: 'authorization_code', code, redirect_uri: REDIRECT, client_id: clientId, code_verifier: b64url(randomBytes(32)), resource: main.resource }),
    });
    expect(tok.status).toBe(400);
  });

  it('expired access tokens are rejected, and the refresh token gets a new one', { timeout: 90000 }, async () => {
    const t = await connect(short, 'arden');
    expect(t.expires_in).toBe(60);
    expect((await rpc(short, t.access_token, 'tools/list')).status).toBe(200);
    await new Promise((r) => setTimeout(r, 62000));
    expect((await rpc(short, t.access_token, 'tools/list')).status).toBe(401);
    const refreshed = await fetch(`${short.base}/token`, {
      method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ grant_type: 'refresh_token', refresh_token: t.refresh_token, client_id: t.clientId, resource: short.resource }),
    });
    expect(refreshed.status).toBe(200);
    const fresh = await refreshed.json();
    expect((await rpc(short, fresh.access_token, 'tools/list')).status).toBe(200);
  });

  it('an account taken off the allowlist is refused even with a valid token', async () => {
    // Casey connected while allowed (main); `short` runs with an allowlist that leaves Casey out.
    const t = await connect(main, 'casey');
    const onShort = await fetch(`${short.base}/mcp`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${t.access_token}`, 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }),
    });
    expect(onShort.status).toBe(401);
    expect(await onShort.text()).toBe('{"error":"invalid_token"}'); // refused by the allowlist check, not the token check
    // The same kind of token for Arden, who is on both allowlists, works there.
    const a = await connect(main, 'arden');
    expect((await rpc(short, a.access_token, 'tools/list')).status).toBe(200);
  });

  it('disconnecting on /connections revokes access and refresh tokens', async () => {
    const t = await connect(main, 'arden');
    expect((await rpc(main, t.access_token, 'tools/list')).status).toBe(200);
    const res = await fetch(`${main.base}/connections`, {
      method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ login: 'arden', password: PASSWORD }),
    });
    expect(res.status).toBe(200);
    expect(await res.text()).toMatch(/Ended \d+ connection/);
    expect((await rpc(main, t.access_token, 'tools/list')).status).toBe(401);
    const refresh = await fetch(`${main.base}/token`, {
      method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ grant_type: 'refresh_token', refresh_token: t.refresh_token, client_id: t.clientId, resource: main.resource }),
    });
    expect(refresh.status).toBe(400);
  });
});

describe('tools', () => {
  let arden;
  beforeAll(async () => {
    seedRows();
    arden = (await connect(main, 'arden')).access_token;
  });

  it('lists every tool with read-only and destructive hints', async () => {
    const { body } = await rpc(main, arden, 'tools/list');
    const byName = Object.fromEntries(body.result.tools.map((t) => [t.name, t]));
    expect(Object.keys(byName).sort()).toEqual([
      'add_debt', 'add_transaction', 'delete_transaction', 'get_summary', 'list_bills', 'list_categories', 'list_debts',
      'list_transactions', 'mark_bill_paid', 'record_debt_payment', 'restore_transaction', 'update_debt', 'update_transaction',
    ]);
    for (const n of ['list_transactions', 'get_summary', 'list_debts', 'list_categories']) expect(byName[n].annotations.readOnlyHint).toBe(true);
    for (const n of ['update_transaction', 'delete_transaction', 'update_debt']) expect(byName[n].annotations.destructiveHint).toBe(true);
    for (const t of body.result.tools) expect(JSON.stringify(t.inputSchema)).not.toMatch(/user_id|account_id|owner/);
  });

  it('happy path through every tool, with an audit row for every write', async () => {
    expect((await tool(main, arden, 'list_categories')).data.expense).toContain('Food');
    const listed = await tool(main, arden, 'list_transactions');
    expect(listed.data.transactions.map((t) => t.id)).toEqual(['arden-t1']);

    const added = await tool(main, arden, 'add_transaction', { date: '2026-12-10', amount: 25, type: 'expense', category: 'Food', description: 'Pizza', idempotency_key: 'pizza-2026-12-10' });
    expect(added.data.transaction).toMatchObject({ amount: 25, payment_method: 'cash' });
    const txId = added.data.transaction.id;
    const dup = await tool(main, arden, 'add_transaction', { date: '2026-12-10', amount: 25, type: 'expense', category: 'Food', description: 'Pizza', idempotency_key: 'pizza-2026-12-10' });
    expect(dup.data).toMatchObject({ duplicate: true, transaction: { id: txId } });

    expect((await tool(main, arden, 'update_transaction', { id: txId, amount: 30, notes: 'with Sam' })).data.transaction).toMatchObject({ amount: 30, notes: 'with Sam' });
    const sum = await tool(main, arden, 'get_summary', { start_date: '2026-12-01', end_date: '2026-12-31' });
    expect(sum.data).toMatchObject({ totals: { income: 200, expense: 30 }, net_cash_flow: 170 });

    expect((await tool(main, arden, 'delete_transaction', { id: txId })).data).toMatchObject({ deleted: true, recoverable: true });
    expect((await tool(main, arden, 'list_transactions')).data.total).toBe(1);
    expect(rows.get(USERS.arden.session).deletedTransactions[0]).toMatchObject({ id: txId });
    expect((await tool(main, arden, 'restore_transaction', { id: txId })).data.restored).toBe(true);
    expect((await tool(main, arden, 'list_transactions')).data.total).toBe(2);

    const debt = await tool(main, arden, 'add_debt', { person: 'Sam', direction: 'owed_to_me', amount: 40, date: '2026-12-10', note: 'pizza' });
    const debtId = debt.data.debt.id;
    expect((await tool(main, arden, 'update_debt', { debt_id: debtId, note: 'pizza night' })).data.debt.note).toBe('pizza night');
    expect((await tool(main, arden, 'record_debt_payment', { debt_id: debtId, amount: 40, date: '2026-12-11' })).data.debt).toMatchObject({ balance: 0, status: 'paid' });
    expect((await tool(main, arden, 'list_debts', { status: 'paid' })).data.debts).toHaveLength(1);

    // Audit rows: one per write that changed something (the duplicate add changed nothing).
    const out = execFileSync('npx', ['wrangler', 'd1', 'execute', 'USAGE_DB', '--local', '--persist-to', persist, '--json', '--config', join(ROOT, 'wrangler.toml'),
      '--command', 'SELECT user_id, tool, record_id, source, before_json IS NOT NULL AS had_before FROM mcp_audit ORDER BY id'], { cwd: ROOT }).toString();
    const audit = JSON.parse(out)[0].results;
    expect(audit.map((a) => a.tool)).toEqual([
      'add_transaction', 'update_transaction', 'delete_transaction', 'restore_transaction', 'add_debt', 'update_debt', 'record_debt_payment',
    ]);
    expect(audit.every((a) => a.user_id === USERS.arden.id && a.source === 'mcp')).toBe(true);
    expect(audit[0].had_before).toBe(0);
    expect(audit[1].had_before).toBe(1);
  });

  it('strict inputs: unknown fields such as user_id are refused', async () => {
    const r = await tool(main, arden, 'list_transactions', { user_id: USERS.casey.id });
    expect(r.isError).toBe(true);
    expect(r.text).toMatch(/Invalid|Unrecognized|unrecognized/i);
    const bad = await tool(main, arden, 'add_transaction', { date: '2026-13-01', amount: -1, type: 'expense', category: 'Food', description: 'x' });
    expect(bad.isError).toBe(true);
  });

  it("another account's data is never returned or changed, even with its real ids", async () => {
    const before = JSON.stringify(rows.get(USERS.casey.session));
    const all = await tool(main, arden, 'list_transactions', { include_deleted: true, limit: 200 });
    expect(all.text).not.toMatch(/casey|Casey rent|secret/);
    expect((await tool(main, arden, 'list_debts')).text).not.toMatch(/casey-d1|Pat/);
    for (const [name, args] of [
      ['update_transaction', { id: 'casey-t1', amount: 1 }],
      ['delete_transaction', { id: 'casey-t1' }],
      ['restore_transaction', { id: 'casey-t1' }],
      ['update_debt', { debt_id: 'casey-d1', note: 'x' }],
      ['record_debt_payment', { debt_id: 'casey-d1', amount: 1, date: '2026-12-01' }],
    ]) {
      const r = await tool(main, arden, name, args);
      expect(r.isError).toBe(true);
      expect(r.text).toBe('Not found');
    }
    expect(JSON.stringify(rows.get(USERS.casey.session))).toBe(before);
    // Every Supabase request Arden's token made was for Arden's row.
    const sids = supabaseCalls.map((c) => new URLSearchParams(c.query).get('session_id')).filter(Boolean);
    expect(sids.length).toBeGreaterThan(0);
    expect(sids.every((s) => s === `eq.${USERS.arden.session}` || s === `eq.${USERS.casey.session}`)).toBe(true);
  });

  it("Casey's own token sees only Casey's data", async () => {
    const casey = (await connect(main, 'casey')).access_token;
    const r = await tool(main, casey, 'list_transactions');
    expect(r.data.transactions.map((t) => t.id)).toEqual(['casey-t1']);
    expect((await tool(main, casey, 'update_transaction', { id: 'arden-t1', amount: 1 })).text).toBe('Not found');
  });

  it('changes saved from another device are kept', async () => {
    // The phone saved a new transaction; the connector's next write keeps it.
    const row = rows.get(USERS.arden.session);
    rows.set(USERS.arden.session, { ...row, updatedAt: row.updatedAt + 7, transactions: [{ id: 'phone-1', type: 'expense', name: 'Bus', amount: 2.5, date: '2026-12-12', category: 'Transport', notes: '' }, ...row.transactions] });
    await tool(main, arden, 'add_transaction', { date: '2026-12-12', amount: 4, type: 'expense', category: 'Food', description: 'Coffee' });
    const ids = rows.get(USERS.arden.session).transactions.map((t) => t.name);
    expect(ids).toContain('Bus');
    expect(ids).toContain('Coffee');
  });
});
