/**
 * POST /api/ai
 * Body: { sessionId, action: 'coach' | 'categorize', snapshot? , items? }
 *
 * Runs one of two fixed AI tasks on Cloudflare Workers AI, inside a hard daily neuron budget
 * (see server/aiBudget.js). Responds 429 with { error: 'daily_budget' | 'session_limit' }
 * once the budget is used up, so the app can say "back tomorrow" instead of failing.
 */
import {
  MODELS, estimateTokens, neuronsFor, hashScope, reserve, settle, prune,
} from '../../server/aiBudget.js';
import {
  sanitizeSnapshot, coachMessages, validateCoach, COACH_SCHEMA,
  sanitizeItems, categorizeMessages, validateCategories, CATEGORIZE_SCHEMA,
} from '../../server/aiPrompts.js';

const MAX_BODY = 64 * 1024;
const json = (body, status = 200) => new Response(JSON.stringify(body), {
  status,
  headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
});

export async function onRequestPost({ request, env, waitUntil, data: ctx }) {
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

  let model, messages, schema, finish;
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
  } else {
    return json({ error: 'bad_action' }, 400);
  }

  // Reserve the worst case: estimated prompt plus the full output allowance.
  const promptText = messages.map((m) => m.content).join('\n') + JSON.stringify(schema);
  const reserved = neuronsFor(model, estimateTokens(promptText), model.maxTokens);
  const db = env.USAGE_DB;
  const scope = await hashScope(sessionId);

  let slot;
  try {
    slot = await reserve(db, scope, reserved);
  } catch {
    return json({ error: 'budget_unavailable' }, 503); // fail closed: no counter, no AI
  }
  if (!slot.ok) return json({ error: slot.reason }, 429);

  let result;
  try {
    result = await env.AI.run(model.id, {
      messages,
      max_tokens: model.maxTokens,
      temperature: action === 'coach' ? 0.4 : 0,
      response_format: { type: 'json_schema', json_schema: schema },
    });
  } catch (err) {
    await settle(db, reserved, 0).catch(() => {});
    const capacity = /3040|capacity|429/i.test(String(err?.message));
    return json({ error: capacity ? 'busy' : 'ai_error' }, capacity ? 503 : 502);
  }

  const usage = result?.usage;
  const actual = usage?.prompt_tokens != null
    ? neuronsFor(model, usage.prompt_tokens, usage.completion_tokens ?? model.maxTokens)
    : reserved;
  const settling = settle(db, reserved, actual).catch(() => {});
  if (Math.random() < 0.05) waitUntil?.(prune(db).catch(() => {}));
  waitUntil?.(settling);

  const output = finish(result?.response ?? result);
  if (!output) return json({ error: 'ai_error' }, 502);

  return json(action === 'coach'
    ? { coach: output, model: model.id, remaining: Math.max(0, Math.floor(slot.remaining - (actual - reserved))) }
    : { categories: output });
}

export function onRequestGet() {
  return json({ error: 'method_not_allowed' }, 405);
}
