# FinanceOS MCP server (Claude connector)

Lets Claude read and edit **your own** FinanceOS data: cash income and expenses, categories, and
money owed between you and friends.

**Server URL** (Claude → Settings → Connectors → Add custom connector):

```
https://financeos-mcp.spotterlink.app/mcp
```

A separate Cloudflare Worker (`financeos-mcp`), next to the Pages app. It reads and writes the
same data as the app: the account's Supabase `sessions` row, and the `users` table in D1.

## How auth works

1. Claude registers itself (OAuth dynamic client registration, `/register`) and opens
   `/authorize` with a PKCE challenge.
2. You sign in on that page with your FinanceOS email or username and password. The check is the
   app's own (`checkLogin` in `server/auth.js`): same password hashes, same lockout after 10 wrong
   tries in 15 minutes.
3. **Allowlist:** only user ids listed in `MCP_ALLOWED_USER_IDS` can finish. Any other FinanceOS
   account is refused before a grant or code exists. The list is checked again on every MCP
   request, and a token whose account was taken off the list is refused and its grants revoked.
4. Claude swaps the code (plus its PKCE verifier) at `/token` for an **access token (15 minutes)**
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

- **Fastest:** open <https://financeos-mcp.spotterlink.app/connections>, sign in, press
  *Disconnect Claude*. Every grant, access token and refresh token for your account stops working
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
| `SUPABASE_URL` | Same value as the Pages app | `wrangler secret put` |
| `SUPABASE_KEY` | Same value as the Pages app (server key) | `wrangler secret put` |
| `SUPABASE_ANON_KEY`, `SUPABASE_JWT_SECRET` | Optional, for row-level security (below). When both are set, `SUPABASE_KEY` isn't used | `wrangler secret put` |
| `MCP_RESOURCE` | The `/mcp` URL, in `wrangler.toml` | – |
| `MCP_ACCESS_TOKEN_TTL` | Optional, seconds (default 900, minimum 60) | var |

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
