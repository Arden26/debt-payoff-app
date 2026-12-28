/**
 * Sign in with Trailhead (OpenID Connect: authorization code + PKCE), next to FinanceOS's own
 * login. Off, and invisible, until the TRAILHEAD_CLIENT_SECRET Pages secret exists.
 * Steps: functions/api/auth/trailhead/[step].js. Combining two accounts: server/accountMerge.js.
 * Whole picture: docs/TRAILHEAD.md.
 *
 * - An account is joined to Trailhead's permanent `sub`, never by a matching email.
 * - Nobody gets an account here just by having one there: a new person goes through the same
 *   sign-up rules as everyone else (server/signupAccess.js).
 * - An ordinary trip only proves "this browser is signed in to Trailhead", so connecting or
 *   combining also needs the FinanceOS account's own proof.
 * - Forgot password is the exception: Trailhead must check the person again (prompt=login), and the
 *   ID token has to say it did, after we asked (auth_time). That check can be a password, Face ID or
 *   passkey, a recovery code or an emailed link; Trailhead doesn't say which. Never for the owner's account.
 */
import { hashToken, randomToken, readCookie } from './auth.js';
import { MAIN_ADDRESS } from '../src/lib/trailhead.js';
import { ensureSignupSchema, getSignupMode } from './signupAccess.js';

export const ISSUER = 'https://trailhead.spotterlink.app';
const ENDPOINTS = { authorize: `${ISSUER}/oauth/authorize`, token: `${ISSUER}/oauth/token`, userinfo: `${ISSUER}/oauth/userinfo`, jwks: `${ISSUER}/.well-known/jwks.json` };
const STATUS_URL = `${ISSUER}/api/status`;
const APP = 'financeos';
const CALLBACK = '/api/auth/trailhead/callback';
const CLOCK_SKEW_S = 60;
const TIMEOUT_MS = 8000;

export const trailheadReady = (env) => Boolean(env.TRAILHEAD_CLIENT_SECRET);
/** Works here. At the app's other addresses it's ready but not on, and the app says where to go. */
export const trailheadOn = (env, request) => trailheadReady(env) && new URL(request.url).origin === MAIN_ADDRESS;

// ── Storage ───────────────────────────────────────────────────────────────────

const SCHEMA = [
  `CREATE TABLE IF NOT EXISTS trailhead_links (
    sub TEXT PRIMARY KEY,
    user_id TEXT NOT NULL UNIQUE,
    email TEXT,
    created_at INTEGER NOT NULL
  )`,
  // A sign-in under way ('flow'), a Trailhead person with no account here yet ('new'), two
  // accounts waiting to be combined ('merge'), or someone choosing a new password ('reset'). Only the browser holding the cookie can use one.
  `CREATE TABLE IF NOT EXISTS trailhead_steps (
    token_hash TEXT PRIMARY KEY,
    kind TEXT NOT NULL,
    data TEXT NOT NULL,
    expires_at INTEGER NOT NULL
  )`,
];
const ready = new WeakSet();
export async function ensureTrailheadSchema(db) {
  if (ready.has(db)) return;
  await db.batch(SCHEMA.map((sql) => db.prepare(sql)));
  ready.add(db);
}

// 'flow' covers the whole time at Trailhead, which can mean finding a recovery key first. It asks for 20 at least.
const STEP_MINUTES = { flow: 30, new: 15, merge: 30, reset: 10 };
const cookieName = (kind) => (kind === 'flow' ? 'fos_th' : 'fos_th_next');
const stepCookie = (kind, token, age) => `${cookieName(kind)}=${token}; Path=/api/auth; HttpOnly; Secure; SameSite=Lax; Max-Age=${age}`;
export const clearStep = (kind) => stepCookie(kind, '', 0);

/** Remembers a step for this browser. Returns the cookie to set. */
export async function startStep(db, kind, data, now = Date.now()) {
  await ensureTrailheadSchema(db);
  const token = randomToken();
  await db.prepare('DELETE FROM trailhead_steps WHERE expires_at < ?1').bind(now).run();
  await db.prepare('INSERT INTO trailhead_steps (token_hash, kind, data, expires_at) VALUES (?1, ?2, ?3, ?4)')
    .bind(await hashToken(token), kind, JSON.stringify(data), now + STEP_MINUTES[kind] * 60000).run();
  return stepCookie(kind, token, STEP_MINUTES[kind] * 60);
}

async function stepHash(request, kind) {
  const token = readCookie(request, cookieName(kind));
  return token && /^[0-9a-f]{64}$/.test(token) ? hashToken(token) : null;
}

/** The step this browser is on, or null. */
export async function readStep(db, request, kind, now = Date.now()) {
  const hash = await stepHash(request, kind);
  if (!hash) return null;
  await ensureTrailheadSchema(db);
  const row = await db.prepare('SELECT data FROM trailhead_steps WHERE token_hash = ?1 AND kind = ?2 AND expires_at > ?3').bind(hash, kind, now).first();
  return row ? JSON.parse(row.data) : null;
}

/** Like readStep, but it can't be used again. */
export async function takeStep(db, request, kind, now = Date.now()) {
  const hash = await stepHash(request, kind);
  if (!hash) return null;
  await ensureTrailheadSchema(db);
  const row = await db.prepare('DELETE FROM trailhead_steps WHERE token_hash = ?1 AND kind = ?2 AND expires_at > ?3 RETURNING data').bind(hash, kind, now).first();
  return row ? JSON.parse(row.data) : null;
}

/**
 * Drops everything under way for this account. Called whenever its password changes: a step begun
 * with the old password, or a second reset, must not outlive it.
 */
export async function endSteps(db, userId) {
  await ensureTrailheadSchema(db);
  await db.prepare('DELETE FROM trailhead_steps WHERE instr(data, ?1) > 0').bind(JSON.stringify(userId)).run();
}

export async function updateStep(db, request, kind, data) {
  await db.prepare('UPDATE trailhead_steps SET data = ?3 WHERE token_hash = ?1 AND kind = ?2').bind(await stepHash(request, kind), kind, JSON.stringify(data)).run();
}

// ── Links ─────────────────────────────────────────────────────────────────────

export async function linkFor(db, { sub, userId }) {
  await ensureTrailheadSchema(db);
  return sub
    ? db.prepare('SELECT sub, user_id, email, created_at FROM trailhead_links WHERE sub = ?1').bind(sub).first()
    : db.prepare('SELECT sub, user_id, email, created_at FROM trailhead_links WHERE user_id = ?1').bind(userId).first();
}

/** Joins them. False when either side is already joined to something else. */
export async function addLink(db, userId, { sub, email }, now = Date.now()) {
  await ensureTrailheadSchema(db);
  await db.prepare('INSERT INTO trailhead_links (sub, user_id, email, created_at) VALUES (?1, ?2, ?3, ?4) ON CONFLICT DO NOTHING')
    .bind(sub, userId, email || null, now).run();
  return (await linkFor(db, { sub }))?.user_id === userId;
}

export async function removeLink(db, userId) {
  await ensureTrailheadSchema(db);
  await db.prepare('DELETE FROM trailhead_links WHERE user_id = ?1').bind(userId).run();
}

// ── OpenID Connect ────────────────────────────────────────────────────────────

const b64url = (bytes) => btoa(String.fromCharCode(...new Uint8Array(bytes))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const unb64url = (s) => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));
const redirectUri = (request) => new URL(request.url).origin + CALLBACK;

/** Starts a trip to Trailhead. `purpose`: 'signin', 'connect' or 'reset'. Returns { url, cookie }. */
export async function beginFlow(db, request, data) {
  const state = randomToken();
  const nonce = randomToken();
  const verifier = randomToken();
  const cookie = await startStep(db, 'flow', { ...data, state, nonce, verifier, startedAt: Date.now() });
  const url = new URL(ENDPOINTS.authorize);
  url.search = new URLSearchParams({
    response_type: 'code', client_id: APP, redirect_uri: redirectUri(request), scope: 'openid profile email', state, nonce,
    code_challenge: b64url(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier))), code_challenge_method: 'S256',
    ...(data.purpose === 'reset' ? { prompt: 'login' } : {}),
  }).toString();
  return { url: url.href, cookie };
}

let keyCache = { at: 0, keys: [] };
async function signingKey(kid, fetchImpl, now) {
  const find = () => keyCache.keys.find((k) => k.kid === kid && k.kty === 'RSA');
  // Unknown key: Trailhead may have changed it. Look again, but not more than once a minute.
  if (!find() ? now - keyCache.at > 60000 || !keyCache.keys.length : now - keyCache.at > 3600000) {
    const res = await fetchImpl(ENDPOINTS.jwks, { signal: AbortSignal.timeout(TIMEOUT_MS) });
    if (!res.ok) throw new Error(`jwks ${res.status}`);
    keyCache = { at: now, keys: (await res.json()).keys || [] };
  }
  const jwk = find();
  if (!jwk) throw new Error('unknown key');
  return crypto.subtle.importKey('jwk', { kty: jwk.kty, n: jwk.n, e: jwk.e }, { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['verify']);
}
/** Tests only. */
export const forgetKeys = () => { keyCache = { at: 0, keys: [] }; };

/** The ID token's claims, once its signature, issuer, audience, times and nonce all check out. Throws otherwise. */
export async function verifyIdToken(token, nonce, { fetchImpl = fetch, now = Date.now() } = {}) {
  const [h, p, s, extra] = String(token || '').split('.');
  if (!h || !p || !s || extra !== undefined) throw new Error('malformed');
  const json = (part) => JSON.parse(new TextDecoder().decode(unb64url(part)));
  const header = json(h);
  if (header.alg !== 'RS256') throw new Error('alg');
  const key = await signingKey(header.kid, fetchImpl, now);
  if (!(await crypto.subtle.verify('RSASSA-PKCS1-v1_5', key, unb64url(s), new TextEncoder().encode(`${h}.${p}`)))) throw new Error('signature');
  const c = json(p);
  const seconds = now / 1000;
  const aud = [c.aud].flat();
  if (c.iss !== ISSUER) throw new Error('issuer');
  if (!aud.includes(APP) || (aud.length > 1 && c.azp !== APP) || (c.azp !== undefined && c.azp !== APP)) throw new Error('audience');
  if (!Number.isFinite(c.exp) || c.exp + CLOCK_SKEW_S < seconds) throw new Error('expired');
  if (Number.isFinite(c.iat) && c.iat - CLOCK_SKEW_S > seconds) throw new Error('issued later');
  if (!nonce || c.nonce !== nonce) throw new Error('nonce');
  if (typeof c.sub !== 'string' || !c.sub || c.sub.length > 255) throw new Error('sub');
  return c;
}

/**
 * Did Trailhead check who they are after we sent them there (by any of its ways)? auth_time is in whole seconds.
 * Missing, or from before, means someone may just be holding a browser that was signed in already.
 */
export const freshSignIn = (flow, authTime, now = Date.now()) => Number.isFinite(authTime) && Number.isFinite(flow?.startedAt)
  && authTime >= Math.floor(flow.startedAt / 1000) && authTime <= now / 1000 + CLOCK_SKEW_S;

/** Swaps the code for who this is: { sub, email, name, access, authTime }. Throws when anything is off. */
export async function finishFlow(env, request, flow, code, { fetchImpl = fetch } = {}) {
  const res = await fetchImpl(ENDPOINTS.token, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' },
    body: new URLSearchParams({
      grant_type: 'authorization_code', code, redirect_uri: redirectUri(request), code_verifier: flow.verifier,
      client_id: APP, client_secret: env.TRAILHEAD_CLIENT_SECRET,
    }).toString(),
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (!res.ok) throw new Error(`token ${res.status}`);
  const tokens = await res.json();
  const claims = await verifyIdToken(tokens.id_token, flow.nonce, { fetchImpl });
  let info = claims;
  if (!claims.email && tokens.access_token) {
    // Email and name are only for showing and pre-filling, so sign-in works without them.
    const more = await fetchImpl(ENDPOINTS.userinfo, { headers: { Authorization: `Bearer ${tokens.access_token}` }, signal: AbortSignal.timeout(TIMEOUT_MS) })
      .then((r) => (r.ok ? r.json() : null)).catch(() => null);
    if (more?.sub === claims.sub) info = { ...more, ...claims };
  }
  const text = (v) => (typeof v === 'string' ? v.slice(0, 254) : '');
  return { sub: claims.sub, email: text(info.email).toLowerCase(), name: text(info.name), access: text(info.app_access), authTime: claims.auth_time };
}

// ── The one-time notice, and telling Trailhead who can join ───────────────────

async function setting(db, key) {
  await ensureSignupSchema(db);
  return (await db.prepare('SELECT value FROM app_settings WHERE key = ?1').bind(key).first())?.value ?? null;
}
const putSetting = (db, key, value) => db
  .prepare('INSERT INTO app_settings (key, value) VALUES (?1, ?2) ON CONFLICT (key) DO UPDATE SET value = ?2').bind(key, value).run();

/** Whether people are told once, in the app, that they can connect Trailhead. Off by default. */
export const noticeOn = async (db) => (await setting(db, 'trailhead_notice')) === 'on';
export async function setNotice(db, on) {
  await ensureSignupSchema(db);
  await putSetting(db, 'trailhead_notice', on ? 'on' : 'off');
}

const RETRY_MS = 10 * 60000;
/**
 * Tells Trailhead whether sign-in works here and who can join, only when that changed since the
 * last time it said OK. Never throws; a failed try is repeated after 10 minutes at the earliest.
 */
export async function reportStatus(env, db, { fetchImpl = fetch, now = Date.now() } = {}) {
  try {
    if (!env.TRAILHEAD_STATUS_TOKEN || env.ENVIRONMENT !== 'production') return false;
    const mode = await getSignupMode(db);
    const status = { ready: trailheadReady(env), signup_mode: mode === 'approval' ? 'ask' : mode };
    const key = JSON.stringify(status);
    const last = JSON.parse((await setting(db, 'trailhead_status')) || '{}');
    if (last.sent === key || (last.tried === key && now - last.at < RETRY_MS)) return false;
    await putSetting(db, 'trailhead_status', JSON.stringify({ ...last, tried: key, at: now }));
    const res = await fetchImpl(STATUS_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${env.TRAILHEAD_STATUS_TOKEN}` },
      body: JSON.stringify({ app: APP, ...status, updated_at: new Date(now).toISOString() }),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (!res.ok) return false;
    await putSetting(db, 'trailhead_status', JSON.stringify({ sent: key, at: now }));
    return true;
  } catch {
    return false;
  }
}
