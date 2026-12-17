/**
 * The connector's own pages:
 *
 * - /authorize: Claude sends you here to connect. You sign in with your FinanceOS email (or
 *   username) and password, checked by the app's own sign-in code (server/auth.js: same
 *   password hashes, same lockout), and choose Allow or Deny. Only accounts in
 *   MCP_ALLOWED_USER_IDS can finish; everyone else is turned away before any grant exists.
 * - /connections: sign in to disconnect Claude, which revokes every grant and token it holds.
 *
 * Nothing here logs a password, a token or a request body.
 */
import { AuthorizationError, CimdFetchError } from '@cloudflare/workers-oauth-provider';
import { checkLogin, ensureAuthSchema } from '../../../server/auth.js';
import { isAllowed } from './store.js';

const esc = (value) => String(value ?? '').replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

const SECURITY_HEADERS = {
  'Content-Type': 'text/html; charset=utf-8',
  'Cache-Control': 'no-store',
  'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; form-action 'self' https:; frame-ancestors 'none'; base-uri 'none'",
  'X-Frame-Options': 'DENY',
  'Referrer-Policy': 'no-referrer',
  'X-Content-Type-Options': 'nosniff',
};

function page(title, body, status = 200, extraHeaders) {
  const headers = new Headers(extraHeaders);
  for (const [k, v] of Object.entries(SECURITY_HEADERS)) headers.set(k, v);
  const html = `<!doctype html><html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title)}</title>
<style>
  :root { color-scheme: light dark; --bg:#f6f4ef; --card:#fff; --ink:#1d1b16; --muted:#6b665c; --line:#e3ded3; --accent:#2f6f5e; --bad:#a23b2a; }
  @media (prefers-color-scheme: dark) { :root { --bg:#14130f; --card:#1d1c17; --ink:#f1ede4; --muted:#a39d90; --line:#34312a; --accent:#6fc2a8; --bad:#f08b78; } }
  * { box-sizing: border-box; }
  body { margin:0; min-height:100vh; display:grid; place-items:center; background:var(--bg); color:var(--ink);
         font: 16px/1.45 -apple-system, BlinkMacSystemFont, "Segoe UI", Inter, sans-serif; padding: 24px; }
  main { width:100%; max-width:420px; background:var(--card); border:1px solid var(--line); border-radius:20px; padding:28px; }
  h1 { font-size:22px; margin:0 0 8px; } p { margin:0 0 14px; color:var(--muted); }
  label { display:block; font-size:14px; margin:14px 0 6px; color:var(--muted); }
  input { width:100%; font-size:16px; padding:12px 14px; border-radius:12px; border:1px solid var(--line); background:transparent; color:var(--ink); }
  .row { display:flex; gap:10px; margin-top:22px; }
  button { flex:1; font-size:16px; padding:12px; border-radius:12px; border:1px solid var(--line); background:transparent; color:var(--ink); cursor:pointer; }
  button.primary { background:var(--accent); border-color:var(--accent); color:#fff; font-weight:600; }
  .error { color:var(--bad); font-weight:600; } .note { font-size:13px; } strong { color:var(--ink); }
</style></head><body><main>${body}</main></body></html>`;
  return new Response(html, { status, headers });
}

const ipOf = (request) => request.headers.get('CF-Connecting-IP') || 'local';

function signInFields() {
  return `<label for="login">Email or username</label>
  <input id="login" name="login" autocomplete="username" required maxlength="254" autocapitalize="none" spellcheck="false">
  <label for="password">Password</label>
  <input id="password" name="password" type="password" autocomplete="current-password" required maxlength="200">`;
}

function consentPage(details, handle, action, error) {
  const name = esc(details.clientName || 'An app');
  const origin = details.clientDomain
    ? `Published by <strong>${esc(details.clientDomain)}</strong>.`
    : 'This app registered itself, so its name is not verified.';
  return `<h1>Connect ${name} to FinanceOS</h1>
<p>${name} will be able to <strong>read and change</strong> your FinanceOS transactions and debts with friends. ${origin}</p>
<p class="note">Access goes to <strong>${esc(details.redirectHost)}</strong>.${details.redirectIsLoopback ? ' <strong>That is an app on your own computer.</strong> Only continue if you just started connecting from it.' : ''}</p>
${error ? `<p class="error" role="alert">${esc(error)}</p>` : ''}
<form method="post" action="${esc(action)}">
  <input type="hidden" name="handle" value="${esc(handle)}">
  ${signInFields()}
  <div class="row">
    <button name="decision" value="deny" formnovalidate>Deny</button>
    <button class="primary" name="decision" value="approve">Sign in and allow</button>
  </div>
</form>`;
}

const LOGIN_ERRORS = {
  wrong: 'That email or username and password don’t match.',
  locked: 'Too many tries. Wait 15 minutes and try again.',
};

function authError(error) {
  if (error instanceof AuthorizationError && error.redirectTo) return Response.redirect(error.redirectTo, 302);
  if (error instanceof AuthorizationError || error instanceof CimdFetchError) {
    const message = error instanceof AuthorizationError ? error.description : 'This app could not be verified.';
    return page('Can’t connect', `<h1>Can’t connect</h1><p>${esc(message || 'This sign-in link is not valid any more. Start connecting again from Claude.')}</p>`, 400);
  }
  throw error;
}

/** GET and POST /authorize. */
export async function authorize(request, env) {
  const oauth = env.OAUTH_PROVIDER;
  const url = new URL(request.url);
  const action = `${url.pathname}${url.search}`;
  try {
    if (request.method === 'GET') {
      const authRequest = await oauth.parseAuthRequest(request);
      const details = await oauth.describeConsent(authRequest);
      const consent = await oauth.beginConsent(authRequest);
      return page('Connect to FinanceOS', consentPage(details, consent.handle, action), 200, consent.headers);
    }
    if (request.method !== 'POST') return new Response('Method not allowed', { status: 405 });

    const form = await request.formData();
    const handle = String(form.get('handle') || '');
    if (form.get('decision') !== 'approve') {
      const denied = await oauth.denyConsent(request, handle);
      return new Response(null, { status: 302, headers: denied.headers });
    }

    const db = env.USAGE_DB;
    await ensureAuthSchema(db);
    const { user, error } = await checkLogin(db, String(form.get('login') || ''), String(form.get('password') || ''), ipOf(request));
    if (error) {
      // The same page again, with the same one-time handle (it hasn't been used yet).
      const authRequest = await oauth.parseAuthRequest(request);
      const details = await oauth.describeConsent(authRequest);
      return page('Connect to FinanceOS', consentPage(details, handle, action, LOGIN_ERRORS[error]), error === 'locked' ? 429 : 401);
    }
    if (!isAllowed(env, user.id)) {
      // A real FinanceOS account that isn't on the connector's allowlist: no grant, no code.
      await oauth.denyConsent(request, handle).catch(() => {});
      return page('Not available', '<h1>Not available for this account</h1><p>Connecting Claude is turned off for this FinanceOS account.</p>', 403);
    }

    const approved = await oauth.approveConsent(request, handle);
    const { redirectTo } = await oauth.completeAuthorization({
      request: approved.request,
      userId: user.id,
      metadata: { connectedAt: Date.now() },
      scope: approved.request.scope,
      props: { userId: user.id },
    });
    approved.headers.set('Location', redirectTo);
    return new Response(null, { status: 302, headers: approved.headers });
  } catch (error) {
    return authError(error);
  }
}

/** Revoke every grant (and so every access and refresh token) this account has given. */
export async function revokeAll(env, userId) {
  const oauth = env.OAUTH_PROVIDER;
  let cursor;
  let count = 0;
  do {
    const list = await oauth.listUserGrants(userId, { cursor, limit: 100 });
    for (const grant of list.items) {
      await oauth.revokeGrant(grant.id, userId);
      count += 1;
    }
    cursor = list.cursor;
  } while (cursor);
  return count;
}

/** GET and POST /connections: sign in to disconnect Claude. */
export async function connections(request, env) {
  const form = `<form method="post">${signInFields()}
  <div class="row"><button class="primary" name="decision" value="revoke">Disconnect Claude</button></div></form>`;
  if (request.method === 'GET') {
    return page('Disconnect Claude', `<h1>Disconnect Claude from FinanceOS</h1>
<p>Sign in to end every Claude connection to your account. Claude will need you to sign in again to reconnect.</p>${form}`);
  }
  if (request.method !== 'POST') return new Response('Method not allowed', { status: 405 });
  const body = await request.formData();
  const db = env.USAGE_DB;
  await ensureAuthSchema(db);
  const { user, error } = await checkLogin(db, String(body.get('login') || ''), String(body.get('password') || ''), ipOf(request));
  if (error) {
    return page('Disconnect Claude', `<h1>Disconnect Claude from FinanceOS</h1><p class="error" role="alert">${esc(LOGIN_ERRORS[error])}</p>${form}`, error === 'locked' ? 429 : 401);
  }
  const count = await revokeAll(env, user.id);
  return page('Disconnected', `<h1>Disconnected</h1><p>${count ? `Ended ${count} Claude connection${count === 1 ? '' : 's'}.` : 'Claude wasn’t connected to this account.'} Its tokens stop working right away.</p>`);
}
