# Apple Pay taps

Every Apple Pay tap on the iPhone is logged in FinanceOS by itself, and counted once when the same
charge later arrives from bank sync.

## How it works

1. **Settings → Apple Pay taps → Set it up** makes a tap key (`POST /api/wallet {action:'key'}`),
   copies it, and shows two steps.
2. **Add FinanceOS Tap**: the signed shortcut file (`/shortcuts/FinanceOS-Tap.shortcut`). Adding it
   asks one question, the key (an import question), so it's stored only in the shortcut.
3. **The automation**: Shortcuts → Automation → + → Transaction → cards → Run Immediately →
   FinanceOS Tap. Apple doesn't let a website or app create automations, so this is the one step
   the person does by hand.
4. Each tap, iOS runs the shortcut with the Wallet transaction as input. It POSTs `amount`,
   `merchant`, `card` (the transaction's Amount, Merchant, Card or Pass) and `raw` (the whole input
   as text, a fallback) to `/api/wallet-tap` with `Authorization: Bearer <key>`. No cookie: the
   middleware lets that one path through, and the key can only add taps.
5. Taps wait in D1 `wallet_taps`. When the app opens or comes back to the front
   (`hooks/useWalletTaps.js`), it adds them as expenses (`source: 'wallet'`, `walletTapId`) and
   claims them.

## Counted once

- Tap first (usual): bank sync's manual match (`src/utils/bankSync.js`) prefers a wallet tap and
  takes the bank's amount (a tip up to 30% more at the same merchant still matches). Pending →
  settled keeps the same entry.
- Bank first: the tap only marks that bank line (`walletTapId`).
- Two devices adding the same tap before either claims it: `syncMerge.js` keeps one.

## The shortcut file

`scripts/shortcut/tapShortcut.mjs` builds the plist. iPhones only open signed shortcuts and only
macOS can sign, so the Mac mini release (`scripts/mini/release.mjs`) runs
`node scripts/shortcut/sign.mjs dist` (`shortcuts sign --mode anyone`) before upload. If signing
isn't possible the file is missing and Settings shows build-it-yourself steps instead.

## Debugging

`wallet_keys.last_used` / `last_raw`: when the shortcut ran without a usable amount, `last_raw`
holds what it sent (300 chars), and Settings says the shortcut ran. Apple's Transaction trigger is
known to sometimes pass blank Merchant/Amount, run late, or fire for declined payments.
