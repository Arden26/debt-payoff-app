/**
 * What kind of Supabase key the server holds, told apart without ever showing it. The money data
 * table (`sessions`) should have row-level security on with no policies: then only a server key
 * (service_role / sb_secret_) can read it, and the public key that every Supabase project has
 * gets nothing. The app only ever uses the server key, from the server.
 *
 * Returns 'server' (bypasses row-level security, what the app needs), 'public' (anon /
 * publishable: the app would stop working once row-level security is on), 'unknown' or 'missing'.
 */
export function supabaseKeyKind(key) {
  if (!key || typeof key !== 'string') return 'missing';
  if (key.startsWith('sb_secret_')) return 'server';
  if (key.startsWith('sb_publishable_')) return 'public';
  const parts = key.split('.');
  if (parts.length !== 3) return 'unknown';
  try {
    const b64 = parts[1].replace(/-/g, '+').replace(/_/g, '/');
    const role = JSON.parse(atob(b64 + '='.repeat((4 - (b64.length % 4)) % 4))).role;
    if (role === 'service_role') return 'server';
    if (role === 'anon' || role === 'authenticated') return 'public';
  } catch { /* not a JWT */ }
  return 'unknown';
}
