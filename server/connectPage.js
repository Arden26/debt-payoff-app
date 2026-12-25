/**
 * The small pages for connecting an agent app: sign in (functions/api/auth/connect.js, on the
 * app's own address so the phone offers the saved password) and Allow (workers/mcp). Plain HTML
 * that works without the app or its styles.
 */
import { randomToken } from './auth.js';

export const esc = (value) => String(value ?? '').replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

/**
 * A second tap on a slow connection would cancel the first request after it used the one-time form,
 * and end in an error. So a form sends once; coming back to the page turns it on again.
 */
const SEND_ONCE = `let sent = false;
addEventListener('submit', (e) => {
  if (sent) { e.preventDefault(); return; }
  sent = true;
  if (e.submitter) e.submitter.textContent = e.submitter.dataset.busy || 'One moment…';
});
addEventListener('pageshow', (e) => { if (e.persisted) location.reload(); });`;

const securityHeaders = (nonce, formAction, referrer) => ({
  'Content-Type': 'text/html; charset=utf-8',
  'Cache-Control': 'no-store',
  'Content-Security-Policy': `default-src 'none'; script-src 'nonce-${nonce}'; style-src 'unsafe-inline'; form-action ${formAction}; frame-ancestors 'none'; base-uri 'none'`,
  'X-Frame-Options': 'DENY',
  'Referrer-Policy': referrer,
  'X-Content-Type-Options': 'nosniff',
});

export function page(title, body, status = 200, extraHeaders, { formAction = "'self' https:", referrer = 'no-referrer' } = {}) {
  const nonce = randomToken().slice(0, 32);
  const headers = new Headers(extraHeaders);
  for (const [k, v] of Object.entries(securityHeaders(nonce, formAction, referrer))) headers.set(k, v);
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
  summary { cursor:pointer; font-size:14px; color:var(--muted); margin-top:18px; } ul { margin:0 0 14px; padding-left:20px; color:var(--muted); }
  .row { display:flex; gap:10px; margin-top:22px; }
  button { flex:1; font-size:16px; padding:12px; border-radius:12px; border:1px solid var(--line); background:transparent; color:var(--ink); cursor:pointer; touch-action:manipulation; }
  button.primary { background:var(--accent); border-color:var(--accent); color:#fff; font-weight:600; }
  form.deny { margin-top:10px; display:flex; }
  .error { color:var(--bad); font-weight:600; } .note { font-size:13px; } strong { color:var(--ink); }
</style></head><body><main>${body}</main><script nonce="${nonce}">${SEND_ONCE}</script></body></html>`;
  return new Response(html, { status, headers });
}

export function signInFields(login = '') {
  return `<label for="login">Email or username</label>
  <input id="login" name="login" autocomplete="username" required maxlength="254" autocapitalize="none" spellcheck="false" value="${esc(login)}">
  <label for="password">Password</label>
  <input id="password" name="password" type="password" autocomplete="current-password" required maxlength="200">`;
}

export const LOGIN_ERRORS = {
  wrong: 'That email or username and password don’t match.',
  locked: 'Too many tries. Wait 15 minutes and try again.',
  expired: 'That took a little too long. Sign in to finish.',
};

/** Allow is each form's only button, so the keyboard's Go key can never mean Deny. */
const allowButton = (label, value) => `<input type="hidden" name="decision" value="${value}">
  <div class="row"><button class="primary" data-busy="Connecting…">${label}</button></div>`;

/** The Allow page. `user`: already known here, so one tap; otherwise the password too. */
export function consentPage(details, handle, action, error, user, login) {
  const name = esc(details.clientName || 'An app');
  const origin = details.clientDomain
    ? `Published by <strong>${esc(details.clientDomain)}</strong>.`
    : 'This app registered itself, so its name is not verified.';
  return `<h1>Connect ${name} to FinanceOS</h1>
<p>${name} will be able to:</p>
<ul><li>see your bills, debts, transactions and pay links</li><li>mark bills paid, and add or change transactions</li></ul>
<p>It never gets your FinanceOS password or any bank login.</p>
<p class="note">${origin} Access goes to <strong>${esc(details.redirectHost)}</strong>.${details.redirectIsLoopback ? ' <strong>That is an app on your own computer.</strong> Only continue if you just started connecting from it.' : ''}</p>
${error ? `<p class="error" role="alert">${esc(error)}</p>` : ''}
${user ? `<form method="post" action="${esc(action)}">
  <input type="hidden" name="handle" value="${esc(handle)}">
  <p>Signed in as <strong>${esc(user.email)}</strong></p>
  ${allowButton('Allow', 'allow')}
</form>` : ''}
${user ? '<details><summary>Not you? Use another account</summary>' : ''}
<form method="post" action="${esc(action)}">
  <input type="hidden" name="handle" value="${esc(handle)}">
  ${signInFields(login)}
  ${allowButton('Sign in and allow', 'approve')}
</form>
${user ? '</details>' : ''}
<form class="deny" method="post" action="${esc(action)}">
  <input type="hidden" name="handle" value="${esc(handle)}">
  <button name="decision" value="deny">Deny</button>
</form>`;
}
