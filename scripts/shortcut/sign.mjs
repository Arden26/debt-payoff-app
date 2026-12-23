/**
 * Writes the signed "FinanceOS Tap" shortcut into a built app: `node scripts/shortcut/sign.mjs dist`.
 *
 * Only a Mac can sign shortcuts (`shortcuts sign`, macOS 12+), so this runs on the Mac mini at
 * release time (scripts/mini/release.mjs). Anywhere else, or if signing fails, it writes nothing
 * and exits 0: the app then shows the build-it-yourself steps instead (Settings → Apple Pay taps).
 */
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { SHORTCUT_FILE, tapShortcut, toPlist } from './tapShortcut.mjs';

const out = resolve(process.argv[2] || 'dist');
if (process.platform !== 'darwin') {
  console.log('shortcut: not a Mac, skipped (only macOS can sign shortcuts)');
  process.exit(0);
}
const work = mkdtempSync(join(tmpdir(), 'fos-shortcut-'));
try {
  const plist = join(work, 'FinanceOS Tap.shortcut');
  writeFileSync(plist, toPlist(tapShortcut()));
  execFileSync('plutil', ['-convert', 'binary1', plist]);
  const target = join(out, SHORTCUT_FILE);
  mkdirSync(dirname(target), { recursive: true });
  execFileSync('shortcuts', ['sign', '--mode', 'anyone', '--input', plist, '--output', target], { stdio: 'pipe', timeout: 120000 });
  console.log(existsSync(target) ? `shortcut: signed → ${target}` : 'shortcut: signing wrote nothing');
} catch (err) {
  console.log(`shortcut: signing failed, skipped (${String(err?.stderr || err?.message || err).trim().slice(0, 200)})`);
} finally {
  rmSync(work, { recursive: true, force: true });
}
