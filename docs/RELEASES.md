# Releases, What's new and live updates

After every release, people who already use FinanceOS see a small notice, **"New in 1.12.0 ·
<release title>"**, with a **See** button that opens a full-screen **What's New** sheet. Apps
left open for days (home-screen apps) pick up new versions by themselves. Every short message in
the app goes through one notice system, so they all look and behave the same.

## Release process (every change a person could notice)

1. Bump `version` in `package.json`: a new feature is a minor bump (1.11.0 → 1.12.0); fixes and
   small tweaks are a patch (1.12.0 → 1.12.1). Several changes shipped together share one version.
2. Add an entry at the **top** of `src/data/changelog.js` with the same version, today's date, a
   short upbeat title and 1 to 4 items (writing rules below).
3. Run `npm run verify`. The unit tests fail if the versions differ or the notes are too long.
   Merge to main: the Mac mini release job ([MINI_RELEASES.md](MINI_RELEASES.md)) verifies it
   again, deploys it and checks it's live. Open apps update themselves and show What's new once.

Purely internal changes (tests, refactors, docs) need no bump.

**Writing rules:** release title a few words; item `title` max 28 characters; item `text` one
friendly sentence a non-technical person gets excited about, max 110 characters; an `icon` from
`CHANGE_ICONS`. No jargon, file names or internals. Only list what is live in that version.

## Where each piece lives

| Part | Where |
| --- | --- |
| Release notes (single source of truth) | `src/data/changelog.js`: `CHANGELOG` (newest first), `LATEST` |
| Version + build id | `vite.config.js` reads `package.json` and defines `__APP_VERSION__` / `__BUILD_ID__` (`${version}-${Date.now().toString(36)}`); the app imports `APP_VERSION` / `BUILD_ID` from `src/lib/version.js`. Never hard-code the version. |
| Release-rule tests | `src/utils/__tests__/changelog.test.js`, `version.test.js` (compareVersions, start-up decision), `notify.test.js` |
| Notices | `src/lib/notify.js` (store: `notify`, `dismissNotice`, `subscribeNotices`, `currentNotices`) and `src/components/ux/Notices.jsx` + `notices.css` (renderer, mounted once in `App.jsx`) |
| What's new trigger + sheet | `src/components/WhatsNew/WhatsNew.jsx` (`WhatsNewOnUpdate`, `openWhatsNew(since)`, Settings row `WhatsNewButton`), `whatsnew.css`; seen-version logic in `src/lib/version.js` |
| Live updates | `src/lib/updates.js` (started from `main.jsx`, production only), `src/sw.js` (service worker), `/version.json` written by `vite.config.js` |

## Notices: use `notify()`, never a one-off toast or banner

```js
notify({ id?, title, text?, tone?: 'done' | 'info' | 'error', icon?, action?: { label, onClick }, onTap?, onClose?, duration? })
```

- Same `id` = same notice, replaced in place with its timer restarted (`'undo'`, `'sync'`,
  `'paycheck'`, `'update'`, `'whats-new'`).
- At most 2 on screen; a new one pushes the oldest out (its `onClose` runs). `onClose` runs exactly
  once however it goes (timeout, swipe, button, pushed out, `dismissNotice`).
- Default duration 5000 ms with an action, 4500 ms with a second line or the error tone, 2200 ms
  otherwise; `duration: 0` stays until dismissed.
- Drawn at the bottom, just above the tab bar (measured from each style's `nav[aria-label="Pages"]`,
  so it works in Aura and Pulse), 24px from the bottom on a computer, centred past
  the sidebar. Never at the top. Solid card in the style's sheet colours (`--ad-*`), countdown
  ring around the icon, swipe down to dismiss (the timer pauses while a finger is on it).
- A problem caused by one specific control may stay inline next to that control.

## What's new

- The last version the person saw notes for is in `localStorage['financeos-seen-version']`.
- On start (once the data has loaded): a brand-new account (no data yet) just marks the current
  version seen. Otherwise seen = stored value, else the version matching the old synced
  `settings.lastSeenRelease` id, else `'1.0.0'`. If the current version is newer, after ~900 ms
  it marks the version seen and shows the notice (8 s, See / tap opens the sheet with `since`).
- Never on top of "Update ready"; it waits until that notice has gone.
- The sheet features every release newer than `since` (at most 6 items), or just the latest from
  Settings → What's new, with Earlier updates below.

## Live updates

- Every build writes `/version.json = { version, build }`. `public/_headers` serves it `no-store`,
  and **the service worker must never cache `/version.json`**.
- `src/sw.js` gets the build id stamped in (the `'BUILD_ID'` placeholder), so every deploy is a new
  worker with a fresh cache named after the build; old caches are deleted on activate;
  `skipWaiting` + `clients.claim`. Page loads are network first (the cached app after ~3 s or
  offline), hashed `/assets/` cache first, `/api/` never cached.
- `updates.js` checks `/version.json` when the app comes back to the foreground (forced after
  30 s away), when the connection returns, every 10 minutes while visible, ~4 s after start and
  when the service worker changes. A different build = update available.
- It applies the update (save the route, fade out, reload) when the app goes to the background,
  or right away when it comes back to the foreground, but never while a field has focus or a
  sheet is open. While someone is using the app it shows "Update ready" with an Update button
  (dismissed = not shown again this session). A failed lazy chunk (`vite:preloadError`) reloads too.
- Loop guard: the target build id is written to sessionStorage before reloading; if the server
  still reports that build afterwards, it is ignored.
