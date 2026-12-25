/**
 * Daily Workers AI budget, enforced before every model call.
 *
 * Workers AI's free allocation is 10,000 Neurons per day per *account* (shared by every app
 * on the account), resetting at 00:00 UTC. On the Free plan going over just fails; on the Paid
 * plan it's billed. So this app never spends more than APP_DAILY_NEURONS, leaving the rest of
 * the allocation for other projects, and caps each sync code so one user can't use it all.
 *
 * Flow: reserve the worst case (estimated input + max output) before calling the model, then
 * settle to the real usage the model reports. Reservations are atomic SQL updates guarded by
 * the cap, so concurrent requests can't overshoot. Any failure refunds the reservation.
 */

export const APP_DAILY_NEURONS = 6000; // of the account-wide 10,000/day free allocation
export const SESSION_DAILY_CALLS = 12; // per sync code per UTC day
export const SESSION_DAILY_CHATS = 40; // assistant messages per sync code per UTC day (counted apart)

// Neurons per token, from https://developers.cloudflare.com/workers-ai/platform/pricing/
export const MODELS = {
  coach: {
    id: '@cf/meta/llama-3.3-70b-instruct-fp8-fast',
    inPerToken: 26668 / 1e6,
    outPerToken: 204805 / 1e6,
    maxTokens: 900,
  },
  // The in-app assistant (Dec 24 2026): the best of the free models tried on its real prompt. It
  // answered in 2-9 s, kept to plans over several messages and filled in every change asked for.
  // It thinks before it answers (kept low), so maxTokens has room for that.
  oss: {
    id: '@cf/openai/gpt-oss-120b',
    inPerToken: 31818 / 1e6,
    outPerToken: 68182 / 1e6,
    maxTokens: 2000,
    format: 'named_schema',
    extra: { reasoning_effort: 'low' },
  },
  // The assistant's first backup. It was first choice until it kept getting lost in its private
  // working: writing sums until it was cut off (~40 s), then starting over.
  chat: {
    id: '@cf/meta/llama-3.3-70b-instruct-fp8-fast',
    inPerToken: 26668 / 1e6,
    outPerToken: 204805 / 1e6,
    maxTokens: 1200,
  },
  // The assistant when a photo is attached and Claude isn't set up: Llama 4 Scout reads images.
  vision: {
    id: '@cf/meta/llama-4-scout-17b-16e-instruct',
    inPerToken: 24545 / 1e6,
    outPerToken: 77273 / 1e6,
    maxTokens: 1200,
  },
  categorize: {
    id: '@cf/meta/llama-3.1-8b-instruct',
    inPerToken: 25608 / 1e6,
    outPerToken: 75147 / 1e6,
    maxTokens: 700,
  },
  // Backups (Dec 19 2026): different models run on different machines at Cloudflare, so when the
  // first one is busy ("3040: capacity") another usually isn't. Both are cheaper than Llama 3.3.
  scout: {
    id: '@cf/meta/llama-4-scout-17b-16e-instruct',
    inPerToken: 24545 / 1e6,
    outPerToken: 77273 / 1e6,
    maxTokens: 1200,
  },
  // Mistral's model card documents guided_json (a JSON schema to follow) rather than response_format.
  mistral: {
    id: '@cf/mistralai/mistral-small-3.1-24b-instruct',
    inPerToken: 31876 / 1e6,
    outPerToken: 50488 / 1e6,
    maxTokens: 1200,
    format: 'guided_json',
  },
};

/**
 * Which Workers AI models each task tries, in order, when the one before is busy, errors or gives
 * an unusable answer. Photos only go to models that read images (Mistral's image input isn't
 * documented on Workers AI, so it isn't trusted with them).
 */
export const MODEL_CHAINS = {
  chat: ['oss', 'chat', 'scout', 'mistral'],
  vision: ['vision'],
  coach: ['coach', 'scout', 'mistral'],
  categorize: ['categorize', 'scout'],
};

/** The model entries for a task, first choice first. */
export function modelChain(task) {
  return (MODEL_CHAINS[task] || []).map((key) => ({ key, ...MODELS[key] })).filter((m) => m.id);
}

/** Conservative token estimate: ~3 characters per token (real English text is ~4). */
export const IMAGE_TOKENS = 1700; // a generous guess per attached photo

export function estimateTokens(text) {
  return Math.ceil(String(text).length / 3);
}

export function neuronsFor(model, inputTokens, outputTokens) {
  return inputTokens * model.inPerToken + outputTokens * model.outPerToken;
}

export function utcDay(now = new Date()) {
  return now.toISOString().slice(0, 10);
}

/** Store a hash, never the sync code itself — the code is the only key to a user's data. */
export async function hashScope(sessionId) {
  const bytes = new TextEncoder().encode(`financeos-ai:${sessionId}`);
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return [...new Uint8Array(digest)].slice(0, 12).map((b) => b.toString(16).padStart(2, '0')).join('');
}

export const SCHEMA = `CREATE TABLE IF NOT EXISTS ai_usage (
  day TEXT NOT NULL,
  scope TEXT NOT NULL,
  neurons REAL NOT NULL DEFAULT 0,
  calls INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (day, scope)
)`;

/**
 * Try to reserve `neurons` for one call. Returns { ok, reason?, remaining }.
 * `db` is a D1 binding.
 */
export async function reserve(db, scope, neurons, { day = utcDay(), budget = APP_DAILY_NEURONS, perSession = SESSION_DAILY_CALLS } = {}) {
  await db.prepare(SCHEMA).run();
  await db.batch([
    db.prepare(`INSERT INTO ai_usage (day, scope) VALUES (?1, '*') ON CONFLICT DO NOTHING`).bind(day),
    db.prepare(`INSERT INTO ai_usage (day, scope) VALUES (?1, ?2) ON CONFLICT DO NOTHING`).bind(day, scope),
  ]);

  // Per-sync-code call limit first, so a rejected user never touches the shared budget.
  const session = await db
    .prepare(`UPDATE ai_usage SET calls = calls + 1 WHERE day = ?1 AND scope = ?2 AND calls < ?3 RETURNING calls`)
    .bind(day, scope, perSession)
    .first();
  if (!session) return { ok: false, reason: 'session_limit', remaining: await remainingNeurons(db, day, budget) };

  const global = await db
    .prepare(`UPDATE ai_usage SET neurons = neurons + ?2, calls = calls + 1 WHERE day = ?1 AND scope = '*' AND neurons + ?2 <= ?3 RETURNING neurons`)
    .bind(day, neurons, budget)
    .first();
  if (!global) {
    await db.prepare(`UPDATE ai_usage SET calls = calls - 1 WHERE day = ?1 AND scope = ?2`).bind(day, scope).run();
    return { ok: false, reason: 'daily_budget', remaining: await remainingNeurons(db, day, budget) };
  }
  return { ok: true, remaining: Math.max(0, budget - global.neurons) };
}

/** Give back one call counted by reserve() (a call that never reached any model). */
export async function unreserveCall(db, scope, { day = utcDay() } = {}) {
  await db.prepare(`UPDATE ai_usage SET calls = calls - 1 WHERE day = ?1 AND scope = ?2`).bind(day, scope).run();
}

/** Replace a reservation with what the call really cost (or refund it entirely with actual = 0). */
export async function settle(db, reserved, actual, { day = utcDay() } = {}) {
  const delta = actual - reserved;
  if (Math.abs(delta) < 0.01) return;
  await db
    .prepare(`UPDATE ai_usage SET neurons = MAX(0, neurons + ?2) WHERE day = ?1 AND scope = '*'`)
    .bind(day, delta)
    .run();
}

export async function remainingNeurons(db, day = utcDay(), budget = APP_DAILY_NEURONS) {
  const row = await db.prepare(`SELECT neurons FROM ai_usage WHERE day = ?1 AND scope = '*'`).bind(day).first();
  return Math.max(0, budget - (row?.neurons ?? 0));
}

/** Old rows are only useful for a few days of history. */
export async function prune(db, now = new Date()) {
  const cutoff = utcDay(new Date(now.getTime() - 14 * 86400000));
  await db.prepare(`DELETE FROM ai_usage WHERE day < ?1`).bind(cutoff).run();
}
