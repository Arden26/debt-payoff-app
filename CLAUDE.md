# FinanceOS: notes for Claude

- Before every push: `npm run verify` (see CONTRIBUTING.md for the CI cost rules).

## Releases (see docs/RELEASES.md)

For every change a person could notice (feature, improvement, fix, visual change):

1. Bump `version` in `package.json` (new feature: minor, 1.12.0 → 1.13.0; fixes and small
   tweaks: patch, 1.12.0 → 1.12.1). Several changes shipped together share one version.
2. Add an entry at the TOP of `src/data/changelog.js` with the same version, today's date, a short
   upbeat title and 1 to 4 items: item title max 28 characters, text one friendly sentence max
   110 characters, no jargon or internals, only what is live.
3. Run the tests (they fail if the versions differ or the notes are too long). Deploy; open apps
   update themselves and show What's new once.

Purely internal changes (tests, refactors, docs) need no bump.

## Rules

- No one-off toasts or banners: every short message goes through `notify()` (`src/lib/notify.js`).
  A problem caused by one specific control may stay inline next to that control.
- The service worker (`src/sw.js`) must never cache `/version.json`.
- Never hard-code the app version: use `APP_VERSION` from `src/lib/version.js`.
