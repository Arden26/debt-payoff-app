# Bank alert emails

Settings → Bank emails. The person connects an inbox; new alerts from known banks become
transactions, and the bank sync, Apple Pay taps and hand entries never count the same one twice
(`src/utils/walletTaps.js`, `src/utils/bankSync.js`).

- `server/mail/`: `imap.js` (read-only IMAP), `mime.js`, `alerts.js` (sender list and patterns),
  `read.js`, `store.js` (D1 `mail_links`, `mail_items`), `api.js` (behind `/api/mail`).
- Checked when the app opens, comes back to the front, and every 5 minutes while open. With the app
  closed, the reminders clock (`workers/reminders`) calls `/api/mail-run` every 5 minutes
  (`run.js`): new alerts wait in `mail_items`, and a push goes to devices with reminders on.
- `mail_links.stats` holds counts only (bank mails per sender, read, skipped and why, last alert
  time). Check it first when nothing shows up: `lately` empty means the bank isn't emailing.
- Apple Mail (iCloud), Gmail, Yahoo, AOL and Fastmail connect with an app password.
  Outlook/Hotmail would need a Microsoft app registration (not built).
- Secrets are sealed with `MAIL_TOKEN_KEY`, else `SIMPLEFIN_TOKEN_KEY`, else `SUPABASE_KEY`.
  Rotating that key means connecting again.
- A new bank: add its sender domain to `SENDERS` and a test with the alert's wording.

## "Continue with Google" (optional, once)

Apple offers no sign-in button for mail. Google does, after the owner registers the app:

1. In Google Cloud Console make a project, then enable the **Gmail API**.
2. Google Auth Platform → Branding and Audience: External, then **Publish app** (in Testing,
   sign-ins expire after 7 days). Data access: add `.../auth/gmail.readonly`.
3. Clients → Create client → Web application. Authorised redirect URI:
   `https://debt-payoff-app.pages.dev/api/mail`
4. Cloudflare → Pages → debt-payoff-app → Settings → Variables and secrets (Production):
   add `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET`, then redeploy.

Unverified, Google shows a warning screen (Advanced → Go to FinanceOS) and allows 100 users.
Past that it needs Google's verification and a yearly security assessment.
