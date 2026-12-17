/**
 * A short-lived Supabase token that names one account's row, for row-level security.
 *
 * Signed with the project's JWT secret (HS256), role `authenticated`, and a `session_id` claim.
 * The policy in README.md ("Row-level security") only lets such a token read or change the
 * `sessions` row with that session_id, so even a bug in this Worker couldn't reach another row.
 */
const b64url = (bytes) => btoa(String.fromCharCode(...new Uint8Array(bytes))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const enc = new TextEncoder();

export async function scopedSupabaseToken(secret, account, now = Date.now()) {
  const header = b64url(enc.encode(JSON.stringify({ alg: 'HS256', typ: 'JWT' })));
  const iat = Math.floor(now / 1000);
  const payload = b64url(enc.encode(JSON.stringify({
    role: 'authenticated',
    sub: account.userId,
    session_id: account.sessionId,
    iat,
    exp: iat + 60,
  })));
  const key = await crypto.subtle.importKey('raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const sig = await crypto.subtle.sign('HMAC', key, enc.encode(`${header}.${payload}`));
  return `${header}.${payload}.${b64url(sig)}`;
}
