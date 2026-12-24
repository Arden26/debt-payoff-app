/**
 * Category suggestions: works out which category a transaction most likely belongs in, from
 * its name, description and any extra details the bank sent, and finds transactions that look
 * like they're in the wrong category. Offline and deterministic: no AI, nothing leaves the device.
 *
 * Signals, strongest first:
 *   history   the categories you gave the same merchant before (your own choices count most)
 *   learned   for a merchant that's new to you: words from the ones you've filed (learnedCategory.js)
 *   debts     the name matches one of your debts → Debt Payment
 *   bank      the bank's own category (Plaid personal_finance_category), weighted by its confidence
 *   keywords  well-known merchants and words in the name / description ("payroll", "netflix")
 *   channel   small hints from how it was paid (a payment app, a financial institution)
 *
 * Bank details live on `t.bank` (see the bank import): merchant, description, bankCategory,
 * bankDetailed, bankConfidence, paymentChannel, counterpartyType, website, extra. The same keys
 * at the top level are read too. All of them are optional.
 */
import { normalizeMerchant } from './insights.js';
import { EXPENSE_CATEGORIES, INCOME_CATEGORIES } from './categoryConfig.js';
import { EXPENSE_MAP, DETAILED_MAP } from './bankSync.js';
import { DEBT_CATEGORY, matchDebt } from './debtLink.js';
import { trainCategoryModel, predictCategory } from './learnedCategory.js';

const EXPENSE_NAMES = new Set(EXPENSE_CATEGORIES.map((c) => c.name));
const INCOME_NAMES = new Set(INCOME_CATEGORIES.map((c) => c.name));
const validFor = (type, cat) => (type === 'income' ? INCOME_NAMES : EXPENSE_NAMES).has(cat) && cat !== 'Other';

// ── Keyword rules ───────────────────────────────────────────────────────────────
// Each rule: words or phrases (matched as whole words in the lower-cased text) → category.
// More specific rules come first in each list, and the first category to match wins a tie.

const EXPENSE_RULES = [
  // Food delivery before rideshare, so "uber eats" isn't Transport.
  ['Food', ['uber eats', 'ubereats', 'doordash', 'door dash', 'grubhub', 'postmates', 'instacart', 'seamless', 'caviar',
    'mcdonald', 'mcdonalds', 'starbucks', 'dunkin', 'chipotle', 'subway', 'chick fil a', 'chickfila', 'wendys', 'wendy s',
    'burger king', 'taco bell', 'kfc', 'popeyes', 'panera', 'domino', 'dominos', 'pizza', 'pizzeria', 'sushi', 'grill',
    'restaurant', 'cafe', 'coffee', 'bakery', 'diner', 'bistro', 'kitchen', 'bar b q', 'bbq', 'deli', 'eatery', 'tavern',
    'grocery', 'groceries', 'supermarket', 'market', 'trader joe', 'trader joes', 'whole foods', 'wholefds', 'aldi',
    'kroger', 'safeway', 'publix', 'wegmans', 'heb', 'h e b', 'food lion', 'giant eagle', 'stop shop', 'sprouts',
    'meijer', 'albertsons', 'shoprite', 'winco', 'food', 'foods', 'liquor', 'wine']],
  ['Transport', ['uber', 'lyft', 'taxi', 'cab', 'shell', 'chevron', 'exxon', 'exxonmobil', 'mobil', 'bp', 'sunoco',
    'marathon', 'speedway', 'valero', 'citgo', 'wawa', 'sheetz', 'quiktrip', 'qt', 'racetrac', 'circle k', 'arco',
    'gas', 'fuel', 'gasoline', 'parking', 'park', 'toll', 'tolls', 'ezpass', 'e zpass', 'sunpass', 'fastrak', 'metro',
    'mta', 'transit', 'bart', 'amtrak', 'greyhound', 'train', 'airline', 'airlines', 'delta', 'united', 'southwest',
    'jetblue', 'spirit', 'frontier', 'american air', 'hertz', 'avis', 'enterprise rent', 'jiffy lube', 'autozone',
    'auto parts', 'oreilly', 'o reilly', 'car wash', 'dmv', 'auto repair', 'tire', 'tires']],
  ['Subscriptions', ['netflix', 'spotify', 'hulu', 'disney plus', 'disneyplus', 'hbo', 'max com', 'paramount',
    'peacock', 'youtube premium', 'youtube tv', 'apple com bill', 'itunes', 'icloud', 'google storage', 'google one',
    'amazon prime', 'prime video', 'audible', 'kindle unlimited', 'patreon', 'onlyfans', 'chatgpt', 'openai', 'claude',
    'anthropic', 'adobe', 'microsoft 365', 'office 365', 'dropbox', 'siriusxm', 'sirius xm', 'crunchyroll', 'xbox game pass',
    'playstation plus', 'nintendo online', 'subscription', 'membership', 'monthly plan']],
  ['Utilities', ['electric', 'electricity', 'power', 'energy', 'water', 'sewer', 'gas company', 'utility', 'utilities',
    'pg e', 'pge', 'con ed', 'coned', 'duke energy', 'dominion', 'xcel', 'comcast', 'xfinity', 'spectrum', 'cox',
    'verizon', 'at t', 'att', 't mobile', 'tmobile', 'sprint', 'mint mobile', 'cricket', 'boost mobile', 'metro by t',
    'internet', 'broadband', 'cable', 'phone bill', 'wireless', 'trash', 'waste management']],
  ['Housing', ['rent', 'landlord', 'apartment', 'apartments', 'apts', 'property management', 'property mgmt',
    'mortgage', 'hoa', 'homeowners association', 'realty', 'leasing', 'storage unit', 'public storage',
    'home depot', 'lowes', 'ikea', 'renters insurance', 'home insurance']],
  ['Healthcare', ['cvs', 'walgreens', 'rite aid', 'pharmacy', 'rx', 'doctor', 'dr', 'clinic', 'hospital', 'medical',
    'dental', 'dentist', 'orthodont', 'vision', 'optometr', 'eye care', 'urgent care', 'labcorp', 'quest diagnostics',
    'health', 'therapy', 'therapist', 'copay', 'kaiser', 'aetna', 'cigna', 'humana', 'blue cross', 'bcbs']],
  ['Entertainment', ['amc', 'regal', 'cinemark', 'cinema', 'movie', 'movies', 'theater', 'theatre', 'ticketmaster',
    'stubhub', 'eventbrite', 'concert', 'steam', 'steamgames', 'playstation', 'xbox', 'nintendo', 'epic games',
    'twitch', 'bowling', 'arcade', 'museum', 'zoo', 'golf', 'casino', 'draftkings', 'fanduel', 'bar', 'pub', 'brewery',
    'lounge', 'club']],
  ['Personal', ['salon', 'barber', 'barbershop', 'haircut', 'nails', 'nail', 'spa', 'massage', 'beauty', 'sephora',
    'ulta', 'gym', 'fitness', 'planet fitness', 'la fitness', 'equinox', 'crunch', 'ymca', 'yoga', 'laundry',
    'dry clean', 'cleaners', 'tattoo']],
  ['Education', ['tuition', 'university', 'college', 'school', 'udemy', 'coursera', 'skillshare', 'masterclass',
    'duolingo', 'chegg', 'textbook', 'bookstore', 'student', 'exam', 'course']],
  ['Debt Payment', ['credit card payment', 'card payment', 'autopay', 'auto pay', 'loan payment', 'loan pymt',
    'student loan', 'navient', 'nelnet', 'mohela', 'sallie mae', 'great lakes', 'affirm', 'klarna', 'afterpay',
    'sezzle', 'zip pay', 'car payment', 'auto loan', 'capital one', 'discover', 'synchrony', 'amex epayment',
    'chase credit', 'citi card', 'payment thank you']],
  ['Savings', ['transfer to savings', 'to savings', 'savings transfer', 'save', 'acorns', 'stash', 'betterment',
    'wealthfront', 'robinhood', 'fidelity', 'vanguard', 'schwab', 'roth', '401k', 'ira contribution']],
  ['Shopping', ['amazon', 'amzn', 'walmart', 'target', 'costco', 'sams club', 'sam s club', 'best buy', 'bestbuy', 'ebay', 'etsy',
    'shein', 'temu', 'wish', 'nike', 'adidas', 'old navy', 'gap', 'h m', 'zara', 'tj maxx', 'tjmaxx', 'marshalls',
    'ross', 'macys', 'kohls', 'nordstrom', 'apple store', 'dollar tree', 'dollar general', 'family dollar', 'five below',
    'store', 'shop', 'outlet', 'mall']],
];

const INCOME_RULES = [
  ['Salary', ['payroll', 'salary', 'direct dep', 'direct deposit', 'dir dep', 'paycheck', 'wages', 'adp', 'gusto',
    'paychex', 'workday', 'employer', 'pay period']],
  ['Freelance', ['upwork', 'fiverr', 'freelance', 'invoice', 'stripe', 'square inc', 'doordash dasher', 'uber driver',
    'lyft driver', 'instacart shopper', 'etsy deposit', 'contract']],
  ['Investment', ['dividend', 'dividends', 'interest', 'int paid', 'interest paid', 'capital gain', 'brokerage',
    'robinhood', 'fidelity', 'vanguard', 'schwab', 'coinbase']],
  ['Refund', ['refund', 'return', 'returned', 'reversal', 'reversed', 'credit adj', 'adjustment', 'cashback',
    'cash back', 'rebate', 'reimbursement', 'chargeback', 'dispute']],
  ['Gift', ['gift', 'birthday', 'present']],
];

const GENERAL_WORDS = new Set(['market', 'store', 'shop', 'food', 'foods', 'kitchen', 'grill', 'park', 'power',
  'energy', 'water', 'health', 'club', 'bar', 'pub', 'lounge', 'school', 'course', 'student', 'save', 'interest',
  'return', 'contract', 'gift', 'cable', 'tire', 'tires', 'mall', 'outlet', 'wine', 'cafe', 'coffee', 'pizza',
  'deli', 'nail', 'nails', 'spa', 'exam', 'vision', 'rent', 'gas', 'train', 'delta', 'united', 'spirit', 'frontier',
  'discover', 'present', 'birthday', 'adjustment', 'membership', 'subscription', 'wireless', 'internet']);

// Rules compiled to regexes once. Phrases match as whole words inside the padded text.
const compile = (rules) => rules.map(([category, words]) => ({
  category,
  words: words.map((w) => ({ w, re: new RegExp(`(^| )${w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}( |$)`) })),
}));
const COMPILED = { expense: compile(EXPENSE_RULES), income: compile(INCOME_RULES) };

/** Lower-case words only: "SQ *BLUE BOTTLE #12" → "sq blue bottle 12". */
export function plainText(s) {
  return String(s || '').toLowerCase().replace(/['’]/g, '').replace(/&/g, ' ').replace(/[^a-z0-9]+/g, ' ').trim();
}

/** The bank details for a transaction, nested or flat. */
export function bankDetails(t) {
  const b = t?.bank && typeof t.bank === 'object' ? t.bank : {};
  const pick = (k) => b[k] ?? t?.[k] ?? null;
  return {
    merchant: pick('merchant'),
    description: pick('description') ?? t?.rawName ?? null,
    bankCategory: pick('bankCategory'),
    bankDetailed: pick('bankDetailed'),
    bankConfidence: pick('bankConfidence'),
    paymentChannel: pick('paymentChannel'),
    counterpartyType: pick('counterpartyType'),
    website: pick('website'),
    extra: b.extra && typeof b.extra === 'object' ? b.extra : null,
  };
}

/** Everything written about a transaction, as one lower-case string. */
function textOf(t, details) {
  const parts = [t.name, details.merchant, details.description, details.website, t.notes];
  if (details.extra) parts.push(...Object.values(details.extra).filter((v) => typeof v === 'string'));
  return plainText(parts.filter(Boolean).join(' '));
}

/** The keyword rule that matches, with the word that matched. */
export function keywordCategory(text, type = 'expense') {
  const plain = plainText(text);
  if (!plain) return null;
  // A brand or specific phrase ("uber eats", "netflix") beats a general word ("market", "bar"),
  // whichever rule it's in; otherwise the earlier rule wins.
  let general = null;
  for (const rule of COMPILED[type === 'income' ? 'income' : 'expense']) {
    for (const x of rule.words) {
      if (!x.re.test(plain)) continue;
      const hit = { category: rule.category, word: x.w, general: isGeneral(x.w) };
      if (!hit.general) return hit;
      general = general || hit;
    }
  }
  return general;
}

const isGeneral = (w) => w.length <= 3 || GENERAL_WORDS.has(w);

// ── History ─────────────────────────────────────────────────────────────────────

/** A category the person chose themselves, rather than one the bank or an import guessed. */
export function isOwnChoice(t) {
  return Boolean(t.categoryConfirmed || t.categoryEdited || (t.source !== 'bank' && t.category && t.category !== 'Other'));
}

const merchantKey = (t) => normalizeMerchant(bankDetails(t).merchant || t.name);

/**
 * For each merchant (per type), how often you put it in each category. Only your own choices
 * count: a bank's guess repeated on every transaction isn't evidence it's right. "Other" doesn't
 * count either. Map key `${type}:${merchant}` → Map(category → Set of transaction ids).
 */
export function buildCategoryHistory(transactions) {
  const history = new Map();
  const examples = [];
  for (const t of transactions || []) {
    if (!t || !t.category || t.category === 'Other' || !isOwnChoice(t)) continue;
    const key = merchantKey(t);
    if (!key) continue;
    const k = `${t.type}:${key}`;
    if (!history.has(k)) history.set(k, new Map());
    const cats = history.get(k);
    if (!cats.has(t.category)) cats.set(t.category, new Set());
    cats.get(t.category).add(t.id);
    examples.push({ type: t.type, key, text: learnText(t), category: t.category });
  }
  history.learned = trainCategoryModel(examples);
  return history;
}

/** What your history says about this transaction, leaving the transaction itself out. */
function historyVote(history, t) {
  const key = merchantKey(t);
  const cats = key && history?.get(`${t.type}:${key}`);
  if (!cats) return null;
  let total = 0;
  let best = null;
  for (const [category, ids] of cats) {
    const n = ids.size - (ids.has(t.id) ? 1 : 0);
    if (n <= 0) continue;
    total += n;
    if (!best || n > best.n) best = { category, n };
  }
  if (!best || !validFor(t.type, best.category)) return null;
  // Once is a hint; two or more times is a strong signal.
  const certainty = Math.min(0.95, 0.5 + 0.2 * best.n);
  return {
    category: best.category,
    confidence: (best.n / total) * certainty,
    why: `You put this merchant in ${best.category} ${best.n === 1 ? 'before' : `${best.n} times`}`,
  };
}

const learnText = (t) => {
  const d = bankDetails(t);
  return plainText([t.name, d.merchant, d.description].filter(Boolean).join(' '));
};

/** For a merchant you haven't filed: what similar ones of yours say. */
function learnedVote(history, t) {
  const p = predictCategory(history?.learned, { type: t.type, key: merchantKey(t), text: learnText(t) });
  if (!p || !validFor(t.type, p.category)) return null;
  return {
    category: p.category,
    // One merchant is only a hint (enough to fill in "Other"); three or more is a habit.
    confidence: p.support >= 3 ? 0.75 : p.support === 2 ? 0.65 : 0.5,
    why: `It's like other places you put in ${p.category}`,
  };
}

// ── Bank category ───────────────────────────────────────────────────────────────

const BANK_CONFIDENCE = { VERY_HIGH: 0.85, HIGH: 0.75, MEDIUM: 0.55, LOW: 0.35, UNKNOWN: 0.45 };

function bankVote(t, d) {
  if (!d.bankCategory && !d.bankDetailed) return null;
  let category = DETAILED_MAP[d.bankDetailed];
  if (!category && t.type === 'expense') category = EXPENSE_MAP[d.bankCategory];
  if (!category || !validFor(t.type, category)) return null;
  return {
    category,
    confidence: BANK_CONFIDENCE[d.bankConfidence] ?? 0.55,
    why: `Your bank lists it as ${prettyBank(d.bankDetailed || d.bankCategory, d.bankCategory)}`,
  };
}

/** "FOOD_AND_DRINK_GROCERIES" → "groceries". */
function prettyBank(code, primary) {
  let s = String(code || '');
  if (primary && s.startsWith(`${primary}_`) && s !== primary) s = s.slice(primary.length + 1);
  return s.toLowerCase().replace(/_and_/g, ' & ').replace(/_/g, ' ');
}

// ── Combining ───────────────────────────────────────────────────────────────────

/**
 * The best category for a transaction, or null when nothing points anywhere.
 * `ctx.history` from buildCategoryHistory, `ctx.debts` the person's debts.
 * Returns { category, confidence 0–1, reasons: [string], sources: [string] }.
 */
export function suggestCategory(t, ctx = {}) {
  if (!t || (t.type !== 'expense' && t.type !== 'income')) return null;
  const d = bankDetails(t);
  const text = textOf(t, d);
  const votes = [];

  const hist = ctx.history ? historyVote(ctx.history, t) : null;
  if (hist) votes.push({ ...hist, source: 'history' });
  const learned = !hist && ctx.history ? learnedVote(ctx.history, t) : null;
  if (learned) votes.push({ ...learned, source: 'learned' });

  if (t.type === 'expense' && ctx.debts?.length) {
    const debt = matchDebt({ ...t, debtId: undefined, category: DEBT_CATEGORY }, ctx.debts);
    if (debt) votes.push({ category: DEBT_CATEGORY, confidence: 0.8, why: `The name matches your debt “${debt.name}”`, source: 'debts' });
  }

  const bank = bankVote(t, d);
  if (bank) votes.push({ ...bank, source: 'bank' });

  const kw = keywordCategory(text, t.type);
  if (kw && validFor(t.type, kw.category)) {
    // A short or very general word ("market", "store", "bar") is a weaker hint than a brand name.
    votes.push({
      category: kw.category,
      confidence: kw.general ? 0.45 : 0.65,
      why: `“${kw.word}” in the ${d.description || d.merchant ? 'description' : 'name'} usually means ${kw.category}`,
      source: 'keywords',
    });
  }

  if (t.type === 'expense' && d.counterpartyType === 'financial_institution' && !votes.length) {
    votes.push({ category: DEBT_CATEGORY, confidence: 0.4, why: 'It went to a bank or lender', source: 'channel' });
  }

  if (!votes.length) return null;

  // Agreeing signals reinforce each other: 1 − Π(1 − c).
  const byCat = new Map();
  for (const v of votes) {
    const c = byCat.get(v.category) || { category: v.category, miss: 1, reasons: [], sources: [] };
    c.miss *= 1 - Math.min(0.95, v.confidence);
    c.reasons.push(v.why);
    c.sources.push(v.source);
    byCat.set(v.category, c);
  }
  // Your own history outranks everything else when it's clear.
  const ranked = [...byCat.values()].map((c) => {
    let score = 1 - c.miss;
    if (hist && hist.confidence >= 0.75 && c.category !== hist.category) score *= 0.5;
    return { ...c, score };
  }).sort((a, b) => b.score - a.score);
  const top = ranked[0];
  // Signals that disagree lower confidence.
  const rival = ranked[1]?.score || 0;
  const confidence = Math.max(0, Math.min(0.99, top.score - rival * 0.5));
  return {
    category: top.category,
    confidence: Math.round(confidence * 100) / 100,
    reasons: top.reasons,
    sources: top.sources,
  };
}



// ── Finding miscategorized transactions ─────────────────────────────────────────

/** How far back Activity → To review looks for categories to fix. */
export const REVIEW_DAYS = 365;

/** How sure a suggestion must be before it's shown, by how the current category was set. */
export const THRESHOLDS = {
  uncategorized: 0.45, // currently "Other"
  bank: 0.6,           // the bank or an import picked it
  own: 0.8,            // you picked it (only very clear cases, e.g. your own history disagrees)
};

/**
 * Groups of transactions that look like they're in the wrong category, one group per merchant
 * and change ("Netflix ×4: Entertainment → Subscriptions"). Biggest amounts first.
 * Skips anything you've confirmed ("Keep") or recategorized yourself.
 * `opts.since` (ISO date) limits how far back to look.
 */
export function findCategoryFixes(transactions, { debts = [], since = null } = {}) {
  const history = buildCategoryHistory(transactions);
  const groups = new Map();
  for (const t of transactions || []) {
    if (!t || t.categoryConfirmed || t.categoryEdited) continue;
    if (t.type !== 'expense' && t.type !== 'income') continue;
    if (since && (!t.date || t.date < since)) continue;
    // Debt payments are linked to a debt and moved its balance: don't second-guess those.
    if (t.debtId) continue;
    const s = suggestCategory(t, { history, debts });
    if (!s || s.category === t.category) continue;
    const current = t.category || 'Other';
    const level = current === 'Other' ? 'uncategorized' : isOwnChoice(t) ? 'own' : 'bank';
    // The bank said it wasn't sure: treat its pick like "Other".
    const unsure = level === 'bank' && ['LOW', 'UNKNOWN'].includes(bankDetails(t).bankConfidence);
    if (s.confidence < THRESHOLDS[unsure ? 'uncategorized' : level]) continue;

    const key = `${t.type}:${merchantKey(t) || plainText(t.name)}:${current}>${s.category}`;
    const g = groups.get(key) || {
      key, type: t.type, name: t.name, from: current, to: s.category,
      ids: [], total: 0, confidence: 0, reasons: s.reasons, latest: '',
    };
    g.ids.push(t.id);
    g.total = Math.round((g.total + (Number(t.amount) || 0)) * 100) / 100;
    g.confidence = Math.max(g.confidence, s.confidence);
    if (String(t.date) > g.latest) { g.latest = String(t.date); g.name = t.name; }
    groups.set(key, g);
  }
  return [...groups.values()].sort((a, b) => b.total - a.total);
}

/** "Very likely" / "Likely" / "Maybe": shown next to a suggestion instead of a percentage. */
export function confidenceLabel(c) {
  return c >= 0.8 ? 'Very likely' : c >= 0.6 ? 'Likely' : 'Maybe';
}
