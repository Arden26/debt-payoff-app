# Working on FinanceOS

## Before every push: `npm run verify`

`npm run verify` runs, in order: `lint` (ESLint), `typecheck` (TypeScript over the JS, failing on
missing modules, missing exports and undefined names), `test` (Vitest unit tests), `test:mcp` (the
Claude connector's tests, including an end-to-end OAuth run of the Worker), `build` (Vite)
and `e2e` (Playwright, against the build). Never push a commit that fails it.

The Claude connector (`workers/mcp`, see its README) has its own packages: run
`npm ci --prefix workers/mcp` once, or `npm run test:mcp` (part of verify) can't start.

Playwright needs Chromium. Install it once with `npx playwright install chromium` if you don't
have it. The `iphone-safari` project also runs every test as an iPhone in WebKit (Safari's
engine); `npm run e2e` installs WebKit and, on Linux as root, its system libraries the first time.
A manual cloud run uses Chromium only.

## CI cost rules

GitHub Actions minutes are limited, so the cloud only does what has to happen there.

1. Heavy checks (unit tests, E2E, builds you want to test) run locally with `npm run verify`.
   Don't use Actions to find failures.
2. Never re-run a failed workflow to see if it passes. Reproduce and fix it locally, then push once.
3. One push per logical change, not per edit.
4. Every workflow has: `concurrency` by ref with `cancel-in-progress: true`, `timeout-minutes` on
   every job (10 for deploys, 15 max for E2E), `paths-ignore` for docs and markdown, Linux runners only.
5. No tests or checks start by themselves on GitHub: nothing runs on pull requests. `ci.yml` only
   builds and deploys (Direct Upload, so Cloudflare doesn't build either). Don't add checks to it.
6. `e2e.yml` (unit + E2E in the cloud) runs only when started by hand.
7. Releases from `main` ship from the Mac mini ([docs/MINI_RELEASES.md](docs/MINI_RELEASES.md)).
   With the repository variable `MINI_RELEASES=on`, pushes to main use no Actions minutes.
8. If a workflow is failing for a known reason, disable it with a note instead of letting it burn
   minutes.

## Releases

Every change a person could notice bumps `version` in `package.json` and adds a matching entry at
the top of `src/data/changelog.js`; the unit tests fail if they differ. Short messages use
`notify()`, never a one-off toast. Details in [docs/RELEASES.md](docs/RELEASES.md).
