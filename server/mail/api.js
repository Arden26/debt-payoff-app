/** The logic behind functions/api/mail.js, with the socket and fetch injected for tests. */
import { seal, unseal } from '../simplefin.js';
import { randomToken } from '../auth.js';
import { providerFor, isEmail } from './providers.js';
import { readImap, readGmail } from './read.js';
import { MailError } from './imap.js';
import { accessToken, authUrl, exchangeCode, gmailAddress, googleConfigured } from './google.js';
import {
  addItems, claimItems, ensureMailSchema, listLinks, markSync, removeLink, saveLink, unclaimedItems, MAX_MAILBOXES,
} from './store.js';

const MIN_GAP_MS = 60 * 1000;
const json = (body, status = 200) => new Response(JSON.stringify(body), {
  status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
});

const sealKey = (env) => ({ SIMPLEFIN_TOKEN_KEY: env.MAIL_TOKEN_KEY || env.SIMPLEFIN_TOKEN_KEY, SUPABASE_KEY: env.SUPABASE_KEY });
const scopeOf = (userId) => `mail:${userId}`;

const publicLinks = async (db, userId) => (await listLinks(db, userId))
  .map((l) => ({ address: l.address, kind: l.kind, lastSync: l.last_sync, error: l.error }));

export async function handleMail({ request, env, userId, openSocket, fetchImpl = fetch, now = Date.now() }) {
  const db = env.USAGE_DB;
  if (!db || !(env.MAIL_TOKEN_KEY || env.SIMPLEFIN_TOKEN_KEY || env.SUPABASE_KEY)) return json({ error: 'not_configured' }, 503);
  await ensureMailSchema(db);
  const url = new URL(request.url);
  const redirectUri = `${url.origin}/api/mail`;
  const lock = (address, value) => seal(sealKey(env), scopeOf(userId), value);
  const full = async (address) => {
    const links = await listLinks(db, userId);
    return links.length >= MAX_MAILBOXES && !links.some((l) => l.address === address);
  };

  if (request.method === 'GET') {
    const code = url.searchParams.get('code');
    const state = url.searchParams.get('state');
    if (!state) return json({ google: googleConfigured(env), links: await publicLinks(db, userId) });
    const back = (result) => new Response(null, { status: 302, headers: { Location: `/?mail=${result}#/settings` } });
    const row = await db.prepare('SELECT user_id, at FROM mail_states WHERE state = ?').bind(state).first();
    await db.prepare('DELETE FROM mail_states WHERE state = ?').bind(state).run();
    if (!row || row.user_id !== userId || now - row.at > 600000 || !code || !googleConfigured(env)) return back('failed');
    try {
      const tokens = await exchangeCode(env, code, redirectUri, fetchImpl);
      if (!tokens.refresh_token) return back('failed');
      const address = await gmailAddress(tokens.access_token, fetchImpl);
      if (await full(address)) return back('failed');
      await saveLink(db, userId, { address, kind: 'google', secret: await lock(address, tokens.refresh_token) }, 0);
      return back('connected');
    } catch {
      return back('failed');
    }
  }
  if (request.method !== 'POST') return json({ error: 'method_not_allowed' }, 405);

  const text = await request.text();
  if (text.length > 8192) return json({ error: 'too_long' }, 413);
  let body;
  try { body = JSON.parse(text); } catch { return json({ error: 'bad_json' }, 400); }

  const readLink = async (link) => {
    const secret = await unseal(sealKey(env), scopeOf(userId), link.secret);
    const cursor = link.cursor ? JSON.parse(link.cursor) : null;
    if (link.kind === 'google') return readGmail(await accessToken(env, secret, fetchImpl), { cursor, now, fetchImpl });
    const provider = providerFor(link.address);
    return readImap(openSocket(provider.host), { user: link.address, password: secret, cursor, now });
  };

  if (body?.action === 'connect') {
    const address = String(body.email || '').trim().toLowerCase();
    // Google shows app passwords with spaces in; they aren't part of it.
    const password = String(body.password || '').replace(/\s+/g, '');
    if (!isEmail(address)) return json({ error: 'bad_email' }, 400);
    const provider = providerFor(address);
    if (!provider || provider.unsupported) return json({ error: 'unsupported' }, 400);
    if (!password || password.length > 100) return json({ error: 'bad_login' }, 400);
    if (await full(address)) return json({ error: 'link_limit' }, 403);
    try {
      const { items, cursor } = await readImap(openSocket(provider.host), { user: address, password, now });
      await saveLink(db, userId, { address, kind: 'imap', secret: await lock(address, password), cursor }, now);
      await addItems(db, userId, items, now);
    } catch (err) {
      return json({ error: err instanceof MailError && err.code === 'bad_login' ? 'bad_login' : 'unreachable' }, 400);
    }
    return json({ links: await publicLinks(db, userId) });
  }

  if (body?.action === 'sync') {
    for (const link of await listLinks(db, userId)) {
      if (link.last_sync && now - link.last_sync < MIN_GAP_MS) continue;
      try {
        const { items, cursor } = await readLink(link);
        await addItems(db, userId, items, now);
        await markSync(db, userId, link.address, { cursor }, now);
      } catch (err) {
        await markSync(db, userId, link.address, { error: err instanceof MailError ? err.code : 'server' }, now);
      }
    }
    return json({ links: await publicLinks(db, userId), items: await unclaimedItems(db, userId) });
  }

  if (body?.action === 'claim') return json({ ok: true, claimed: await claimItems(db, userId, body.ids, now) });
  if (body?.action === 'remove') {
    await removeLink(db, userId, String(body.address || ''));
    return json({ links: await publicLinks(db, userId) });
  }
  if (body?.action === 'google') {
    if (!googleConfigured(env)) return json({ error: 'not_configured' }, 503);
    const state = randomToken();
    await db.prepare('DELETE FROM mail_states WHERE at < ?').bind(now - 600000).run();
    await db.prepare('INSERT INTO mail_states (state, user_id, at) VALUES (?, ?, ?)').bind(state, userId, now).run();
    return json({ url: authUrl(env, redirectUri, state) });
  }
  return json({ error: 'bad_action' }, 400);
}
