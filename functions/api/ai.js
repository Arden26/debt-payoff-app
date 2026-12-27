/**
 * POST /api/ai
 * Body: { action: 'coach' | 'categorize' | 'chat', snapshot?, items?, facts?, messages? }
 * (chat messages from the person may carry `images`: [{ type, data (base64) }], at most 3.)
 *
 * Runs one of three fixed AI tasks on Cloudflare Workers AI, inside a hard daily neuron budget
 * (see server/aiBudget.js). Responds 429 with { error: 'daily_budget' | 'session_limit' }
 * once the budget is used up, so the app can say "back tomorrow" instead of failing.
 *
 * With `stream: true` a chat answer comes as lines of JSON: { partial } with the reply so far (''
 * = start over, another model is answering) and last { status, body }, the usual response.
 *
 * With ASSISTANT_PRIMARY = "local" (and the LOCAL_AI_* secrets), every task tries Ollama on Arden's
 * homelab first and falls back to Workers AI if it's offline (or fails closed with LOCAL_AI_FALLBACK
 * = "none"); see server/localAI.js.
 *
 * The assistant (chat) answers with Workers AI: GPT-OSS 120B for text, Llama 4 Scout when a photo
 * is attached. When a model is busy, slow (CHAT_TRY_MS), errors or gives an unusable answer, the
 * next model in MODEL_CHAINS (server/aiBudget.js) tries: Llama 3.3 70B, Llama 4 Scout, then
 * Mistral Small 3.1. Claude Haiku is the last
 * backup when none of them can answer (only with ANTHROPIC_API_KEY set), or answers first if
 * ASSISTANT_PRIMARY = "claude".
 */
import {
  MODELS, modelChain, estimateTokens, neuronsFor, hashScope, reserve, settle, prune, unreserveCall, SESSION_DAILY_CHATS, IMAGE_TOKENS,
} from '../../server/aiBudget.js';
import {
  sanitizeSnapshot, coachMessages, validateCoach, COACH_SCHEMA,
  sanitizeItems, categorizeMessages, validateCategories, CATEGORIZE_SCHEMA,
  sanitizeFacts, sanitizeTurns, turnsHaveImages, chatMessages, validateChat, CHAT_SCHEMA,
  claimsUnmadeChange, withUnchangedNote, splitFacts, recentTurns, BRIEF_CHAT_SCHEMA, compactFacts, partialReply, asksForChange,
} from '../../server/aiPrompts.js';
import { runHaikuChat, HAIKU_MODEL, HAIKU_DAILY_CHATS } from '../../server/claudeChat.js';
import { runLocal, localFirst, localOnly, localMaxFacts, LOCAL_EXTRA_TOKENS } from '../../server/localAI.js';
import { mayUse } from '../../server/access.js';
import { serverOn, serverRoute, serverUp, forgetServerUp, OWN_MAX_TOKENS, warmServer, DAILY_WARMS } from '../../server/aiRoute.js';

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
 * The chat opened, or the numbers changed: Arden's own server reads the summary ahead, so the first
 * answer comes sooner (server/aiRoute.js). The app sends this only for people who turned on "Faster
 * answers". Never a cloud AI, and not counted as a question. When it can't, nothing happens: the first answer just takes the normal time.
 */
async function readAhead(env, account, body) {
  const db = env.USAGE_DB;
  if (!(await mayUse(db, env, account, 'assistant'))) return json({ error: 'not_allowed' }, 403);
  if (!(await serverOn(env, db)) || !(await serverUp(env))) return json({ warm: false });
  try {
    const slot = await reserve(db, await hashScope(`${account.sessionId}:warm`), 0, { perSession: DAILY_WARMS });
    if (!slot.ok) return json({ warm: false });
    // The same system message the question will send, character for character.
    const [system] = chatMessages(compactFacts(sanitizeFacts(splitFacts(body.facts).rest, localMaxFacts(env))), [], {}, { brief: true });
    const { ms } = await warmServer(env, system);
    return json({ warm: true, ms });
  } catch {
    return json({ warm: false });
  }
}

/** Characters of conversation the homelab gets on top of the summary; its models have a small memory. */
const LOCAL_MAX_TALK = 4000;

/** An answer that claimed a change it didn't make, sent with a note saying so when no AI did better. */
async function heldAnswer(chat) {
  if (!chat?.held) return null;
  // Its try was given back when the next model was asked, so count the question here.
  await reserve(chat.db, await hashScope(`${chat.sessionId}:chat`), 0, { perSession: SESSION_DAILY_CHATS }).catch(() => {});
  return json({ chat: withUnchangedNote(chat.held), model: 'held' });
}

/**
 * Ollama on Arden's homelab (server/localAI.js). Counts toward the same per-account daily limits
 * but no Workers AI neurons. Returns a Response with the answer or a limit, or null when the
 * homelab is offline, too slow or gave an unusable answer, so the caller can fall back.
 */
async function tryLocal({ env, db, sessionId, action, chat, model, messages, schema, finish }) {
  const own = chat?.own ?? await serverOn(env, db);
  if (own && !(await serverUp(env))) return null; // off or stuck: don't make the person wait for it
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
    const route = own ? { route: serverRoute(env) } : {};
    const result = await runLocal(env, chat?.localMessages ?? messages, chat?.own ? BRIEF_CHAT_SCHEMA : schema, {
      temperature: action === 'coach' ? 0.4 : action === 'chat' ? 0.2 : 0,
      // Smaller local models write more (Dec 8 test: 1 in 5 answers ran past 600 tokens), so give
      // them room; a cut-off answer still counts as a failure and falls back.
      maxTokens: own ? Math.min(OWN_MAX_TOKENS, model.maxTokens + LOCAL_EXTRA_TOKENS) : model.maxTokens + LOCAL_EXTRA_TOKENS,
      ...route,
      onText: chat?.onText,
    });
    output = finish(result.text);
    used = result.model;
  } catch {
    output = null;
    if (own) forgetServerUp();
  }
  if (!output) {
    // Give the call back, so falling back to Workers AI doesn't count the question twice.
    if (counted) await unreserveCall(db, scope).catch(() => {});
    chat?.onRestart?.();
    return null;
  }
  const name = `local:${used}`;
  if (action === 'chat') return json({ chat: output, model: name });
  return json(action === 'coach'
    ? { coach: output, model: name, remaining: Math.floor(slot.remaining ?? 0) }
    : { categories: output });
}

/** Arden's choice (Dec 7 2026): a free model first. Set ASSISTANT_PRIMARY = "claude" (with a key) to flip it. */
export const claudeFirst = (env) => Boolean(env.ANTHROPIC_API_KEY) && env.ASSISTANT_PRIMARY === 'claude';

/** Workers AI takes photos as image_url parts with a data: URL. */
const workersMessages = (messages) => messages.map((m) => (m.images?.length ? {
  role: m.role,
  content: [
    { type: 'text', text: m.content },
    ...m.images.map((img) => ({ type: 'image_url', image_url: { url: `data:${img.type};base64,${img.data}` } })),
  ],
} : { role: m.role, content: m.content }));

/** Workers AI is out of room for this model right now: retrying the same model won't help. */
const isBusy = (err) => Boolean(err) && /3040|capacity|429|overloaded|too many/i.test(String(err?.message ?? err));

/**
 * Backup models get the answer's shape spelled out too: the first model has JSON mode, the
 * others may only loosely follow a schema, and validate*() takes JSON out of prose or a fence.
 */
export function withJsonReminder(messages, schema) {
  const [system, ...rest] = messages;
  const note = `\n\nAnswer with only one JSON object (no other text) that matches this JSON schema: ${JSON.stringify(schema)}`;
  return [{ ...system, content: `${system.content}${note}` }, ...rest];
}

/** The app waits 150 s for an answer; don't start a second cloud try after this much time. */
export const RETRY_CUTOFF_MS = 95_000;

/**
 * How long one model gets to answer a typed question before the next one is asked. Good answers
 * take 2-9 s; one that takes longer is usually stuck writing and would be unusable anyway.
 */
export const CHAT_TRY_MS = 18_000;

/** `promise`, or an error after `ms` (the call itself can't be cancelled; its answer is ignored). */
function within(promise, ms) {
  if (!ms) return promise;
  let timer;
  promise.catch(() => {});
  return Promise.race([
    promise,
    new Promise((_, reject) => { timer = setTimeout(() => reject(new Error('model_too_slow')), ms); }),
  ]).finally(() => clearTimeout(timer));
}

/** The answer in a Workers AI result: `response` on most models, OpenAI-style `choices` on newer ones. */
const answerOf = (result) => result?.response ?? result?.choices?.[0]?.message?.content ?? result;

const formatFor = (m, schema) => {
  if (m.format === 'guided_json') return { guided_json: schema };
  if (m.format === 'named_schema') return { response_format: { type: 'json_schema', json_schema: { name: 'answer', schema } } };
  return { response_format: { type: 'json_schema', json_schema: schema } };
};

/** The reply so far goes out at most this often. */
const PARTIAL_EVERY_MS = 200;

/** The answer as lines of JSON, so its first words show while the rest is still being written. */
function streamed(context, body) {
  const { readable, writable } = new TransformStream();
  const writer = writable.getWriter();
  const encoder = new TextEncoder();
  // Once the person has gone, writes fail: nothing to do about it.
  const line = (data) => writer.write(encoder.encode(`${JSON.stringify(data)}\n`)).catch(() => {});
  let shown = '';
  let at = 0;
  const onPartial = (partial) => {
    if (partial === shown || (partial && Date.now() - at < PARTIAL_EVERY_MS)) return;
    shown = partial;
    at = Date.now();
    line({ partial });
  };
  const work = (async () => {
    let end;
    try {
      const res = await answer(context, body, onPartial);
      end = { status: res.status, body: await res.json() };
    } catch {
      end = { status: 502, body: { error: 'ai_error' } };
    }
    await line(end);
    await writer.close().catch(() => {});
  })();
  context.waitUntil?.(work);
  return new Response(readable, { headers: { 'Content-Type': 'application/x-ndjson', 'Cache-Control': 'no-store' } });
}

export async function onRequestPost(context) {
  const { request, env } = context;
  if (!env.AI || !env.USAGE_DB) return json({ error: 'not_configured' }, 503);

  const text = await request.text();
  if (text.length > MAX_BODY) return json({ error: 'too_large' }, 413);
  let body;
  try { body = JSON.parse(text); } catch { return json({ error: 'bad_json' }, 400); }

  return body?.action === 'chat' && body.stream === true ? streamed(context, body) : answer(context, body);
}

async function answer({ env, waitUntil, data: ctx }, body, onPartial) {
  const started = Date.now();
  const { action } = body || {};
  const sessionId = ctx.account.sessionId;
  if (typeof sessionId !== 'string' || sessionId.length < 6 || sessionId.length > 128) {
    return json({ error: 'bad_session' }, 400);
  }

  if (action === 'warm') return readAhead(env, ctx.account, body);

  // Cloud AI is only for the owner and whoever they switch on (server/access.js). Everyone else
  // gets the owner's own server, and hears it plainly when that can't answer.
  const cloud = await mayUse(env.USAGE_DB, env, ctx.account, 'cloud');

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
    if (!(await mayUse(env.USAGE_DB, env, ctx.account, 'assistant'))) return json({ error: 'not_allowed' }, 403);
    let turns = sanitizeTurns(body.messages);
    if (!turns.length) return json({ error: 'bad_messages' }, 400);
    if (!cloud) {
      // Only cloud models read photos. Older ones in the chat are left out; a new one is refused.
      if (turnsHaveImages(turns.slice(-1))) return json({ error: 'photos_not_on' }, 403);
      turns = turns.map((t) => (t.images ? { ...t, images: undefined } : t));
    }
    const photos = turnsHaveImages(turns);
    model = photos ? MODELS.vision : MODELS.chat;
    const { rest, now } = splitFacts(body.facts);
    messages = chatMessages(sanitizeFacts(rest), turns, now);
    schema = CHAT_SCHEMA;
    // "Done, I added it" with nothing to tap isn't true: let another model answer, but keep it as
    // a last resort (heldAnswer).
    finish = (raw) => {
      const out = validateChat(raw);
      if (!claimsUnmadeChange(out, turns)) return out;
      chat.held ??= out;
      return null;
    };
    chat = { env, db: env.USAGE_DB, sessionId, messages, finish, photos, triedHaiku: false };
    // The homelab reads a shorter version of the facts: prompt length is most of its wait.
    if (localFirst(env) && !photos) {
      chat.own = await serverOn(env, env.USAGE_DB);
      const facts = sanitizeFacts(rest, localMaxFacts(env));
      chat.localMessages = chatMessages(chat.own ? compactFacts(facts) : facts, recentTurns(turns, LOCAL_MAX_TALK), now, { brief: chat.own });
      // "I added it" is checked before it's shown, so a request for a change waits for the whole answer.
      if (onPartial && !asksForChange(turns)) {
        chat.onText = (text) => onPartial(partialReply(text));
        chat.onRestart = () => onPartial('');
      }
    }
  } else {
    return json({ error: 'bad_action' }, 400);
  }

  // Arden's homelab first when it's set up (ASSISTANT_PRIMARY = "local"); photos stay on the cloud models.
  if (localFirst(env) && !chat?.photos) {
    const local = await tryLocal({ env, db: env.USAGE_DB, sessionId, action, chat, model, messages, schema, finish });
    if (local) return local;
    if (localOnly(env)) return (await heldAnswer(chat)) ?? json({ error: 'homelab_offline' }, 503);
    if (!cloud) return (await heldAnswer(chat)) ?? json({ error: 'server_offline' }, 503);
  } else if (!cloud) {
    return json({ error: 'cloud_not_allowed' }, 403); // no own server set up: nothing free to ask
  } else if (chat?.photos && localOnly(env)) {
    return json({ error: 'photos_need_cloud' }, 422);
  }

  // Claude first when it's set up: better reasoning on your numbers, and it reads photos well.
  if (chat && claudeFirst(env)) {
    const first = await tryHaiku(chat);
    if (first && first.status !== 429) return first; // over Claude's daily count: Workers AI still answers
  }

  const db = env.USAGE_DB;
  // The assistant has its own daily count, so chatting doesn't use up the coach's.
  const scope = await hashScope(chat ? `${sessionId}:chat` : sessionId);
  const task = chat ? (chat.photos ? 'vision' : 'chat') : action;
  const chain = modelChain(task);

  // Workers AI, one model after another (server/aiBudget.js MODEL_CHAINS): when the first is busy,
  // errors or gives an unusable answer, a different model usually isn't busy. Each try reserves
  // its own worst case and settles to what it really cost; only the try that answers counts as
  // one of the person's daily questions.
  let lastError = null;
  let lastLimit = null;
  let answered = null;
  for (let i = 0; i < chain.length && !answered; i++) {
    if (i > 0 && Date.now() - started > RETRY_CUTOFF_MS) break;
    const m = chain[i];
    const msgs = i === 0 ? messages : withJsonReminder(messages, schema);
    const promptText = msgs.map((x) => x.content).join('\n') + JSON.stringify(schema);
    const photoCount = msgs.reduce((n, x) => n + (x.images?.length || 0), 0);
    const reserved = neuronsFor(m, estimateTokens(promptText) + photoCount * IMAGE_TOKENS, m.maxTokens);

    let slot;
    try {
      slot = await reserve(db, scope, reserved, chat ? { perSession: SESSION_DAILY_CHATS } : undefined);
    } catch {
      return json({ error: 'budget_unavailable' }, 503); // fail closed: no counter, no AI
    }
    if (!slot.ok) {
      if (slot.reason === 'session_limit') return json({ error: 'session_limit' }, 429);
      lastLimit = slot.reason; // the app's daily allowance: a cheaper model may still fit
      continue;
    }

    const call = () => env.AI.run(m.id, {
      messages: chat ? workersMessages(msgs) : msgs,
      max_tokens: m.maxTokens,
      temperature: action === 'coach' ? 0.4 : action === 'chat' ? 0.2 : 0,
      ...formatFor(m, schema),
      ...m.extra,
    });
    const cost = (result) => (result?.usage?.prompt_tokens != null
      ? neuronsFor(m, result.usage.prompt_tokens, result.usage.completion_tokens ?? m.maxTokens)
      : reserved);
    let actual = 0;
    let output = null;
    // The first model gets a second try after an error or a bad answer; when it's busy a retry
    // won't help, so the next model goes straight away. A typed question never waits for a second
    // try: a different model is quicker and less likely to trip over the same thing.
    const typed = chat && !chat.photos;
    const tries = i === 0 && !typed ? 2 : 1;
    for (let attempt = 0; attempt < tries && !output && (attempt === 0 || Date.now() - started < RETRY_CUTOFF_MS); attempt++) {
      try {
        const result = await within(call(), typed ? CHAT_TRY_MS : 0);
        actual += cost(result);
        output = finish(answerOf(result));
      } catch (err) {
        lastError = err;
        if (err?.message === 'model_too_slow') actual += reserved; // it's still running, so count it
        if (isBusy(err)) break;
      }
    }
    const settling = settle(db, reserved, actual).catch(() => {});
    waitUntil?.(settling);
    if (output) {
      answered = { output, model: m, slot, reserved, actual };
    } else {
      // Give the question back, so trying the next model doesn't count it twice.
      await unreserveCall(db, scope).catch(() => {});
    }
  }
  if (Math.random() < 0.05) waitUntil?.(prune(db).catch(() => {}));

  if (!answered) {
    if (chat) {
      const backup = await tryHaiku(chat);
      if (backup?.ok) return backup;
      const held = await heldAnswer(chat);
      if (held || backup) return held ?? backup;
    }
    if (lastLimit && !lastError) return json({ error: lastLimit }, 429);
    const busy = isBusy(lastError);
    return json({ error: busy ? 'busy' : 'ai_error' }, busy ? 503 : 502);
  }

  const { output, model: used, slot, reserved, actual } = answered;
  if (action === 'chat') return json({ chat: output, model: used.id });
  return json(action === 'coach'
    ? { coach: output, model: used.id, remaining: Math.max(0, Math.floor(slot.remaining - (actual - reserved))) }
    : { categories: output });
}

export function onRequestGet() {
  return json({ error: 'method_not_allowed' }, 405);
}
