# The screen by the door

FinanceOS sends the owner's upcoming bills to the receiver run by Arden's Dashboard project.
Owner account only. Arden approved turning it on (Dec 29 2026) once both sides are ready.

## Turning it on or off

On since Dec 29 2026: `DOOR_SCREEN_URL` under `[env.production.vars]` in `wrangler.toml`. Remove it
and release to stop. The receiver's last answer is in `door_screen.last_status`, the last success in
`sent_at`. The `global_fetch_strictly_public` flag is what lets the request reach a Worker of the
same Cloudflare account.

## Sign-in

FinanceOS makes a random secret on its first reminders run and keeps it in D1 `door_screen`.
The receiver gets only its SHA-256 (column `secret_hash`; never select `secret`). Each request is:

    POST <DOOR_SCREEN_URL>
    Authorization: Bearer <secret>      (64 hex characters)
    Content-Type: application/json

The receiver hashes the Bearer value (SHA-256 of the 64-character string, as text) and compares it
with the hash it was given. Answer 2xx; anything else is retried within 30 minutes. Redirects are
not followed.

## When

After a save that changes the report, and checked every 30 minutes. Sent at least once a day.
Keep the request with the newest `generated_at`.

## Body (made-up example)

```json
{
  "version": 1,
  "source": "financeos",
  "generated_at": "2027-03-01T16:00:00.000Z",
  "date": "2027-03-01",
  "through": "2027-03-15",
  "timezone": "America/Los_Angeles",
  "currency": "USD",
  "data_updated_at": "2027-03-01T15:42:10.000Z",
  "items": [
    { "name": "Water", "due_date": "2027-02-27", "amount": 40, "kind": "bill", "status": "overdue", "autopay": null },
    { "name": "Streaming", "due_date": "2027-03-04", "amount": 12.5, "kind": "subscription", "status": "paid", "autopay": null },
    { "name": "Example Card", "due_date": "2027-03-10", "amount": 55, "kind": "debt", "status": "due", "autopay": null }
  ],
  "total_due": 95,
  "total_paid": 12.5,
  "total": 107.5
}
```

- `kind`: `bill`, `subscription` or `debt`. `status`: `due`, `overdue` or `paid`.
- `items` covers `date` through `through`, plus anything overdue. A debt paid by a recurring bill
  appears once, as that bill.
- `autopay` is always `null`: the app has no autopay setting yet.
- Payments arriving from a bank show as paid once the app has synced them.
- Debts on a weekly, yearly or pay-in-4 schedule and paid early drop off instead of showing `paid`.
- Bodies stay under 8 KB. If rows don't fit, paid and furthest-off ones are left out, the totals still
  count them, and `items_omitted` (only then) says how many.
- The receiver: `https://nexus-dashboard.bbahmed133-d69.workers.dev/door/api/feeds/financeos`. It
  answers 503 until the hash is registered.
- Numbers of 4 or more digits, links and emails are removed from names.
