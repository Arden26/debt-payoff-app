/**
 * Owner insights for the admin panel: sign-ins, which parts of the app get used, and feedback.
 *
 * Privacy: nothing here stores money, transactions, debts or bank data. Usage is a daily count
 * per account of named features from a fixed list (FEATURES); anything else is dropped. Only the
 * owner (admin role or the ADMIN_EMAIL account) can read it, and only through /api/admin.
 */

import { isOwner } from './auth.js';

export { isOwner };

/** Every feature name the app may count. The browser can't invent new ones. */
export const FEATURES = {
  // Pages
  'page:dashboard': 'Today',
  'page:transactions': 'Activity',
  'page:budget': 'Budget',
  'page:debt': 'Debt',
  'page:savings': 'Savings goals',
  'page:planned': 'Planned expenses',
  'page:subscriptions': 'Recurring',
  'page:plan': 'Your plan',
  'page:income': 'Money coming in',
  'page:recap': 'Monthly recap',
  'page:split': 'Split calculator',
  'page:checkin': 'Weekly check-in',
  'page:settings': 'Settings',
  // Actions
  'add:quick': 'Quick add',
  'import:csv': 'CSV import',
  'bank:sync': 'Bank sync',
  'wallet:tap': 'Apple Pay taps logged',
  'email:alert': 'Bank emails added',
  'agent:connect': 'Agent app connect tapped',
  'ai:coach': 'AI coach',
  'assistant:ask': 'Assistant question',
  'assistant:quick': 'Assistant quick answer',
  'assistant:brain': 'Assistant decision (on device)',
  'assistant:apply': 'Assistant change saved',
  'assistant:photo': 'Assistant photo sent',
  'export:file': 'Export',
  'style:change': 'Changed style',
  'feedback:sent': 'Sent feedback',
};

export const FEEDBACK_KINDS = ['bug', 'idea', 'other'];
export const FEEDBACK_STATUSES = ['new', 'read', 'done'];
export const FEEDBACK_MAX = 2000;
export const FEEDBACK_PER_DAY = 10;
const KEEP_DAYS = 400;

export const dayOf = (ms) => new Date(ms).toISOString().slice(0, 10);

const SCHEMA = [
  `CREATE TABLE IF NOT EXISTS auth_events (
    user_id TEXT NOT NULL,
    kind TEXT NOT NULL,
    at INTEGER NOT NULL
  )`,
  'CREATE INDEX IF NOT EXISTS auth_events_at ON auth_events (at)',
  `CREATE TABLE IF NOT EXISTS feature_usage (
    day TEXT NOT NULL,
    user_id TEXT NOT NULL,
    feature TEXT NOT NULL,
    count INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (day, user_id, feature)
  )`,
  `CREATE TABLE IF NOT EXISTS feedback (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    kind TEXT NOT NULL,
    message TEXT NOT NULL,
    page TEXT,
    app_version TEXT,
    status TEXT NOT NULL DEFAULT 'new',
    created_at INTEGER NOT NULL
  )`,
  'CREATE INDEX IF NOT EXISTS feedback_created ON feedback (created_at)',
  // Who may use the AI assistant besides the owner (Arden, Dec 7 2026: owner only, plus emails
  // the owner adds in the admin panel).
  `CREATE TABLE IF NOT EXISTS ai_access (
    email TEXT PRIMARY KEY,
    created_at INTEGER NOT NULL
  )`,
];

const ready = new WeakSet();
export async function ensureUsageSchema(db) {
  if (ready.has(db)) return;
  await db.batch(SCHEMA.map((sql) => db.prepare(sql)));
  ready.add(db);
}

/**
 * May this account use the AI assistant? The owner always; anyone else only if the owner added
 * their email in the admin panel. Checked by /api/ai on every assistant request.
 */
export async function aiAllowed(db, env, account) {
  if (!account) return false;
  if (isOwner(env, account)) return true;
  const email = String(account.email || '').trim().toLowerCase();
  if (!email || !db) return false;
  try {
    await ensureUsageSchema(db);
    return Boolean(await db.prepare('SELECT 1 AS ok FROM ai_access WHERE email = ?1').bind(email).first());
  } catch {
    return false; // fail closed
  }
}

export async function grantAi(db, email, now = Date.now()) {
  await ensureUsageSchema(db);
  await db.prepare('INSERT INTO ai_access (email, created_at) VALUES (?1, ?2) ON CONFLICT DO NOTHING').bind(email, now).run();
}

export async function revokeAi(db, email) {
  await ensureUsageSchema(db);
  await db.prepare('DELETE FROM ai_access WHERE email = ?1').bind(email).run();
}

/** A sign-in or sign-up happened. Never fails the request it's attached to. */
export async function recordAuthEvent(db, userId, kind, now = Date.now()) {
  try {
    await ensureUsageSchema(db);
    await db.prepare('INSERT INTO auth_events (user_id, kind, at) VALUES (?1, ?2, ?3)').bind(userId, kind, now).run();
  } catch { /* insights are best-effort */ }
}

/**
 * Cleans a batch from the browser: { 'page:budget': 3, … } → [['page:budget', 3], …].
 * Unknown names are dropped and counts are capped, so a client can't flood the table.
 */
export function cleanUsage(counts) {
  if (!counts || typeof counts !== 'object' || Array.isArray(counts)) return [];
  return Object.entries(counts)
    .filter(([name, n]) => Object.hasOwn(FEATURES, name) && Number.isFinite(n) && n > 0)
    .map(([name, n]) => [name, Math.min(Math.floor(n), 200)]);
}

export async function recordUsage(db, userId, counts, now = Date.now()) {
  const rows = cleanUsage(counts);
  if (!rows.length) return 0;
  await ensureUsageSchema(db);
  const day = dayOf(now);
  await db.batch(rows.map(([feature, n]) => db
    .prepare(`INSERT INTO feature_usage (day, user_id, feature, count) VALUES (?1, ?2, ?3, ?4)
              ON CONFLICT (day, user_id, feature) DO UPDATE SET count = count + ?4`)
    .bind(day, userId, feature, n)));
  if (Math.random() < 0.02) {
    await db.prepare('DELETE FROM feature_usage WHERE day < ?1').bind(dayOf(now - KEEP_DAYS * 86400000)).run();
    await db.prepare('DELETE FROM auth_events WHERE at < ?1').bind(now - KEEP_DAYS * 86400000).run();
  }
  return rows.length;
}

/** Validates a feedback post. Returns { error } or { kind, message, page, version }. */
export function cleanFeedback(body) {
  const kind = FEEDBACK_KINDS.includes(body?.kind) ? body.kind : null;
  const message = typeof body?.message === 'string' ? body.message.trim() : '';
  if (!kind) return { error: 'bad_kind' };
  if (message.length < 3) return { error: 'too_short' };
  if (message.length > FEEDBACK_MAX) return { error: 'too_long' };
  const page = typeof body?.page === 'string' && /^[a-z]{1,20}$/.test(body.page) ? body.page : null;
  const version = typeof body?.version === 'string' ? body.version.slice(0, 20) : null;
  return { kind, message, page, version };
}

export async function addFeedback(db, userId, body, now = Date.now()) {
  const clean = cleanFeedback(body);
  if (clean.error) return clean;
  await ensureUsageSchema(db);
  const recent = await db.prepare('SELECT COUNT(*) AS n FROM feedback WHERE user_id = ?1 AND created_at > ?2')
    .bind(userId, now - 86400000).first();
  if ((recent?.n ?? 0) >= FEEDBACK_PER_DAY) return { error: 'too_many' };
  const id = crypto.randomUUID();
  await db.prepare(`INSERT INTO feedback (id, user_id, kind, message, page, app_version, status, created_at)
                    VALUES (?1, ?2, ?3, ?4, ?5, ?6, 'new', ?7)`)
    .bind(id, userId, clean.kind, clean.message, clean.page, clean.version, now).run();
  return { id };
}

/** Last `days` calendar days (UTC), oldest first, as 'YYYY-MM-DD'. */
export function lastDays(days, now = Date.now()) {
  return Array.from({ length: days }, (_, i) => dayOf(now - (days - 1 - i) * 86400000));
}

/**
 * Everything the admin panel shows. Accounts carry only who they are and when they were around;
 * nobody's money is read here.
 */
export async function adminOverview(db, now = Date.now()) {
  await ensureUsageSchema(db);
  const DAY = 86400000;
  const since30 = now - 30 * DAY;
  const day30 = dayOf(since30 + DAY);
  const day7 = dayOf(now - 6 * DAY);

  const [users, logins, usageByUser, features, signupRows, loginRows, activeRows, feedback, invites, aiAccess] = await Promise.all([
    db.prepare('SELECT id, email, username, role, created_at FROM users ORDER BY created_at').all(),
    db.prepare(`SELECT user_id, MAX(at) AS last_login, SUM(CASE WHEN kind = 'login' THEN 1 ELSE 0 END) AS logins
                FROM auth_events GROUP BY user_id`).all(),
    db.prepare(`SELECT user_id, MAX(day) AS last_active, SUM(CASE WHEN day >= ?1 THEN count ELSE 0 END) AS uses_30d,
                COUNT(DISTINCT CASE WHEN day >= ?1 THEN day END) AS days_30d
                FROM feature_usage GROUP BY user_id`).bind(day30).all(),
    db.prepare(`SELECT feature, SUM(count) AS uses, COUNT(DISTINCT user_id) AS people
                FROM feature_usage WHERE day >= ?1 GROUP BY feature ORDER BY uses DESC`).bind(day30).all(),
    db.prepare('SELECT created_at FROM users WHERE created_at >= ?1').bind(since30).all(),
    db.prepare(`SELECT at FROM auth_events WHERE kind = 'login' AND at >= ?1`).bind(since30).all(),
    db.prepare('SELECT day, COUNT(DISTINCT user_id) AS n FROM feature_usage WHERE day >= ?1 GROUP BY day').bind(day30).all(),
    db.prepare(`SELECT f.id, f.kind, f.message, f.page, f.app_version, f.status, f.created_at, u.username, u.email
                FROM feedback f LEFT JOIN users u ON u.id = f.user_id
                ORDER BY f.created_at DESC LIMIT 200`).all(),
    db.prepare('SELECT email, created_at FROM invites ORDER BY created_at').all(),
    db.prepare('SELECT email, created_at FROM ai_access ORDER BY created_at').all(),
  ]);

  const loginBy = new Map(logins.results.map((r) => [r.user_id, r]));
  const useBy = new Map(usageByUser.results.map((r) => [r.user_id, r]));
  const accounts = users.results.map((u) => ({
    email: u.email,
    username: u.username ?? null,
    role: u.role,
    created_at: u.created_at,
    last_login: loginBy.get(u.id)?.last_login ?? null,
    logins: loginBy.get(u.id)?.logins ?? 0,
    last_active: useBy.get(u.id)?.last_active ?? null,
    uses_30d: useBy.get(u.id)?.uses_30d ?? 0,
    days_30d: useBy.get(u.id)?.days_30d ?? 0,
  }));

  const days = lastDays(30, now);
  const tally = (rows, key) => {
    const m = new Map(days.map((d) => [d, 0]));
    for (const r of rows) { const d = dayOf(r[key]); if (m.has(d)) m.set(d, m.get(d) + 1); }
    return days.map((d) => m.get(d));
  };
  const activeMap = new Map(activeRows.results.map((r) => [r.day, r.n]));
  const active7 = await db.prepare('SELECT COUNT(DISTINCT user_id) AS n FROM feature_usage WHERE day >= ?1').bind(day7).first();

  return {
    totals: {
      accounts: accounts.length,
      signups30: signupRows.results.length,
      logins30: loginRows.results.length,
      active7: active7?.n ?? 0,
      newFeedback: feedback.results.filter((f) => f.status === 'new').length,
    },
    days,
    series: {
      signups: tally(signupRows.results, 'created_at'),
      logins: tally(loginRows.results, 'at'),
      active: days.map((d) => activeMap.get(d) ?? 0),
    },
    features: features.results.map((f) => ({ id: f.feature, label: FEATURES[f.feature] ?? f.feature, uses: f.uses, people: f.people })),
    accounts,
    invites: invites.results,
    aiAccess: aiAccess.results,
    feedback: feedback.results.map((f) => ({
      id: f.id, kind: f.kind, message: f.message, page: f.page, version: f.app_version, status: f.status,
      created_at: f.created_at, from: f.username ? `@${f.username}` : (f.email ?? 'Deleted account'),
    })),
  };
}

export async function setFeedbackStatus(db, id, status) {
  if (!FEEDBACK_STATUSES.includes(status) || typeof id !== 'string') return false;
  await ensureUsageSchema(db);
  await db.prepare('UPDATE feedback SET status = ?2 WHERE id = ?1').bind(id, status).run();
  return true;
}

export async function deleteFeedback(db, id) {
  if (typeof id !== 'string') return false;
  await ensureUsageSchema(db);
  await db.prepare('DELETE FROM feedback WHERE id = ?1').bind(id).run();
  return true;
}
