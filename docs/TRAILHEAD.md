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
it (version, What's new and `src/data/guide.js`; nothing was announced while it was hidden). Client id: `financeos`. It works at one
address, `MAIN_ADDRESS` in `src/lib/trailhead.js`; register only its callback,
`https://financeos.spotterlink.app/api/auth/trailhead/callback`. At debt-payoff-app.pages.dev the app
shows a link there instead of the button.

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
- Trailhead sign-in stays in the same frame and window, never a new one (it must also work in the
  iPhone app). Someone signed in to Trailhead comes straight back. When Trailhead has to check them
  first, it takes the whole tab to its own sign-in, then reopens FinanceOS and repeats the same request.
  That works because state and the PKCE verifier are kept on the server behind a 30-minute cookie, never
  in the page.
- `public/trailhead-embed.js` is an exact copy of Trailhead's helper (version 3). It stops at once unless
  the app is in a frame; there it sends Trailhead our `theme-color` (nothing else, and to Trailhead's
  address only), keeps our page history apart and keeps the box being typed in on screen. It's a copy, not
  a link, so a change at Trailhead can't run here unread: read a new version, copy it in, then update
  the checksum in `e2e/embedded.spec.js`. `applyTheme` keeps `theme-color` equal to the page background.

## Rules

- Accounts are joined by Trailhead's permanent `sub`. A matching email never joins anything.
- Trailhead doesn't get anyone past "Who can join" (`server/signupAccess.js`), even when it says
  `app_access: allowed`. `invite_required` and `ask` allow existing accounts only; `blocked` is refused.
- An ordinary trip only proves "this browser is signed in to Trailhead". Connecting needs the FinanceOS password; combining also needs the other account's password or
  recovery code, so an unlocked phone isn't enough to take over someone's data.
- An account made with Trailhead has no password (`users.pw` is `trailhead$<sub>`). It gets a
  recovery code, which also sets its first password.

## Forgot password

`/api/auth/trailhead/start?for=reset` sends `prompt=login`. The person may choose a new password only when
the ID token's `auth_time` is not before we asked, its nonce is ours, and its `sub` is connected to an
account. `auth_time` is the last time Trailhead checked the person by any of its ways: password, Face ID or
passkey, recovery key, or a password chosen through an emailed link. It doesn't say which, so never
promise a typed password. Any of them proves control of the Trailhead account now, which is enough here
(decided Dec 27 2026). So whoever controls that Trailhead, or its email, can get into the connected account.

Then every session, remembered device and reset link ends, and the recovery code is replaced.
Ten refusals in 15 minutes lock it. "Not connected" and "the owner's account" give the same answer.

**Never for the owner's account:** it can reset everyone else's password, so a stolen Trailhead password
would otherwise become a lasting takeover. The owner uses the recovery code. For the same reason the
owner's one-tap sign-in works only in a browser that has signed in with the password before, and the
admin panel makes no reset link for the owner's own account.

A trip to Trailhead may take 30 minutes (finding a recovery key takes time; Trailhead asks for 20 at
least). The state is random, works once, and only in the browser that started, so the longer wait gives an
attacker nothing to reuse. Choosing the new password afterwards still has 10 minutes.

**Two kinds of code.** Trailhead's *recovery key* is only ever typed at Trailhead. Our *recovery code* stays
for everyone, connected or not: it works when Trailhead is down, lost or taken over, it's the owner's only
way back, and it proves an account made with Trailhead when setting a first password or combining. Where
both could be meant, ours is called the "FinanceOS recovery code".

Every password change or reset also drops the steps under way for that account (`endSteps`).

## Combining two accounts

Two ways in: connecting a Trailhead that already opens another account, or "I have another account" in
Settings (both accounts' own passwords, no Trailhead involved). Two accounts that each have their own
Trailhead can't be combined until one is disconnected.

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
