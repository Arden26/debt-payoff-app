# FinanceOS MCP server (agent apps: Claude, Claude Duet, Muse)

Lets an agent app see what bills are due, open their pay links and mark them paid, and read and edit **your own** FinanceOS data: cash income and expenses, categories, and
money owed between you and friends.

## Connecting (Settings → Agent apps in FinanceOS)

- **Connect Claude** opens Claude's own Add connector window, already filled in
  ([install link](https://claude.com/docs/connectors/building/directory-vs-custom)): Add, Connect,
  Allow. Claude always asks for Add and Connect itself; a link can't skip them. Connected apps in
  Claude also work in Claude Duet.
- **Connect Muse** copies a ready message and opens Muse, which has no such link: paste, send, Allow.
- ChatGPT takes custom servers only on Business, Enterprise and Edu (web), so it has no button.
  "Copy link for another app" gives the server URL below.

The Allow page knows who you are without a password: the app puts a one-time, ten-minute ticket on
the button's link, `/start` swaps it for a 15-minute cookie on this host, and Allow uses that up
(`server/connector.js`). It only works when access goes to a known agent app
(`src/apps.js`). Claude often opens the Allow page in a browser without that cookie (its own on
iPhone, another one on a Mac). Then `/authorize` sends it through the app's `/api/auth/connect`:
signed in there means straight back to one Allow; otherwise it signs in on the app's own address,
where the phone offers the saved password. Unknown apps get the password form here.

The attendance app (`OWN_HOSTS` in `src/apps.js`) connects from its own School payments card and
counts as known, so it gets the same one Allow.

The Allow and sign-in pages are `server/connectPage.js`. Allow is the only button in its form (the
keyboard's Go key presses a form's first button, which used to be Deny), and a form sends once.

FinanceOS never pays anything. The agent opens the pay link in its own browser, signed in
with the login the person saved in the agent app (never in FinanceOS) or the app's own sign-in form.
The server instructions tell it to stop if the bill is already paid or on autopay, to ask before the
final pay button, and to call `mark_bill_paid` only once the page confirms, and then always. "Pay for me" opens
Claude Duet's one thread by default, because a Claude chat can't delete itself; Settings can switch
it to a new Claude chat with the message typed in.

**Missed payments.** A bill that's behind comes back from `list_bills` with
`missed: { count, total, each, months: [{ month, due_date }] }`, the same months Recurring shows.
`paid_months` lists the months known to be paid; a month in neither is unknown.
`mark_bill_paid` with one of those `due_date`s settles that month and leaves the upcoming bill due.
For a month from before that's in neither, add `older_month: true`: it's logged for that month only.
`add_transaction` can't say which month it was for, so near a due date it counts as the upcoming bill.

**Server URL**:

```
https://financeos-mcp.spotterlink.app/mcp
```

A separate Cloudflare Worker (`financeos-mcp`), next to the Pages app. It reads and writes the
same data as the app: the account's money data through the app's own `/api/load` and `/api/save`
(a one-minute token for that one account, in the shared D1), and the `users` table in D1.

## How auth works

1. Claude registers itself (OAuth dynamic client registration, `/register`) and opens
   `/authorize` with a PKCE challenge.
2. You sign in on that page with your FinanceOS email or username and password. The check is the
   app's own (`checkLogin` in `server/auth.js`): same password hashes, same lockout after 10 wrong
   tries in 15 minutes.
3. **Allowlist:** only user ids listed in `MCP_ALLOWED_USER_IDS` can finish. Any other FinanceOS
   account is refused before a grant or code exists. The list is checked again on every MCP
   request, and a token whose account was taken off the list is refused and its grants revoked.
4. Claude swaps the code (plus its PKCE verifier) at `/token` for an **access token (8 hours)**
   and a **refresh token** (rotates on every use; the connection expires after 30 days unused or
   90 days at most). Tokens are stored only as hashes (`@cloudflare/workers-oauth-provider`, KV
   namespace `financeos-mcp-oauth`), and every token is bound to the `/mcp` URL.
5. On each tool call the user id comes **only** from the verified token. The Worker looks up that
   account's data space in D1 (`users.session_id`) and every Supabase request filters by it.
   No tool takes a user, account or owner; inputs are strict, so such a field is rejected. An id
   from someone else's data is answered with "Not found".

Writes go through the app's own reducer (`src/context/financeState.js`), so a debt payment comes
off its debt exactly as in the app. A write only saves if the row still holds the copy it read
(`data.updatedAt`, the same rule as the app's saves), so changes from your phone are never
overwritten. The first change each day backs up the previous data (Settings → Backups), and every
write adds a row to `mcp_audit` in D1 (tool, record id, before, after, time, `source = 'mcp'`).
Deleting a transaction is a soft delete: it moves to `deletedTransactions` with `deletedAt`, and
`restore_transaction` brings it back. Logs never include tokens, passwords or request bodies.

## Tools

| Tool | Kind |
| --- | --- |
| `list_transactions(start_date?, end_date?, type?, category?, query?, limit?, offset?, include_deleted?)` | read |
| `get_summary(start_date, end_date)`: totals by type and category, net cash flow | read |
| `list_bills(days?, query?, today?)`: bills and debt payments due, with their pay links | read |
| `mark_bill_paid(bill_id, due_date, amount, paid_on, confirmation?)`: once per due date | write |
| `list_debts(status?)`: friend debts, direction, balance, history | read |
| `list_categories()` | read |
| `add_transaction(date, amount, type, category, description, notes?, payment_method = "cash", idempotency_key?)` | write |
| `update_transaction(id, …fields)` | write, destructive |
| `delete_transaction(id)`: soft delete | write, destructive |
| `restore_transaction(id)` | write |
| `add_debt(person, direction, amount, date, note?, idempotency_key?)` | write |
| `update_debt(debt_id, …fields)` | write, destructive |
| `record_debt_payment(debt_id, amount, date, note?, idempotency_key?)` | write |

Friend debts are a new `friendDebts` list in the app data, kept apart from cards and loans so
money owed *to* you never counts in the payoff plan.

## How to revoke access

- **One app:** FinanceOS → Settings → Agent apps → Disconnect. Its next request is refused.
- **All of them:** open <https://financeos-mcp.spotterlink.app/connections>, sign in, press
  *Disconnect all*. Every grant, access token and refresh token for your account stops working
  at once.
- Removing the connector in Claude also stops it from being used.
- Taking your id off `MCP_ALLOWED_USER_IDS` (below) shuts the door for good: requests are
  refused and grants revoked on the next call, and you can't reconnect.

## Add or remove allowed users

`MCP_ALLOWED_USER_IDS` is a Worker secret: user ids from D1 `users.id`, separated by commas.

```sh
cd workers/mcp
npx wrangler secret put MCP_ALLOWED_USER_IDS   # paste e.g. d61aaef4-…,another-id
```

Or in the Cloudflare dashboard: Workers & Pages → `financeos-mcp` → Settings → Variables and
Secrets. To find an id: `npx wrangler d1 execute financeos-db --remote --command "SELECT id, email FROM users"`.
An empty list lets nobody in.

## Secrets and settings

| Name | What | Set with |
| --- | --- | --- |
| `MCP_ALLOWED_USER_IDS` | Who may connect (above) | `wrangler secret put` |
| `APP_URL` | The app, whose load and save this Worker uses | – (`wrangler.toml`) |
| `SUPABASE_URL` | Optional: go straight to Supabase instead. Same value as the Pages app | `wrangler secret put` |
| `SUPABASE_KEY` | With `SUPABASE_URL`: same value as the Pages app (server key) | `wrangler secret put` |
| `SUPABASE_ANON_KEY`, `SUPABASE_JWT_SECRET` | Optional, for row-level security (below). When both are set, `SUPABASE_KEY` isn't used | `wrangler secret put` |
| `MCP_RESOURCE` | The `/mcp` URL, in `wrangler.toml` | – |
| `MCP_ACCESS_TOKEN_TTL` | Optional, seconds (default 28800, minimum 60) | var |

Bindings (in `wrangler.toml`): `OAUTH_KV` (KV `financeos-mcp-oauth`), `USAGE_DB` (D1 `financeos-db`).

## Row-level security (second layer)

The app reads Supabase with its server key, which row-level security doesn't apply to. To make the
database itself stop this Worker from reaching any other row, run this in Supabase's SQL editor,
then set `SUPABASE_ANON_KEY` (the project's anon/publishable key) and `SUPABASE_JWT_SECRET`
(Project settings → API → JWT secret, the legacy HS256 secret) on the Worker:

```sql
alter table public.sessions enable row level security;
-- The app's server key bypasses RLS, so the app keeps working. Anonymous access gets nothing.
create policy mcp_own_row on public.sessions
  for all to authenticated
  using (session_id = (auth.jwt() ->> 'session_id'))
  with check (session_id = (auth.jwt() ->> 'session_id'));
grant select, insert, update on public.sessions to authenticated;
```

With those set, each request carries a 60-second token naming only your row (`src/supabaseJwt.js`).

## Develop, test, deploy

```sh
npm ci --prefix workers/mcp         # once
npm run test:mcp                    # from the repo root; also part of npm run verify
cd workers/mcp && npx wrangler deploy
```

`test:mcp` runs the tool logic tests and an end-to-end test that starts this Worker locally
(workerd, local D1 and KV) against a stand-in for Supabase: dynamic registration, PKCE, sign-in,
the allowlist, missing/invalid/expired tokens, refresh, revoking, a second account's data never
returned or changed (also with its real ids), and every tool.
