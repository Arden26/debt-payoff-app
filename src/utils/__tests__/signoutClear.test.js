import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { LS_CLEAR_ON_SIGNOUT } from '../../hooks/useAuth.jsx';

describe('sign-out clears this device', () => {
  it('removes every stored copy of the money data and the account', () => {
    // Every key the storage hook writes data under must be on the list.
    const storage = readFileSync(new URL('../../hooks/useStorage.js', import.meta.url), 'utf8');
    const keys = [...storage.matchAll(/const LS_\w+_KEY\s*=\s*'([^']+)'/g)].map((m) => m[1]);
    expect(keys.length).toBeGreaterThanOrEqual(3);
    for (const k of keys) expect(LS_CLEAR_ON_SIGNOUT).toContain(k);
    for (const k of ['financeos_account', 'financeos_split_amount', 'financeos_plaid_pending']) expect(LS_CLEAR_ON_SIGNOUT).toContain(k);
  });
});
