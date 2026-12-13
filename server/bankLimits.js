/**
 * How many bank logins each service has been used for, app-wide. Both free tiers count every
 * connection ever made, and disconnecting one does NOT give the slot back:
 * - Plaid Trial: 10 Items (PLAID_ITEM_CAP to change it, 0 = no cap once on a paid plan).
 * - Teller development: 100 enrollments (TELLER_ENROLLMENT_CAP to change it).
 * So the count only goes up. When it reaches the cap, Connect is hidden and the server refuses.
 */
export const DEFAULT_CAPS = { plaid: 10, teller: 100 };

const SCHEMA = `CREATE TABLE IF NOT EXISTS bank_link_counts (
  service TEXT PRIMARY KEY,
  created INTEGER NOT NULL DEFAULT 0
)`;
const ready = new WeakSet();
async function ensure(db) {
  if (ready.has(db)) return;
  await db.prepare(SCHEMA).run();
  ready.add(db);
}

export function capFor(env, service) {
  const raw = service === 'plaid' ? env.PLAID_ITEM_CAP : env.TELLER_ENROLLMENT_CAP;
  if (raw === undefined || raw === null || raw === '') {
    // Only the free tiers have a cap.
    if (service === 'plaid') return String(env.PLAID_ENV || '').toLowerCase() === 'production' ? DEFAULT_CAPS.plaid : 0;
    return String(env.TELLER_ENV || 'development').toLowerCase() === 'development' ? DEFAULT_CAPS.teller : 0;
  }
  const n = Number(raw);
  return Number.isFinite(n) && n >= 0 ? Math.floor(n) : DEFAULT_CAPS[service];
}

/** Connections made so far: the counter, or the rows still stored if those are more. */
export async function usedCount(db, service, storedRows = 0) {
  await ensure(db);
  const row = await db.prepare('SELECT created FROM bank_link_counts WHERE service = ?1').bind(service).first();
  return Math.max(row?.created ?? 0, storedRows);
}

/** { cap, used, remaining } — remaining is null when there's no cap. */
export async function limitStatus(env, db, service, storedRows = 0) {
  const cap = capFor(env, service);
  const used = await usedCount(db, service, storedRows);
  return { cap: cap || null, used, remaining: cap ? Math.max(0, cap - used) : null };
}

/** Count one more connection (never goes down). Starts from the stored rows the first time. */
export async function countNew(db, service, storedRowsBefore = 0) {
  const used = await usedCount(db, service, storedRowsBefore);
  await db.prepare(`INSERT INTO bank_link_counts (service, created) VALUES (?1, ?2)
                    ON CONFLICT (service) DO UPDATE SET created = ?2`).bind(service, used + 1).run();
  return used + 1;
}
