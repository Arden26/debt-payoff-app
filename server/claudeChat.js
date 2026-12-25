/**
 * Claude Haiku for the assistant, only if ANTHROPIC_API_KEY is set as a Cloudflare secret.
 * It's the backup (Arden's choice, Dec 7 2026: free Llama first) when Workers AI is busy, errors,
 * gives an unusable answer, or is out of its free daily allowance; ASSISTANT_PRIMARY = "claude"
 * makes it answer first (functions/api/ai.js). It reads photos too. Same prompt, same facts, same validation as the Llama path.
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
  // Claude's structured outputs refuse length limits.
  for (const [k, v] of Object.entries(schema)) if (k !== 'maxLength') out[k] = strictSchema(v);
  if (out.type === 'object') out.additionalProperties = false;
  return out;
}
export const CLAUDE_CHAT_SCHEMA = strictSchema(CHAT_SCHEMA);

/** One turn in the Messages API shape: photos first, then the text. */
export function claudeTurn(m) {
  if (!m.images?.length) return { role: m.role, content: m.content };
  return {
    role: m.role,
    content: [
      ...m.images.map((img) => ({ type: 'image', source: { type: 'base64', media_type: img.type, data: img.data } })),
      { type: 'text', text: m.content },
    ],
  };
}

/**
 * `messages` is chatMessages() output: one system message, then the turns (user turns may carry
 * `images`). Returns the raw JSON text (validated by the caller), or throws.
 */
export async function runHaikuChat(apiKey, messages, { client } = {}) {
  const anthropic = client ?? new Anthropic({ apiKey, maxRetries: 1, timeout: 40_000 });
  const [system, ...turns] = messages;
  const response = await anthropic.messages.create({
    model: HAIKU_MODEL,
    max_tokens: 8000,
    system: system.content,
    messages: turns.map(claudeTurn),
    output_config: { effort: 'medium', format: { type: 'json_schema', schema: CLAUDE_CHAT_SCHEMA } },
  });
  if (response.stop_reason === 'refusal') throw new Error('refusal');
  const text = response.content.filter((b) => b.type === 'text').map((b) => b.text).join('');
  if (!text) throw new Error('empty');
  return text;
}
