# Releases from the Mac mini

An always-on job on the Mac mini ships every commit on `main`. GitHub Actions minutes, Cloudflare
builds and Claude sessions aren't needed: it keeps working while the mini is on and online.

For each new commit on `main` it:

1. runs `npm run verify` (lint, typecheck, unit tests, connector tests, build and every e2e test,
   including the iPhone-in-Safari ones). If anything fails it stops and the live app stays as it is.
2. uploads that exact build to Cloudflare Pages (`debt-payoff-app`, Direct Upload, so Cloudflare
   builds nothing), plus the connector (`workers/mcp`) and reminders (`workers/reminders`) Workers
   when their code changed,
3. checks `https://debt-payoff-app.pages.dev/version.json` serves the new build id, and
4. posts a one-line note to `NOTIFY_URL` (optional; Arden's Workflow `/log` link works).

It keeps its own test browsers in `~/financeos-release/browsers` (other projects' Playwright installs
can't remove them) and checks they're there before every run.

The job runs the browser tests two at a time and retries a failed one twice, because the mini is
shared with other work. A commit that fails is not retried; the next commit is. Docs-only commits are skipped. After each
attempt the job restarts itself, so it always runs the newest copy of the script from `main`.

## Files

| Part | Where |
| --- | --- |
| The job | `scripts/mini/release.mjs` (flags `--once`, `--dry-run`, `--force`) |
| Pure helpers + tests | `scripts/mini/lib.mjs`, `src/utils/__tests__/miniRelease.test.js` |
| Set-up | `scripts/mini/install.sh` (launchd agent `app.financeos.release`, `KeepAlive`, `caffeinate -i`) |
| On the mini | `~/financeos-release/`: `repo/` checkout, `env` (settings, mode 600), `state.json`, `release.log` |
| Cloud CI switch | repository variable `MINI_RELEASES=on`: pushes to `main` skip every job in `ci.yml` |

## Set-up (once)

1. Cloudflare access: if `npx wrangler whoami` on the mini already shows the account, nothing to
   do. Otherwise either run `npx wrangler login` once, or make a Cloudflare API token (My Profile > API Tokens > Create Token > Custom) with Account >
   Cloudflare Pages: Edit, Account > Workers Scripts: Edit, Account > Workers KV Storage: Edit,
   Account > D1: Edit and Zone (spotterlink.app) > Workers Routes: Edit. Free.
2. On the mini, in Terminal (Node 22 and git needed):

   ```sh
   git clone https://github.com/Arden26/debt-payoff-app.git ~/financeos-release/repo
   bash ~/financeos-release/repo/scripts/mini/install.sh   # writes ~/financeos-release/env, starts the job
   open -e ~/financeos-release/env                         # optional: token, Workflow link
   bash ~/financeos-release/repo/scripts/mini/install.sh   # again after editing env: restarts the job
   ```

3. Watch the first run: `tail -f ~/financeos-release/release.log` (first install of packages and
   browsers plus the full verify takes ~20 minutes).
4. Once it says the release is live, set the repository variable `MINI_RELEASES` to `on`
   (Settings > Secrets and variables > Actions > Variables). From then on pushes to `main` use no
   Actions minutes.

## Day to day

- Status: `launchctl print gui/$(id -u)/app.financeos.release | head -20`, `cat ~/financeos-release/state.json`.
- A failed commit is never retried by itself. After fixing a cause outside the code (such as the
  token), run `~/financeos-release/run.sh --once --force` to ship it.
- Stop: `launchctl bootout gui/$(id -u)/app.financeos.release`. Then set `MINI_RELEASES` to `off`
  so Actions deploys again.
- Mini off or offline: nothing ships until it's back; it then releases the newest commit. A manual
  run of the "CI and deploy" workflow still deploys from Actions in an emergency.

## Cloudflare limits (checked Dec 22 2026)

- Uploads from the mini are Direct Upload deployments, not Cloudflare builds, so they don't use
  the free plan's 500 builds a month. Cloudflare lists no cap on how many uploads you make; the
  limits that apply are 20,000 files and 25 MiB a file per deploy (FinanceOS is far below), and
  only the newest 100 deployments (plus the live one) are kept past 30 days for rollback.
- Pages Functions requests share the Workers free limit of 100,000 a day.
- FinanceOS cloud saves go to Supabase (`functions/api/save.js`), with daily backups in D1. They
  don't use KV. The only KV namespace in use is `financeos-mcp-oauth` (the Claude connector), at
  a few operations a day against the free 1,000 writes and 100,000 reads a day.
