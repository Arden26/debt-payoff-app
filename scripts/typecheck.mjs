// `npm run typecheck`. The app is plain JavaScript, so a full `checkJs` pass reports hundreds of
// loose-typing complaints. This runs TypeScript over src/, functions/, server/ and e2e/ and fails
// only on the errors that are real bugs in JS: a module that can't be found, an import of a name a
// module doesn't export, a name that isn't defined, or the same name declared twice.
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const BLOCKING = new Set([
  'TS1005', 'TS1109', 'TS1128', 'TS1161', // syntax
  'TS2300', 'TS2451', // duplicate declaration
  'TS2304', 'TS2552', 'TS2591', // name not defined
  'TS2305', 'TS2306', 'TS2307', 'TS2614', 'TS2724', // module / export not found
]);

const bin = process.platform === 'win32' ? 'tsc.cmd' : 'tsc';
const tsc = fileURLToPath(new URL(`../node_modules/.bin/${bin}`, import.meta.url));
const run = spawnSync(tsc, ['-p', 'jsconfig.json', '--pretty', 'false'], { encoding: 'utf8', shell: process.platform === 'win32' });
if (run.error) throw run.error;

const lines = `${run.stdout}${run.stderr}`.split('\n');
const blocking = lines.filter((line) => {
  const code = line.match(/error (TS\d+):/)?.[1];
  return code && BLOCKING.has(code) && !line.startsWith('node_modules/');
});

if (blocking.length) {
  console.error(blocking.join('\n'));
  console.error(`\ntypecheck: ${blocking.length} error(s)`);
  process.exit(1);
}
console.log('typecheck: ok');
