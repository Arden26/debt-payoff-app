# FinanceOS: notes for Claude

- Before every push: `npm run verify` (see CONTRIBUTING.md for the CI cost rules).

## Keep usage low

These override skill and plugin habits that would cost more than they save.

- Small or clear asks: just do them. Don't use the superpowers process skills (brainstorming,
  writing-plans, test-driven-development, subagent-driven-development, code review) or the design,
  engineering and data plugin skills unless Arden asks.
- Helpers (only these two, and only when they save work): `Explore` (Haiku) for broad searches,
  `hard-problem` (Opus) when a fix already failed once or a mistake would lose data.
- While working, run only the tests you touched (`npx vitest run <file>`,
  `npm run e2e -- <spec> --project=iphone`). Run the full `npm run verify` once, before the push.
- Don't read these whole (7k to 18k tokens each): `src/utils/freedom.js`, `src/context/financeState.js`,
  `src/utils/assistant.js`, `src/utils/brain.js`, `src/pulse/Pulse.jsx`, `src/aura/aura.css`,
  `src/pulse/pulse.css`. Find the lines first (`grep -n "^export" <file>`), then read only those.
- Cap long output (`| tail -40`, `grep -m 20`).

## iPhone checks (free, no real device needed)

`npm run e2e` (part of verify) runs every test three ways: iPhone in Chromium, desktop, and
`iphone-safari` = iPhone 13 in WebKit, Safari's own engine. The first run installs WebKit
(`scripts/ensure-webkit.mjs`). Every iPhone fix (sheets, keyboard, scrolling, focus, layout) must
pass `iphone-safari` before shipping; run just that with `npm run e2e:safari` while working.

- Simulate the iOS keyboard and stuck viewport like `e2e/keyboard.spec.js` does (fakeViewport,
  asHomeScreenApp, setViewportSize). WebKit has no on-screen keyboard and no home-screen mode, so
  say "checked in Safari's engine", never "checked on an iPhone".
- WebKit quirks: Safari doesn't focus a button you tap; no mouse wheel on a phone; a request cut
  off by `page.reload()` shows as a page error (wait for `networkidle` first).
- Cloud CI (`CI` set) skips WebKit to save Actions minutes.

## Releases (see docs/RELEASES.md)

For every change a person could notice (feature, improvement, fix, visual change):

1. Bump `version` in `package.json` (new feature: minor, 1.12.0 → 1.13.0; fixes and small
   tweaks: patch, 1.12.0 → 1.12.1). Several changes shipped together share one version.
2. Add an entry at the TOP of `src/data/changelog.js` with the same version, today's date, a short
   upbeat title and 1 to 4 items: item title max 28 characters, text one friendly sentence max
   110 characters, no jargon or internals, only what is live.
3. Run the tests (they fail if the versions differ or the notes are too long). Merge to main; the
   release job on Arden's Mac mini (docs/MINI_RELEASES.md) verifies, deploys and checks it's live.
   Open apps update themselves and show What's new once.

Purely internal changes (tests, refactors, docs) need no bump.

## Rules

- "How it works" (`src/data/guide.js`): a change to what a page does updates its section in the same release.

- No one-off toasts or banners: every short message goes through `notify()` (`src/lib/notify.js`).
  A problem caused by one specific control may stay inline next to that control.
- The service worker (`src/sw.js`) must never cache `/version.json`.
- Never hard-code the app version: use `APP_VERSION` from `src/lib/version.js`.
- The iPhone app (`ios/`, docs/IOS_APP.md) opens the live site. App-only behaviour goes behind `inApp()`
  (`src/lib/iosApp.js`); a change to `ios/` or Capacitor needs `scripts/ios-install.sh` on the Mac mini.
