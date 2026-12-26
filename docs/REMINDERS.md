# Reminders when the app is closed (Web Push)

Bills, subscriptions, debt payments, promo rates ending, savings deadlines and paydays reach the
phone even when FinanceOS is closed. On iPhone this needs the app added to the Home Screen and
iOS 16.4 or later (Apple only allows web push for Home Screen apps).

## How it works

```
Settings → Reminders on ──► src/lib/push.js ──► POST /api/push (subscribe, with time zone)
                                                     │  D1 push_subscriptions
workers/reminders (alarm every :00/:30) ──► POST /api/reminders-run (Bearer REMINDERS_CRON_SECRET)
   └─ server/push.js runReminders: for each account with a device
        load the synced data (Supabase sessions row) → remindersToPush (src/utils/pushReminders.js)
        → encrypt + VAPID-sign (server/webpush.js) → Apple / Google / Mozilla push service
        → D1 push_sent (never twice)
src/sw.js 'push' → notification; tap → opens the right page
```

- **What and when** (`src/utils/pushReminders.js`): the same list as the app's own reminders
  (`getUpcomingReminders`) plus Remind me / Just show it paydays. Each thing is sent once when it
  enters the "Remind me N days before" window and once more on the day. Only from the chosen hour
  (Settings → Send them at, default 9 AM, `settings.reminderHour`) to 9 PM in the time zone of
  the account's newest device. Three or more at once become one notification.
- **One switch:** `settings.notificationsEnabled` is synced, so turning reminders off anywhere stops
  the server ones too. A device with server reminders doesn't show the app's own bill reminders
  (`pushActiveHere()` in `useReminders.js`); same `tag`s, so a phone never shows both anyway.
- **Devices:** each device's subscription is in D1 `push_subscriptions` (max 10 per account). A
  device the push service says is gone (404/410), or that fails 8 runs in a row, is dropped. On
  app open the app re-sends its subscription once a day (time zone changes when travelling). Sign
  out stops it on that device; deleting the account deletes its devices and sent log.
- **Privacy:** messages are encrypted for the device (RFC 8291); the push service only sees
  ciphertext. They do contain bill names and amounts, which the phone shows on the lock screen.
  Logs only hold counts.

## The clock

Pages can't run on a schedule, and the Cloudflare account is on the Workers free plan, whose 5
cron triggers are all used by other projects. So `workers/reminders` keeps time with a Durable
Object alarm: `Clock.alarm()` does one run and sets the next alarm (the next :00 or :30). Alarms
survive deploys and restarts. The Pages project reaches the Worker only through its `REMINDERS`
service binding (wrangler.toml, all three blocks); every time a device signs up
(`POST /api/push` subscribe, and the app re-sends that once a day) it calls it, which sets an alarm
if none is set. The Worker has no public URL. On Workers Paid a plain cron trigger would do the same.

## Secrets

| Where | Name | What |
| --- | --- | --- |
| Pages (production, preview) | `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY` | P-256 key pair, base64url. Make one with `generateVapidKeys()` in `server/webpush.js`. Changing it makes every device sign up again on next open. |
| Pages (production) | `REMINDERS_CRON_SECRET` | 32+ random characters; without it `/api/reminders-run` refuses everything |
| Pages (optional) | `VAPID_SUBJECT` | `mailto:` or `https:` contact for push services (default: the app URL) |
| Worker `financeos-reminders` | `REMINDERS_CRON_SECRET` | the same value as Pages |

First deploy (Dec 19 2026) was made through the Cloudflare API, with the secret created inside
that call and set on both sides, so nobody has seen it. To rotate: set a new value on both.

Deploy: `ci.yml` job `deploy-reminders` deploys `workers/reminders` from main when it changes
(or `cd workers/reminders && npx wrangler deploy`). Logs: Cloudflare → Workers →
financeos-reminders → Logs (`reminders run 200 {"accounts":1,...}`).

## Testing

- Unit: `src/utils/__tests__/webpush.test.js` (matches RFC 8291's worked example byte for byte,
  VAPID signature verifies), `pushReminders.test.js` (timing, once-only, paydays, grouping, the run
  on SQLite, API and secret).
- Real device: Settings → Reminders → **Send a test**.

## Free-plan safeguards

- A run only downloads an account's data from Supabase when it changed (copy kept in D1 `push_cache`).
- The 12:00 UTC run makes one small Supabase query, so the free project is never paused.
- `server/supabaseUse.js` counts traffic: the owner is told at 70%, and at 90% reminders use their
  copy instead of fetching. Loading and saving are never stopped.
