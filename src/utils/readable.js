/**
 * Makes an answer easy to take in at a glance, whoever wrote it. Small AI models ignore layout
 * rules and paste in advice nobody asked for, so the app sees to it:
 *  - tidyAnswer: takes out what the last answer already said and advice that has nothing to do
 *    with the question.
 *  - layOut: the answer first, then one short line per fact. The chat shows amounts in bold.
 */
const words = (s) => String(s || '').toLowerCase().replace(/['’]/g, '').match(/[a-z0-9.]*[a-z0-9]/g) || [];
/** Sentences; "$8.61" and "Dec. 5" aren't ends. */
const sentences = (line) => line.split(/(?<=[.!?][”"')]?)(?<!\b(?:Jan|Feb|Mar|Apr|Jun|Jul|Aug|Sept?|Oct|Nov|Dec|vs|St|Mr|Ms|Dr)\.)\s+(?=[A-Z“"$(\d])/).filter((s) => s.trim());

/** One says what the other says: most of the shorter one's words are in the longer. */
function same(a, b) {
  const [x, y] = [new Set(words(a)), new Set(words(b))].sort((p, q) => p.size - q.size);
  if (x.size < 4) return x.size > 0 && x.size === y.size && [...x].every((w) => y.has(w));
  return [...x].filter((w) => y.has(w)).length / x.size >= 0.8 && x.size / y.size >= 0.4;
}

/** Every sentence of `text` was already in `previous`. */
export const onlyRepeats = (text, previous) => {
  const before = String(previous || '').split('\n').flatMap(sentences);
  return before.length > 0 && String(text).split('\n').flatMap(sentences).every((s) => before.some((b) => same(s, b)));
};
/** Their own question said back to them. */
export const isEcho = (s, question) => { const w = words(s); return w.length > 2 && w.join(' ') === words(question).join(' '); };

const ASKS_ADVICE = /\b(should|focus|next|first|advice|tips?|help|priorit\w*|worr\w*|short|better|faster|improve|suggest\w*|recommend\w*|how am i|doing|plan|what now|why)\b/i;
const SAME_AGAIN = /^\W*(?:again|repeat|what|huh|sorry|explain|say that)\b|^\W*$/i;
const COMMON = new Set(['your', 'youll', 'with', 'about', 'around', 'short', 'extra', 'more', 'page', 'fund', 'plan', 'this', 'that', 'from', 'used', 'using']);

/** Bullets run together on one line ("…left. - You owe…") each get their own. */
const ownLines = (text) => String(text || '').replace(/([.!?:]) [-•] (?=[A-Z“"$\d])/g, '$1\n- ');

/** `previous`: the last answer. `moves`: the app's own advice ("title: detail"), which the AI was given. */
export function tidyAnswer(text, { previous = '', moves = [], question = '' } = {}) {
  const before = previous && !SAME_AGAIN.test(question) ? previous.split('\n').flatMap(sentences) : [];
  const asked = new Set(words(question));
  const advice = ASKS_ADVICE.test(question) ? [] : moves
    .filter((m) => !words(m.split(':')[0]).some((w) => w.length > 3 && !COMMON.has(w) && asked.has(w)))
    .flatMap((m) => { const at = m.indexOf(': '); return [m, ...(at < 0 ? [] : [m.slice(0, at), ...sentences(m.slice(at + 2))])]; });
  const drop = (s) => isEcho(s, question) || before.some((b) => same(s, b)) || advice.some((a) => same(s, a));
  const seen = [];
  const lines = ownLines(text).split('\n').map((line) => {
    const bullet = /^\s*(?:[-•*]|\d+[.)])\s+/.exec(line)?.[0] ?? '';
    const kept = sentences(line.slice(bullet.length)).filter((s) => {
      if (drop(s) || seen.some((x) => words(x).length >= 4 && words(x).join(' ') === words(s).join(' '))) return false;
      seen.push(s);
      return true;
    }).join(' ');
    return kept || !line.trim() ? `${kept ? bullet : ''}${kept}` : null;
  }).filter((l) => l != null).join('\n').replace(/\n{3,}/g, '\n\n').trim();
  return lines || String(text || '').trim(); // all of it a repeat: they may have asked the same again
}

/** [{ type: 'p', text } | { type: 'list', items }]: the answer first, one line per fact after it. */
export function layOut(text) {
  const plain = ownLines(text).replace(/\*\*|__|^#+\s+/gm, '');
  const out = [];
  const list = (item) => { if (out.at(-1)?.type === 'list') out.at(-1).items.push(item); else out.push({ type: 'list', items: [item] }); };
  for (const line of plain.split('\n')) {
    if (!line.trim()) continue;
    const bullet = /^\s*(?:[-•*]|\d+[.)])\s+(.*)$/.exec(line);
    if (bullet) { if (bullet[1].trim()) list(bullet[1].trim()); continue; }
    const [first, ...rest] = sentences(line.trim());
    out.push({ type: 'p', text: first });
    if (rest.length === 1) out.push({ type: 'p', text: rest[0] });
    else rest.forEach(list);
  }
  return out;
}

/** Splits a line at its amounts, so they can be shown in bold: [{ text, strong }]. */
export const amountsIn = (text) => text.split(/([-−+]?\$\s?\d[\d,]*(?:\.\d+)?)/).filter(Boolean).map((t) => ({ text: t, strong: /^[-−+]?\$/.test(t) }));
