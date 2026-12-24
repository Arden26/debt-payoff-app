/**
 * A tiny home-made model that learns your categories from your own choices, on the phone.
 * No download, server or stored weights: it is rebuilt from your transactions when needed.
 *
 * The category history already knows a merchant you've filed before. This one covers a merchant
 * you haven't: if you put "Paws Vet" and "City Vet Clinic" in Personal, "Lakeside Vet" goes there.
 * It learns which words go with which category, counting each merchant once so a daily coffee
 * can't drown everything else out.
 */

// Words that say how you paid, not what for.
const NOISE = new Set(['the', 'and', 'for', 'inc', 'llc', 'ltd', 'corp', 'com', 'www', 'sq', 'tst', 'pos', 'ach',
  'debit', 'credit', 'card', 'purchase', 'payment', 'online', 'transfer', 'checkcard', 'visa', 'mastercard',
  'paypal', 'venmo', 'zelle', 'cash', 'app', 'web', 'store', 'shop', 'no', 'co', 'of', 'to', 'at', 'my', 'new']);

/** The words that carry meaning, shortened so "veterinary" and "veterinarian" match. */
export function wordsOf(plain) {
  const out = new Set();
  for (const w of String(plain || '').split(' ')) {
    if (w.length < 3 || /\d/.test(w) || NOISE.has(w)) continue;
    out.add(w.length > 6 ? w.slice(0, 6) : w);
  }
  return out;
}

/** `examples`: { type, key (merchant), text (plain words), category }. */
export function trainCategoryModel(examples) {
  // `${type}:${word}` → category → merchants
  const words = new Map();
  for (const e of examples || []) {
    for (const w of wordsOf(e.text)) {
      const k = `${e.type}:${w}`;
      if (!words.has(k)) words.set(k, new Map());
      const cats = words.get(k);
      if (!cats.has(e.category)) cats.set(e.category, new Set());
      cats.get(e.category).add(e.key);
    }
  }
  return words;
}

/** A word must point to one category at least this often to count. */
const PURITY = 0.75;

/**
 * What your own words say about a merchant: { category, support, word } or null.
 * `support` is how many of your other merchants back it. The merchant `key` itself is left out.
 */
export function predictCategory(model, { type, key, text }) {
  if (!model?.size) return null;
  const scores = new Map();
  for (const w of wordsOf(text)) {
    const cats = model.get(`${type}:${w}`);
    if (!cats) continue;
    const counts = [...cats].map(([category, keys]) => [category, keys.size - (keys.has(key) ? 1 : 0)]);
    const total = counts.reduce((s, [, n]) => s + n, 0);
    for (const [category, n] of counts) {
      if (!n || n / total < PURITY) continue;
      const s = scores.get(category) || { category, score: 0, support: 0, word: '' };
      s.score += (n / total) * Math.min(n, 3);
      if (n > s.support) Object.assign(s, { support: n, word: w });
      scores.set(category, s);
    }
  }
  const [best, next] = [...scores.values()].sort((a, b) => b.score - a.score);
  // Two categories with similar evidence: better to say nothing.
  if (!best || (next && next.score > best.score * 0.6)) return null;
  return { category: best.category, support: best.support, word: best.word };
}
