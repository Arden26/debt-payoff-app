import { appPlugin, inApp } from './iosApp.js';

/**
 * Apple's on-device model, through the iPhone app (ios/App/App/AppleAIPlugin.swift). Nothing here
 * touches the network. When it can't answer it says why; it never hands the question to another AI.
 */

const LS_STATUS = 'financeos_apple_ai'; // last known, so nothing jumps while the phone is asked again
const ANSWER_WITHIN_MS = 60_000;

/** Why it can't be used here, by status. */
export const APPLE_WHY = {
  web: 'Only in the FinanceOS iPhone app.',
  update: 'Needs a newer build of the FinanceOS iPhone app.',
  os: 'Needs iOS 26 or later.',
  deviceNotEligible: 'This iPhone can’t run Apple Intelligence. It needs an iPhone 15 Pro or newer.',
  notEnabled: 'Turn on Apple Intelligence first: iPhone Settings → Apple Intelligence & Siri.',
  notReady: 'Your iPhone is still downloading Apple Intelligence. Leave it on Wi-Fi and charging for a while.',
  languageUnsupported: 'Apple Intelligence doesn’t support this iPhone’s language yet.',
  checking: 'Checking this iPhone…',
  unknown: 'Apple Intelligence isn’t available on this iPhone right now.',
};

const plugin = () => appPlugin('AppleAI');
const listeners = new Set();
let status = null;

function first() {
  if (!inApp()) return 'web';
  if (!plugin()) return 'update';
  try { return localStorage.getItem(LS_STATUS) || 'checking'; } catch { return 'checking'; }
}

export async function checkApple() {
  const p = plugin();
  if (!p) return;
  let next = 'unknown';
  try { next = (await p.availability()).status || 'unknown'; } catch { /* unknown */ }
  try { localStorage.setItem(LS_STATUS, next); } catch { /* fine */ }
  if (next !== status) { status = next; listeners.forEach((l) => l()); }
}

/** 'ready', or a key of APPLE_WHY. */
export function appleStatus() {
  if (status === null) {
    status = first();
    if (plugin()) {
      checkApple();
      // Apple Intelligence can be switched on in iPhone Settings and finish downloading meanwhile.
      document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') checkApple(); });
    }
  }
  return status;
}
export const onAppleStatus = (listener) => { listeners.add(listener); return () => listeners.delete(listener); };

async function ask({ instructions, prompt, schema, maxTokens }) {
  let timer;
  const late = new Promise((resolve) => { timer = setTimeout(() => resolve({ error: 'failed' }), ANSWER_WITHIN_MS); });
  try {
    return await Promise.race([plugin().respond({ instructions, prompt, schema, maxTokens }), late]);
  } catch {
    return { error: 'failed' };
  } finally {
    clearTimeout(timer);
  }
}

const failed = (error) => ({ error: `apple_${['refused', 'busy'].includes(error) ? error : 'failed'}` });

async function photoWords(messages) {
  const images = messages.at(-1)?.images ?? [];
  const texts = [];
  for (const { data } of images) {
    const { text = '' } = await plugin().readText({ data }).catch(() => ({}));
    if (text.trim()) texts.push(text.trim());
  }
  return { asked: images.length > 0, text: texts.join('\n---\n') };
}

/**
 * The same tasks and answers as POST /api/ai: { body } or { error }. `works(proposal)` says whether
 * the app can make a suggested change to their data.
 */
export async function askApple(action, payload, { works } = {}) {
  await checkApple();
  if (status !== 'ready') return { error: `apple_${status ?? 'unknown'}` };
  const kit = await import('../utils/appleAi.js');

  if (action === 'chat') {
    const photo = await photoWords(payload.messages);
    if (photo.asked && !photo.text) return { error: 'apple_no_text' };
    const out = await kit.answerChat(ask, payload, { photoText: photo.text, works });
    return out.chat ? { body: { chat: out.chat, model: 'apple' } } : failed(out.error);
  }

  const categories = kit.knownCategories(payload.items);
  for (const req of kit.categoryRequests(payload.items)) {
    const res = await ask(req);
    if (res.error === 'refused') continue; // that one stays as it was
    if (res.error && !Object.keys(categories).length) return failed(res.error);
    if (res.error) break;
    Object.assign(categories, kit.checkCategories(res.json, req));
  }
  return { body: { categories } };
}
