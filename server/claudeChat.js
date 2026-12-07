/**
 * Claude Haiku as the assistant's backup (Arden's choice, Dec 7 2026: "Llama first, Haiku as
 * backup"). Used only when Workers AI is busy, errors, gives an unusable answer, or the app's free
 * daily Workers AI allowance is used up, and only if ANTHROPIC_API_KEY is set as a Cloudflare
 * secret. Same prompt, same facts, same validation as the Llama path.
 */
import Anthropic from '@anthropic-ai/sdk';
import { CHAT_SCHEMA } from './aiPrompts.js';

export const HAIKU_MODEL = 'claude-haiku-5-5';
export const HAIKU_DAILY_CHATS = 40; // per account per UTC day, counted apart from Llama's

/** Structured outputs need additionalProperties: false on every object. */
export function strictSchema(schema) {
  if (Array.isArray(schema)) return schema.map(strictSchema);
  if (!schema || typeof schema !== 'object') return schema;
  const out = {};
  for (const [k, v] of Object.entries(schema)) out[k] = strictSchema(v);
  if (out.type === 'object') out.additionalProperties = false;
  return out;
}
export const CLAUDE_CHAT_SCHEMA = strictSchema(CHAT_SCHEMA);

/**
 * `messages` is chatMessages() output: one system message, then the turns.
 * Returns the raw JSON text (validated by the caller), or throws.
 */
export async function runHaikuChat(apiKey, messages, { client } = {}) {
  const anthropic = client ?? new Anthropic({ apiKey, maxRetries: 1, timeout: 30_000 });
  const [system, ...turns] = messages;
  const response = await anthropic.messages.create({
    model: HAIKU_MODEL,
    max_tokens: 4000,
    system: system.content,
    messages: turns.map((m) => ({ role: m.role, content: m.content })),
    output_config: { effort: 'low', format: { type: 'json_schema', schema: CLAUDE_CHAT_SCHEMA } },
  });
  if (response.stop_reason === 'refusal') throw new Error('refusal');
  const text = response.content.filter((b) => b.type === 'text').map((b) => b.text).join('');
  if (!text) throw new Error('empty');
  return text;
}
