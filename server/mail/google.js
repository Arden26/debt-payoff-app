/**
 * "Continue with Google": read-only Gmail access, one tap. Offered only when the Pages secrets
 * GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET are set (docs/EMAIL_ALERTS.md).
 */
import { MailError } from './imap.js';

export const SCOPE = 'https://www.googleapis.com/auth/gmail.readonly';
export const googleConfigured = (env) => Boolean(env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET);

export function authUrl(env, redirectUri, state) {
  return `https://accounts.google.com/o/oauth2/v2/auth?${new URLSearchParams({
    client_id: env.GOOGLE_CLIENT_ID, redirect_uri: redirectUri, response_type: 'code',
    scope: SCOPE, access_type: 'offline', prompt: 'consent', state,
  })}`;
}

async function token(env, fields, fetchImpl) {
  const res = await fetchImpl('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ client_id: env.GOOGLE_CLIENT_ID, client_secret: env.GOOGLE_CLIENT_SECRET, ...fields }).toString(),
  });
  if (!res.ok) throw new MailError(res.status === 400 || res.status === 401 ? 'bad_login' : 'server');
  return res.json();
}

export const exchangeCode = (env, code, redirectUri, fetchImpl = fetch) =>
  token(env, { code, redirect_uri: redirectUri, grant_type: 'authorization_code' }, fetchImpl);

export const accessToken = async (env, refresh, fetchImpl = fetch) =>
  (await token(env, { refresh_token: refresh, grant_type: 'refresh_token' }, fetchImpl)).access_token;

export async function gmailAddress(access, fetchImpl = fetch) {
  const res = await fetchImpl('https://gmail.googleapis.com/gmail/v1/users/me/profile', { headers: { Authorization: `Bearer ${access}` } });
  if (!res.ok) throw new MailError('server');
  return String((await res.json()).emailAddress || '').toLowerCase();
}
