# Trailhead Connect

Trailhead (https://trailhead.spotterlink.app) is Arden's app hub. People can use it to sign in here
with one tap (the button says "Sign in with Trailhead"), next to FinanceOS's own login, which always stays.

## Switching it on

Two secrets on the Cloudflare Pages project `debt-payoff-app`, Production:

| Secret | For |
| --- | --- |
| `TRAILHEAD_CLIENT_SECRET` | Signing in. Until it exists the button, the Settings row and every step are hidden. |
| `TRAILHEAD_STATUS_TOKEN` | Telling Trailhead who can join, when that changes. Optional. |

A new secret works from the next release, so save it first, then ship the release that announces
it (version, What's new and `src/data/guide.js`; nothing was announced while it was hidden). Client id: `financeos`. Registered callbacks:
`https://debt-payoff-app.pages.dev/api/auth/trailhead/callback` and
`https://financeos.spotterlink.app/api/auth/trailhead/callback`. Other addresses (previews) never show it.

The one-time "Trailhead Connect" note is separate: Admin → People → **Tell people about Trailhead Connect**.
Keep it off until Trailhead can email the public.

## Shown inside Trailhead

Trailhead may show the app in a frame (Arden, Dec 27 2026): exactly `https://trailhead.spotterlink.app`,
and only `https://financeos.spotterlink.app`. The pages.dev address, previews and every other site stay
refused. The rule is the last block of `public/_headers`; `e2e/embedded.spec.js` checks it in Chromium
and in Safari's engine.

- Both sites are under `spotterlink.app`, so the sign-in cookie works in the frame as it is
  (`SameSite=Lax`). Don't loosen it, and don't move either app to another domain without rethinking this.
- In a frame (`src/lib/embedded.js`) the admin panel, account security, connections, reminders and
  backup are links that open their own tab, so nobody can borrow a tap on them. Put `OpenOutside` in
  front of anything new of that kind, and anything that sends the page to a site that refuses frames.
- Trailhead's own sign-in page refuses frames, so "Sign in with Trailhead" opens a tab too.

## Rules

- Accounts are joined by Trailhead's permanent `sub`. A matching email never joins anything.
- Trailhead doesn't get anyone past "Who can join" (`server/signupAccess.js`), even when it says
  `app_access: allowed`. `invite_required` and `ask` allow existing accounts only; `blocked` is refused.
- Trailhead can't ask for its password again, so it only proves "this browser is signed in there".
  Connecting needs the FinanceOS password; combining also needs the other account's password or
  recovery code, so an unlocked phone isn't enough to take over someone's data.
- An account made with Trailhead has no password (`users.pw` is `trailhead$<sub>`). It gets a
  recovery code, which also sets its first password.

## Combining two accounts

Use Trailhead Connect from an account when that Trailhead already opens another one. The person proves
the other account, picks which to keep (the owner's always stays), sees the result and each likely
duplicate, and confirms.

- Rules for what's the same thing: `src/utils/accountMerge.js`. Only items from different accounts
  are compared, one to one. Same bank transaction: joined. All details equal: joined, can be turned
  off. Only some equal: both kept, can be turned on.
- Bank connections, reminders, bank emails and Apple Pay taps don't move.
- `server/accountMerge.js` copies both sides to D1 first, writes only over the exact copy that was
  shown, and never writes to the closed account's own data. Undo works for 30 days and puts both
  back as they were (what was added since is in Backups). Then the closed account is deleted.
- Never try it on a real account: `src/utils/__tests__/trailhead.test.js` runs the real handlers.
