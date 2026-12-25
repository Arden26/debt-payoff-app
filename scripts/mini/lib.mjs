/**
 * Small pure helpers for the Mac mini release job (scripts/mini/release.mjs), kept apart so the
 * unit tests can check them without git, npm or the network.
 */

/** Which Workers a release has to deploy, from the files changed since the last release. */
export function workersToDeploy(changedFiles, { all = false } = {}) {
  if (all) return { mcp: true, reminders: true };
  const files = changedFiles || [];
  return {
    // Same rule as the old deploy-mcp job: the connector bundles app code from these paths.
    mcp: files.some((f) => /^(workers\/mcp\/|src\/context\/financeState\.js|src\/utils\/|server\/(auth|backups|connector|connectPage)\.js)/.test(f)),
    reminders: files.some((f) => f.startsWith('workers/reminders/')),
  };
}

/** True when only docs changed, so there is nothing a person could see and nothing to deploy. */
export function docsOnly(changedFiles) {
  const files = changedFiles || [];
  return files.length > 0 && files.every((f) =>
    /\.md$/i.test(f) || /^(docs|assets|screenshots|\.vscode)\//.test(f) || f === 'LICENSE');
}

/** What to do with the newest commit on main, given what the job already did. */
export function nextStep(state, sha) {
  if (!sha) return 'wait';
  if (state.released === sha) return 'wait';
  if (state.failed === sha) return 'wait'; // failed once: wait for a new commit, never loop on it
  return 'release';
}

/** True when the live site serves the build that was just deployed. */
export function isLive(liveVersion, builtVersion) {
  return Boolean(liveVersion && builtVersion && liveVersion.build && liveVersion.build === builtVersion.build);
}

/** Last lines of a command's output, for a short failure note. */
export function tail(text, lines = 25) {
  return String(text || '').trimEnd().split('\n').slice(-lines).join('\n');
}

/** One-line, plain-words note that fits the Workflow log's 200-character update field. */
export function shortNote(text, max = 200) {
  const one = String(text || '').replace(/\s+/g, ' ').trim();
  return one.length > max ? `${one.slice(0, max - 1)}…` : one;
}
