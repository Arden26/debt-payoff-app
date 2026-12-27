/**
 * Every /api request except sign-in itself needs a signed-in account. The account's data space
 * is attached as context.data.account, and handlers use that instead of anything the browser
 * sends, so knowing an old sync code no longer gives access to its data.
 */
import { ensureAuthSchema, accountFromRequest } from '../../server/auth.js';
import { accountFromConnector } from '../../server/connector.js';

const json = (body, status) => new Response(JSON.stringify(body), {
  status,
  headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
});

export async function onRequest(context) {
  const { request, env, data } = context;
  const url = new URL(request.url);

  // Refuse cross-site writes (the cookie is SameSite=Lax too; this is belt and braces).
  if (request.method !== 'GET' && request.method !== 'HEAD' && request.method !== 'OPTIONS') {
    const origin = request.headers.get('Origin');
    if (origin && new URL(origin).host !== url.host) return json({ error: 'bad_origin' }, 403);
  }

  if (url.pathname.startsWith('/api/auth/')) return context.next();
  // The reminder Worker's call: no account, it checks its own secret (reminders-run.js).
  if (url.pathname === '/api/reminders-run' || url.pathname === '/api/mail-run') return context.next();
  // The Apple Pay tap shortcut: no cookie, it sends the account's tap key (wallet-tap.js).
  if (url.pathname === '/api/wallet-tap') return context.next();
  // The Mac mini's tester: no account, it sends its own key (bug-report.js).
  if (url.pathname === '/api/bug-report') return context.next();
  if (!env.USAGE_DB) return json({ error: 'not_configured' }, 503);

  let account = null;
  try {
    await ensureAuthSchema(env.USAGE_DB);
    // The agent connector (workers/mcp) loads and saves with a one-minute token instead of a cookie.
    account = request.headers.get('Authorization')?.startsWith('Connector ')
      ? await accountFromConnector(env.USAGE_DB, request)
      : await accountFromRequest(env.USAGE_DB, request);
  } catch {
    return json({ error: 'db' }, 503);
  }
  if (!account) return json({ error: 'auth' }, 401);
  data.account = account;
  return context.next();
}
