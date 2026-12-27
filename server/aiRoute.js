/**
 * Arden's own AI server (AgentOS on the homelab), an ask-only door made for apps:
 * docs/APP_AI.md in the agentos repo. Arden's choice, Dec 25 2026.
 *
 * Needs the LOCAL_AI_* settings in localAI.js plus LOCAL_AI_KEY (a Secret: a key that can only ask
 * questions, sent to this address and nowhere else). Saving the key changes nothing by itself: the
 * owner taps "Test and switch on" in Admin → People, a made-up question goes through, and only a
 * right answer turns it on (kept in D1, so switching needs no new deployment). While it's on, every
 * homelab question goes here instead of LOCAL_AI_URL; asking both would make the homelab swap
 * models and forget what it had read. Workers AI stays the backup for questions.
 *
 * Reading ahead: most of the wait is the model reading the summary, so the app can send it when the
 * chat opens (warmServer). Only for people who turned on "Faster answers", and never to a cloud AI.
 */
import { localConfigured, runLocal } from './localAI.js';
import { chatMessages, validateChat, BRIEF_CHAT_SCHEMA } from './aiPrompts.js';

const DEFAULT_URL = 'https://agentos-ai.spotterlink.app';
/** Reading ahead takes 15-30 s; hanging up stops it, so give it room. */
export const WARM_TIMEOUT_MS = 75_000;
/**
 * Longest answer to ask for. The server's model holds 12,288 tokens, question and answer together,
 * and the largest prompt is about 11,000. A brief answer rarely needs 300.
 */
export const OWN_MAX_TOKENS = 1200;
/** Reading ahead has its own daily count, apart from the questions. */
export const DAILY_WARMS = 80;

export const serverReady = (env) => Boolean(env?.LOCAL_AI_KEY && localConfigured(env) && env.ASSISTANT_PRIMARY === 'local');

const headersFor = (env) => ({
  'Content-Type': 'application/json',
  'CF-Access-Client-Id': env.LOCAL_AI_CLIENT_ID,
  'CF-Access-Client-Secret': env.LOCAL_AI_CLIENT_SECRET,
  Authorization: `Bearer ${env.LOCAL_AI_KEY}`,
});

/** Where runLocal() should ask: { base, model, headers }. The server picks the model itself. */
export const serverRoute = (env) => ({ base: DEFAULT_URL, model: 'auto', headers: headersFor(env) });

/** A server that's up answers this at once, even while its model is busy with a question. */
export const ALIVE_TIMEOUT_MS = 3_000;
const TRUST_UP_MS = 30_000;
const TRUST_DOWN_MS = 60_000;
let seen = { up: false, until: 0 }; // per Worker instance: saves asking again for every question

/**
 * Is the server up? Asked before every question and warm-up, so one that's off or stuck costs a
 * few seconds at most instead of the 25 s a question waits for its first word (or 75 s for a
 * warm-up). Remembered for a moment.
 */
export async function serverUp(env, { fetchImpl = fetch, now = Date.now, timeout = ALIVE_TIMEOUT_MS } = {}) {
  if (now() < seen.until) return seen.up;
  let up = false;
  try {
    const res = await fetchImpl(`${DEFAULT_URL}/v1/models`, { headers: headersFor(env), redirect: 'manual', signal: AbortSignal.timeout(timeout) });
    up = res.ok;
    await res.body?.cancel();
  } catch { /* off, stuck or out of reach */ }
  seen = { up, until: now() + (up ? TRUST_UP_MS : TRUST_DOWN_MS) };
  return up;
}

/** For tests, and after a question the server didn't manage: ask again next time. */
export const forgetServerUp = () => { seen = { up: false, until: 0 }; };

const TABLE = 'CREATE TABLE IF NOT EXISTS ai_server (id INTEGER PRIMARY KEY, active INTEGER NOT NULL, tested_at INTEGER, result TEXT)';

/** { ready, on, testedAt, result } for the admin panel. */
export async function serverStatus(env, db) {
  const ready = serverReady(env);
  if (!ready || !db) return { ready, on: false, testedAt: null, result: null };
  try {
    await db.prepare(TABLE).run();
    const row = await db.prepare('SELECT active, tested_at, result FROM ai_server WHERE id = 1').first();
    return { ready, on: Boolean(row?.active), testedAt: row?.tested_at ?? null, result: row?.result ? JSON.parse(row.result) : null };
  } catch {
    return { ready, on: false, testedAt: null, result: null };
  }
}

export const serverOn = async (env, db) => (await serverStatus(env, db)).on;

async function save(db, active, result, now) {
  await db.prepare(TABLE).run();
  await db.prepare(`INSERT INTO ai_server (id, active, tested_at, result) VALUES (1, ?1, ?2, ?3)
    ON CONFLICT (id) DO UPDATE SET active = ?1, tested_at = COALESCE(?2, tested_at), result = COALESCE(?3, result)`)
    .bind(active ? 1 : 0, now, result ? JSON.stringify(result) : null).run();
}

export const switchServerOff = (db) => save(db, false, null, null);

/** Has the server read the prompt ahead. `system` is the exact system message the question will use. */
export async function warmServer(env, system, { fetchImpl = fetch, timeout = WARM_TIMEOUT_MS } = {}) {
  const started = Date.now();
  const res = await fetchImpl(`${DEFAULT_URL}/v1/warm`, {
    method: 'POST',
    headers: headersFor(env),
    // Some models only take in the system message together with a first message.
    body: JSON.stringify({ model: 'auto', messages: [system, { role: 'user', content: 'Hello' }] }),
    redirect: 'manual',
    signal: AbortSignal.timeout(timeout),
  });
  if (!res.ok) throw new Error(`server_http_${res.status}`);
  const body = await res.json();
  if (!body?.ok) throw new Error('server_bad_answer');
  return { model: String(body.model ?? '').slice(0, 60), ms: Date.now() - started };
}

/** Made-up numbers for the test: nothing of anyone's is in it. */
const TEST_FACTS = {
  today: '2026-01-05', weekday: 'Monday',
  debt: { total: 3120, debts: [{ name: 'Sample Visa', balance: 2417, apr: 24.99, minPayment: 75 }, { name: 'Sample Loan', balance: 703, apr: 6, minPayment: 50 }] },
};

/**
 * Sends the made-up question through the new address: reads ahead, then asks. Switches it on only
 * when the answer is right. Returns { ok, step, error?, model, warmMs, askMs }.
 */
export async function testServer(env, db, { fetchImpl = fetch, now = Date.now() } = {}) {
  const result = { ok: false, step: 'read' };
  try {
    const messages = chatMessages(TEST_FACTS, [{ role: 'user', content: 'What is the balance on my Sample Visa?' }], {}, { brief: true });
    const warm = await warmServer(env, messages[0], { fetchImpl });
    result.warmMs = warm.ms;
    result.step = 'ask';
    const started = Date.now();
    const answer = await runLocal(env, messages, BRIEF_CHAT_SCHEMA, { maxTokens: OWN_MAX_TOKENS, fetchImpl, route: serverRoute(env) });
    result.askMs = Date.now() - started;
    result.model = warm.model;
    result.step = 'check';
    const reply = validateChat(answer.text)?.reply ?? '';
    if (!/2,?417/.test(reply)) throw new Error('wrong_answer');
    result.ok = true;
    delete result.step;
  } catch (err) {
    result.error = String(err?.name === 'TimeoutError' ? 'timeout' : err?.message ?? err).slice(0, 80);
  }
  // A failed test leaves everything where it was: off stays off, on stays on.
  await save(db, result.ok || (await serverOn(env, db)), result, now);
  return result;
}
