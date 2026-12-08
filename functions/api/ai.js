/**
 * POST /api/ai
 * Body: { action: 'coach' | 'categorize' | 'chat', snapshot?, items?, facts?, messages? }
 * (chat messages from the person may carry `images`: [{ type, data (base64) }], at most 3.)
 *
 * Runs one of three fixed AI tasks on Cloudflare Workers AI, inside a hard daily neuron budget
 * (see server/aiBudget.js). Responds 429 with { error: 'daily_budget' | 'session_limit' }
 * once the budget is used up, so the app can say "back tomorrow" instead of failing.
 *
 * With ASSISTANT_PRIMARY = "local" (and the LOCAL_AI_* secrets), every task tries Ollama on Arden's
 * homelab first and falls back to Workers AI if it's offline (or fails closed with LOCAL_AI_FALLBACK
 * = "none"); see server/localAI.js.
 *
 * The assistant (chat) answers with Workers AI: Llama 3.3 70B for text, Llama 4 Scout when a photo
 * is attached. Claude Haiku is the backup when Workers AI can't answer (only with
 * ANTHROPIC_API_KEY set), or answers first if ASSISTANT_PRIMARY = "claude".
 */
import {
  MODELS, estimateTokens, neuronsFor, hashScope, reserve, settle, prune, unreserveCall, SESSION_DAILY_CHATS, IMAGE_TOKENS,
} from '../../server/aiBudget.js';
import {
  sanitizeSnapshot, coachMessages, validateCoach, COACH_SCHEMA,
  sanitizeItems, categorizeMessages, validateCategories, CATEGORIZE_SCHEMA,
  sanitizeFacts, sanitizeTurns, turnsHaveImages, chatMessages, validateChat, CHAT_SCHEMA,
} from '../../server/aiPrompts.js';
import { runHaikuChat, HAIKU_MODEL, HAIKU_DAILY_CHATS } from '../../server/claudeChat.js';
import { runLocal, localFirst, localOnly, localMaxFacts, LOCAL_EXTRA_TOKENS } from '../../server/localAI.js';
import { aiAllowed } from '../../server/usage.js';

const MAX_BODY = 6 * 1024 * 1024; // photos; every field is cut down to size again below
const json = (body, status = 200) => new Response(JSON.stringify(body), {
  status,
  headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
});

/**
 * Claude Haiku for the assistant: first choice when it's set up, and the backup when Workers AI
 * can't answer. Only with ANTHROPIC_API_KEY set; it has its own per-account daily count and is
 * tried at most once per question. Returns a Response (an answer, or the daily limit), or null
 * when there's nothing to try or it failed, so the caller carries on with Workers AI.
 */
async function tryHaiku(chat) {
  const { env, db, sessionId, messages, finish } = chat;
  if (!env.ANTHROPIC_API_KEY || chat.triedHaiku) return null;
  chat.triedHaiku = true;
  let slot;
  try {
    slot = await reserve(db, await hashScope(`${sessionId}:haiku`), 0, { perSession: HAIKU_DAILY_CHATS });
  } catch {
    return null;
  }
  if (!slot.ok) return slot.reason === 'session_limit' ? json({ error: 'session_limit' }, 429) : null;
  try {
    const output = finish(await runHaikuChat(env.ANTHROPIC_API_KEY, messages));
    return output ? json({ chat: output, model: HAIKU_MODEL }) : null;
  } catch {
    return null;
  }
}

/**
 * Ollama on Arden's homelab (server/localAI.js). Counts toward the same per-account daily limits
 * but no Workers AI neurons. Returns a Response with the answer or a limit, or null when the
 * homelab is offline, too slow or gave an unusable answer, so the caller can fall back.
 */
async function tryLocal({ env, db, sessionId, action, chat, model, messages, schema, finish }) {
  const scope = await hashScope(chat ? `${sessionId}:chat` : sessionId);
  let slot;
  try {
    slot = await reserve(db, scope, 0, chat ? { perSession: SESSION_DAILY_CHATS } : undefined);
  } catch {
    return json({ error: 'budget_unavailable' }, 503);
  }
  if (!slot.ok && slot.reason === 'session_limit') return json({ error: 'session_limit' }, 429);
  const counted = slot.ok;
  let output = null;
  let used = null;
  try {
    const result = await runLocal(env, chat?.localMessages ?? messages, schema, {
      temperature: action === 'coach' ? 0.4 : action === 'chat' ? 0.2 : 0,
      // Smaller local models write more (Dec 8 test: 1 in 5 answers ran past 600 tokens), so give
      // them room; a cut-off answer still counts as a failure and falls back.
      maxTokens: model.maxTokens + LOCAL_EXTRA_TOKENS,
    });
    output = finish(result.text);
    used = result.model;
  } catch {
    output = null;
  }
  if (!output) {
    // Give the call back, so falling back to Workers AI doesn't count the question twice.
    if (counted) await unreserveCall(db, scope).catch(() => {});
    return null;
  }
  const name = `local:${used}`;
  if (action === 'chat') return json({ chat: output, model: name });
  return json(action === 'coach'
    ? { coach: output, model: name, remaining: Math.floor(slot.remaining ?? 0) }
    : { categories: output });
}

/** Arden's choice (Dec 7 2026): free Llama first. Set ASSISTANT_PRIMARY = "claude" (with a key) to flip it. */
export const claudeFirst = (env) => Boolean(env.ANTHROPIC_API_KEY) && env.ASSISTANT_PRIMARY === 'claude';

/** Workers AI takes photos as image_url parts with a data: URL. */
const workersMessages = (messages) => messages.map((m) => (m.images?.length ? {
  role: m.role,
  content: [
    { type: 'text', text: m.content },
    ...m.images.map((img) => ({ type: 'image_url', image_url: { url: `data:${img.type};base64,${img.data}` } })),
  ],
} : { role: m.role, content: m.content }));

/** The app waits 150 s for an answer; don't start a second cloud try after this much time. */
export const RETRY_CUTOFF_MS = 95_000;

export async function onRequestPost({ request, env, waitUntil, data: ctx }) {
  const started = Date.now();
  if (!env.AI || !env.USAGE_DB) return json({ error: 'not_configured' }, 503);

  const text = await request.text();
  if (text.length > MAX_BODY) return json({ error: 'too_large' }, 413);
  let body;
  try { body = JSON.parse(text); } catch { return json({ error: 'bad_json' }, 400); }

  const { action } = body || {};
  const sessionId = ctx.account.sessionId;
  if (typeof sessionId !== 'string' || sessionId.length < 6 || sessionId.length > 128) {
    return json({ error: 'bad_session' }, 400);
  }

  let model, messages, schema, finish, chat = null;
  if (action === 'coach') {
    const snap = sanitizeSnapshot(body.snapshot);
    if (!snap.income && !Object.keys(snap.needs).length && !Object.keys(snap.wants).length && !snap.debts.length) {
      return json({ error: 'not_enough_data' }, 422);
    }
    model = MODELS.coach;
    messages = coachMessages(snap);
    schema = COACH_SCHEMA;
    finish = (raw) => validateCoach(raw, snap);
  } else if (action === 'categorize') {
    const items = sanitizeItems(body.items);
    if (!items.length) return json({ categories: {} });
    model = MODELS.categorize;
    messages = categorizeMessages(items);
    schema = CATEGORIZE_SCHEMA;
    finish = (raw) => validateCategories(raw, items);
  } else if (action === 'chat') {
    // The assistant is the owner's, plus emails the owner adds in the admin panel.
    if (!(await aiAllowed(env.USAGE_DB, env, ctx.account))) return json({ error: 'not_allowed' }, 403);
    const turns = sanitizeTurns(body.messages);
    if (!turns.length) return json({ error: 'bad_messages' }, 400);
    const photos = turnsHaveImages(turns);
    model = photos ? MODELS.vision : MODELS.chat;
    messages = chatMessages(sanitizeFacts(body.facts), turns);
    schema = CHAT_SCHEMA;
    finish = (raw) => validateChat(raw);
    chat = { env, db: env.USAGE_DB, sessionId, messages, finish, photos, triedHaiku: false };
    // The homelab reads a shorter version of the facts: prompt length is most of its wait.
    if (localFirst(env) && !photos) chat.localMessages = chatMessages(sanitizeFacts(body.facts, localMaxFacts(env)), turns);
  } else {
    return json({ error: 'bad_action' }, 400);
  }

  // Arden's homelab first when it's set up (ASSISTANT_PRIMARY = "local"); photos stay on the cloud models.
  if (localFirst(env) && !chat?.photos) {
    const local = await tryLocal({ env, db: env.USAGE_DB, sessionId, action, chat, model, messages, schema, finish });
    if (local) return local;
    if (localOnly(env)) return json({ error: 'homelab_offline' }, 503);
  } else if (chat?.photos && localOnly(env)) {
    return json({ error: 'photos_need_cloud' }, 422);
  }

  // Claude first when it's set up: better reasoning on your numbers, and it reads photos well.
  if (chat && claudeFirst(env)) {
    const first = await tryHaiku(chat);
    if (first && first.status !== 429) return first; // over Claude's daily count: Workers AI still answers
  }

  // Reserve the worst case: estimated prompt plus the full output allowance.
  const promptText = messages.map((m) => m.content).join('\n') + JSON.stringify(schema);
  const photoCount = messages.reduce((n, m) => n + (m.images?.length || 0), 0);
  const reserved = neuronsFor(model, estimateTokens(promptText) + photoCount * IMAGE_TOKENS, model.maxTokens);
  const db = env.USAGE_DB;
  // The assistant has its own daily count, so chatting doesn't use up the coach's.
  const scope = await hashScope(chat ? `${sessionId}:chat` : sessionId);

  let slot;
  try {
    slot = await reserve(db, scope, reserved, chat ? { perSession: SESSION_DAILY_CHATS } : undefined);
  } catch {
    return json({ error: 'budget_unavailable' }, 503); // fail closed: no counter, no AI
  }
  if (!slot.ok) {
    if (chat && slot.reason === 'daily_budget') {
      const backup = await tryHaiku(chat);
      if (backup) return backup;
    }
    return json({ error: slot.reason }, 429);
  }

  // Workers AI now and then errors or returns something that isn't the JSON we asked for (more
  // likely deep into a conversation). Try once more before giving up, then the Haiku backup.
  const call = () => env.AI.run(model.id, {
    messages: chat ? workersMessages(messages) : messages,
    max_tokens: model.maxTokens,
    temperature: action === 'coach' ? 0.4 : action === 'chat' ? 0.2 : 0,
    response_format: { type: 'json_schema', json_schema: schema },
  });
  const cost = (result) => (result?.usage?.prompt_tokens != null
    ? neuronsFor(model, result.usage.prompt_tokens, result.usage.completion_tokens ?? model.maxTokens)
    : reserved);
  let actual = 0;
  let output = null;
  let lastError = null;
  for (let attempt = 0; attempt < 2 && !output && (attempt === 0 || Date.now() - started < RETRY_CUTOFF_MS); attempt++) {
    try {
      const result = await call();
      actual += cost(result);
      output = finish(result?.response ?? result);
    } catch (err) {
      lastError = err;
      if (/3040|capacity|429/i.test(String(err?.message))) break; // busy: a retry won't help
    }
  }
  const settling = settle(db, reserved, actual).catch(() => {});
  if (Math.random() < 0.05) waitUntil?.(prune(db).catch(() => {}));
  waitUntil?.(settling);

  if (!output) {
    if (chat) {
      const backup = await tryHaiku(chat);
      if (backup) return backup;
    }
    const capacity = lastError && /3040|capacity|429/i.test(String(lastError?.message));
    return json({ error: capacity ? 'busy' : 'ai_error' }, capacity ? 503 : 502);
  }

  if (action === 'chat') return json({ chat: output, model: model.id });
  return json(action === 'coach'
    ? { coach: output, model: model.id, remaining: Math.max(0, Math.floor(slot.remaining - (actual - reserved))) }
    : { categories: output });
}

export function onRequestGet() {
  return json({ error: 'method_not_allowed' }, 405);
}
