/**
 * "What's new" — every update to the app, newest first.
 *
 * To announce an update, add an entry at the top with a new unique `id`. Everyone sees it once,
 * the next time they open the app (the last one seen is stored with their synced data).
 * Keep it in plain words: what changed for the person using the app, not how it was built.
 */
export const CHANGELOG = [
  {
    id: '2026-12-19-sheets-stay-put',
    date: '2026-12-19',
    title: 'Sheets stay where they belong on iPhone',
    items: [
      'After typing, a sheet (like editing a recurring payment) could show as a strip at the top of the screen with nothing under it, until you switched apps and came back. Sheets now keep their full size and place whatever the iPhone reports after the keyboard closes, and the app puts the screen right by itself.',
      'While you type, the last field of a sheet (like Notes) can be scrolled clear of the iPhone’s little arrows-and-tick bar above the keyboard.',
    ],
  },
  {
    id: '2026-12-19-coming-in',
    date: '2026-12-19',
    title: 'Paydays your way, and money you’re expecting',
    items: [
      'New page under More: Money coming in. Your paydays and money you’re expecting, in one place.',
      'For each payday, choose what happens: Log it for me (added as income on payday), Remind me (Today asks you to log what you got), or Just show it (the date and a rough amount, for planning, and you log the money when you have it).',
      'Pay that changes each time is fine: tick “The amount changes each time” and the app uses about what you usually get, from the pay you log.',
      'Add money you know is coming that isn’t a paycheck, like a tax refund or money a friend owes you, with a date or without one. It isn’t counted until it comes in, but you see what it would change and where it would help most. When a deposit looks like it, the app asks.',
    ],
  },
  {
    id: '2026-12-19-day-popup',
    date: '2026-12-19',
    title: 'Tap a day on the month calendar',
    items: [
      'On Today, tap any day or yellow dot on the month calendar to see what’s due that day and what went out, in a small card right above it. Slide your finger across to move day by day.',
    ],
  },
  {
    id: '2026-12-18-bill-many-debts',
    date: '2026-12-18',
    title: 'One bill can pay several debts, and bank payments get checked',
    items: [
      'A bill on Recurring can now pay more than one debt, like one Klarna payment for three plans. Pick them under “Pays which debts?” and the amount becomes what their payments add up to. It stays in sync when a debt’s minimum changes or one is paid off, whichever side you linked it from.',
      'Each payment is split across those debts, the bill shows what they still owe in total, and each debt shows its part.',
      'When your bank shows a bill at a different amount, the app checks your past payments first: a bill that always varies, a new price, or plans charged separately. Only when it can’t tell does it ask you: it’s right, update the bill, or not this bill.',
    ],
  },
  {
    id: '2026-12-18-autofill',
    date: '2026-12-18',
    title: 'Adding a transaction fills itself in',
    items: [
      'Start typing a bill or a debt, like “spot” or “chase”, and tap the suggestion: the name, amount, category and the bill or debt it paid are filled in for you.',
      'No name yet? Type the amount and a bill with that exact amount is suggested. Change anything after, or tap Undo link.',
    ],
  },
  {
    id: '2026-12-18-recurring-links',
    date: '2026-12-18',
    title: 'Recurring, Debt and Activity now agree',
    items: [
      'A bill on Recurring can now pay a debt: pick it under “Pays a debt?”, or pick the bill under “Paid by a recurring payment?” on the debt. Ticking it paid comes off the debt, and Today counts it once instead of twice.',
      'A payment that shows up in Activity, from your bank or typed in, now marks its bill paid on Recurring, so bills you already paid stop showing as due or missed.',
      'Ticking a bill and then seeing the same payment from your bank counts once. Edit a payment to say which bill it was, or that it was a one-off.',
    ],
  },
  {
    id: '2026-12-12-bank-sync',
    date: '2026-12-12',
    title: 'Bank syncing tells you when it stops',
    items: [
      'If a bank quietly stops sending new transactions, Settings → Banks now says so and shows a Reconnect button, instead of looking fine.',
      'New: connect your banks through SimpleFIN Bridge, a flat $15 a year for up to 25 banks with no per-bank fees. Paste a setup token in Settings → Banks.',
    ],
  },
  {
    id: '2026-12-12-debt-payments',
    date: '2026-12-12',
    title: 'Debt payments, paycheck by paycheck',
    items: [
      'Today has a new Debt payments section: what’s due next, and what to pay from each paycheck, soonest first, with late ones at the top.',
      'Weekly, every-2-weeks, monthly and yearly payments each land on their own dates. Klarna pay-in-4 shows the real payment every two weeks, and a debt can now be set to weekly or yearly.',
      'After what’s due, your plan’s extra goes on the debt your strategy picks. A paycheck with a big bill, like yearly insurance, puts less on debt, and if your pay moves around the week after payday is covered early.',
    ],
  },
  {
    id: '2026-12-08-planned',
    date: '2026-12-08',
    title: 'Plan for expenses coming up',
    items: [
      'More → Planned expenses: add something you’ll need to pay for, like a new windshield, with a rough cost or a range, how urgent it is, and a date if you have one.',
      'Save toward it and the app works out how much to put aside each paycheck, or keep it on the list and it tells you when you have spare money to do it now, most urgent first.',
      'Safe to spend keeps this paycheck’s share back for you, and the assistant knows your plans too.',
    ],
  },
  {
    id: '2026-12-08-keyboard',
    date: '2026-12-08',
    title: 'Typing feels like a real iPhone app',
    items: [
      'When you add money in or out, only the sheet slides up with the keyboard. The page behind it stays exactly where it was.',
      'Close a sheet and you’re back at the same spot on the page.',
    ],
  },
  {
    id: '2026-12-08-missed-bills',
    date: '2026-12-08',
    title: 'Missed bills become a debt you can pay back',
    items: [
      'When a bill or subscription goes past its due date without being marked paid, Recurring shows how many payments you’ve missed and what you owe. A monthly bill missed for about six months shows six payments.',
      'Tap Add as debt and what you owe becomes an interest-free debt in your payoff plan, and the bill moves on to its next due date. Or tap I paid these, or Not owed if it was cancelled.',
      'Pay it back from the Debt page or with Pay back on the bill in Recurring: it’s the same payment, so both pages, Safe to spend and your plan stay in step.',
    ],
  },
  {
    id: '2026-12-07-security',
    date: '2026-12-07',
    title: 'More control over your account',
    items: [
      'Settings → Account now lets you change your password. Doing so signs out your other devices.',
      'You can also sign out every other device at once, or delete your account and all its data.',
      'Signing out now clears everything the app kept on that device, so nothing is left behind on a shared computer.',
    ],
  },
  {
    id: '2026-12-07-banners',
    date: '2026-12-07',
    title: 'Updates arrive as a small pill, not a full screen',
    items: [
      'What’s new now drops in from the top as a small pill in your style’s colour instead of covering the screen. It waits until you’ve been using the app for a moment, and goes away by itself after a few seconds.',
      'Tap it to read the details right there, or swipe it up to put it away. On a computer it appears at the top right with a close button.',
      'Every update is still listed in Settings → What’s new.',
    ],
  },
  {
    id: '2026-12-07-smoother',
    date: '2026-12-07',
    title: 'Smoother everyday use',
    items: [
      'In the Add sheet, “done” on the keyboard now puts the keyboard away so the keypad and the Add button are back in view.',
      'Amount boxes in forms open the number pad with a decimal point, and editing a transaction no longer pops the keyboard up straight away.',
      'Every form field and switch now has a name VoiceOver reads out.',
    ],
  },
  {
    id: '2026-12-06-easier-to-find',
    date: '2026-12-06',
    title: 'Easier to find things',
    items: [
      'Safe to spend now sits right under the headline on Today. A More tab at the end of the bar opens Plan, Check-in, Split, Savings, Recurring and Settings.',
      'Plan and Debt have chips at the top to jump to a section, and the long reading-only parts are folded away.',
      'Deleting no longer asks first. It happens straight away with an Undo for a few seconds. On a phone, swipe a transaction or bill left for Edit and Delete.',
      'New accounts get a three-step Get set up list on Today. What’s new is now a small note on Today instead of a sheet over it.',
      'Activity filters fold behind one button, Settings starts with the things you change most, and dates in the Add sheet read like Dec 3.',
    ],
  },
  {
    id: '2026-12-06-essentials',
    date: '2026-12-06',
    title: 'Safe to spend never says $0',
    items: [
      'When bills before payday take everything, Safe to spend now keeps money for food, gas and health, sized from what you usually spend on them. You can set your own amount under How this is worked out.',
      'If you’re short, it shows the fewest changes that would cover it, like paying only minimums this paycheck, skipping savings once, pausing a subscription or moving a bill to payday. Nothing changes until you tap Do this, and it only lasts until payday.',
      'It also lists your bills in the order to pay them, and which one to call about if there still isn’t enough.',
    ],
  },
  {
    id: '2026-12-05-pulse',
    date: '2026-12-05',
    title: 'A new look: Pulse',
    items: [
      'Pulse puts one big number up top that rolls into place digit by digit, with a small pill under it that says how the month is going.',
      'Drag a finger across a chart to read any day. On Debt, slide the extra you could pay each month and watch your debt-free date move.',
      'The interest on your debts ticks up live, so you can see what it costs you today.',
      'Same Rise logo and Aura colours, in light and dark, on your phone and computer. Pick it in Settings → Appearance.',
    ],
  },
  {
    id: '2026-12-04-feedback',
    date: '2026-12-04',
    title: 'Tell us what to fix',
    items: [
      'Settings → Send feedback: report something that’s wrong or suggest an idea, and say where in the app it happened. It goes straight to the person who runs FinanceOS.',
      'To see which parts of the app matter most, FinanceOS now counts which pages and tools get opened. Only the names are counted: never your amounts, transactions, debts or bank details, and nothing goes to anyone else.',
    ],
  },
  {
    id: '2026-12-04-debt-freedom',
    date: '2026-12-04',
    title: 'Seven new ways to get debt-free',
    items: [
      'Safe to spend today: one number on Today and Your plan, worked out from what you have, the bills and minimums due before payday, and what your plan sets aside.',
      'Cash-flow forecast: your balance day by day until payday. If a bill would take you below $0, Today warns you before it happens.',
      'Starter emergency fund: a small buffer, sized from your own bills, to fill before extra debt payments. Start it on Your plan.',
      'What if extra money came in: type a tax refund or bonus on the Debt page to see how much sooner you’d be debt-free and the interest you’d save, then log it in one tap.',
      'Lower your rate: the Debt page flags debts that could move to a 0% transfer, a lower rate or a hardship plan, with a short script for the call.',
      'Weekly check-in: five minutes to check categories, confirm payments and see your progress. Today reminds you when it’s been a week.',
      'Card utilization: how much of each card’s limit you use, and which card to pay first for your credit score. Add a card’s limit when you edit the debt.',
    ],
  },
  {
    id: '2026-12-04-three-styles',
    date: '2026-12-04',
    title: 'Three styles: Aura, Tide and Envelope',
    items: [
      'The older styles (Evening, Calm, Ledger, Block, Aurora, Mint, Vault, Sky and Bloom) are retired, so every screen has one well-tested version in each style.',
      'If you were using one of them, the app now opens in Aura. You can switch to Tide or Envelope in Settings → Appearance.',
      'The app is lighter too: fewer fonts to download.',
    ],
  },
  {
    id: '2026-12-04-one-plan',
    date: '2026-12-04',
    title: 'One Plan page',
    items: [
      'What you can afford, healthy debt, what to do with spare money and the AI coach are now one page: Your plan (under More).',
      'Everything on it comes from one calculation, so its numbers always agree. The coach reads the same figures too, from the last 13 weeks.',
      'Today keeps a short healthy-debt card that opens your plan. The coach moved from Today and Debt payoff to the Plan page.',
      'The typed monthly income on Debt payoff is gone. The app uses the income you log, so there is only one income figure.',
    ],
  },
  {
    id: '2026-12-04-numbers-agree',
    date: '2026-12-04',
    title: 'Numbers that agree everywhere',
    items: [
      'Debt payments: logging a payment on one debt no longer makes your other debts count as $0 a month. Debts with nothing logged count at their minimum.',
      'Budget, Today and the home page put a payment linked to a debt (like a Klarna instalment) under Debt Payment, so it no longer shows as Shopping overspending.',
      'What you can afford: the spare money in “What to do next” now matches “Left each month”, after what you already move to savings.',
      'A bill you track in Recurring and also pay is counted once in your coach’s numbers, not twice.',
      'A debt paid by a recurring payment gets one reminder, not two, and a last pay-in-4 payment is never shown as more than you owe.',
      'If Main income leaves out most of what came in lately (for example Cash, while your pay goes to the bank), Today asks you to check it.',
    ],
  },
  {
    id: '2026-12-04-native-feel',
    date: '2026-12-04',
    title: 'Feels like an iPhone app',
    items: [
      'No more zooming in: tapping a field, double-tapping or pinching keeps the screen where it is, in every style.',
      'Sheets slide up from the bottom and close with a swipe down, and they stay above the keyboard while you type.',
      'The tab bar steps aside while the keyboard is up, and the field you are typing in stays in view.',
      'Buttons dim when pressed, small buttons are easier to hit, and long presses no longer select text or pop up menus.',
      'Switching tabs and tapping the keypad give a light tap you can feel (iOS 18 or later).',
    ],
  },
  {
    id: '2026-12-04-tide-envelope',
    date: '2026-12-04',
    title: 'Two more looks: Tide and Envelope',
    items: [
      'Tide: your month is a tank of water that rises as you spend and turns warm when more goes out than comes in. Frosted glass, large titles.',
      'Envelope: your money in five bold envelopes you can open, the month said in one big sentence, bills as tickets and buttons that press down.',
      'Both cover every page, in light and dark, on your phone and computer.',
      'Pick one in Settings → Appearance. Aura stays as it is.',
    ],
  },
  {
    id: '2026-12-04-icon',
    date: '2026-12-04',
    title: 'A new app icon',
    items: [
      'FinanceOS has a new icon to match Aura: a line of light on deep indigo that dips and then climbs. The coins are gone.',
      'It is on your home screen, your browser tab and at the top of the app. If your home screen still shows the old one, remove the app from it and add it again.',
    ],
  },
  {
    id: '2026-12-04-aura',
    date: '2026-12-04',
    title: 'A new look: Aura',
    items: [
      'Every page has one number that matters, in a soft glow that turns warm when the month is tight and cool when you are fine.',
      'Today shows your month as a line of days, with what is due next and where the money went.',
      'The four pages you use most sit in a floating bar at the bottom of your phone, with Add always one tap away. Everything else is under More.',
      'Adding a transaction is a big keypad with the category guessed for you.',
      'Dark and light both work, and your old style is still in Settings → Appearance if you want it back.',
    ],
  },
  {
    id: '2026-12-04-designs-polish',
    date: '2026-12-04',
    title: 'Sharper dark modes and desktop for the new designs',
    items: [
      'Mint dark has a deep lagoon header and richer cards instead of the bright mint over black.',
      'On a computer, page headers sit in rounded panels and the sidebar floats, so nothing looks cut off.',
      'When you spend more than came in, the bar says so plainly and tells you by how much, instead of showing a huge percentage.',
      'Fixed the month picker, cut-off numbers and selected choices that were hard to see in dark mode.',
    ],
  },
  {
    id: '2026-12-04-designs-in-motion',
    date: '2026-12-04',
    title: 'Mint, Vault, Sky and Bloom come alive',
    items: [
      'Pages glide into each other, cards rise in one after another, numbers count up and bars and rings fill as they appear.',
      'Vault’s card is holographic: it tilts toward your pointer (or as you scroll on a phone), with shifting foil and a sheen.',
      'Glass bars, a highlight that slides to the page you pick, springy taps, a living header in Mint and Sky, and a shimmering rim in Bloom.',
      'If your device is set to reduce motion, the designs stay still.',
    ],
  },
  {
    id: '2026-12-04-new-designs',
    date: '2026-12-04',
    title: 'Mint redesigned, plus Vault, Sky and Bloom',
    items: [
      'Mint is now a full design, not just new colours: a mint header with your balance and spending, a rounded sheet over it, blue icon tiles, target rings and a soft tab bar.',
      'Vault: black and electric lime, with your month shown on a payment card and a floating dock.',
      'Sky: bright banking blue, with a gradient header, a balance card floating over it and iOS-style tabs.',
      'Bloom: playful pastels, with a bento summary, chunky clay cards and a bubbly tab bar.',
      'Pick one in Settings → Appearance. Each comes in Light, Dark, or Auto, which follows your device.',
    ],
  },
  {
    id: '2026-12-04-mint-style',
    date: '2026-12-04',
    title: 'New style: Mint',
    items: [
      'A new look in Settings → Appearance: Mint, with fresh mint green, pale honeydew and deep teal, and soft round cards.',
      'Like every style, it comes in Light, Dark, or System, which follows your phone or computer’s setting.',
    ],
  },
  {
    id: '2026-12-04-safer-sync-and-plan',
    date: '2026-12-04',
    title: 'Safer syncing, backups, and one plan',
    items: [
      'Changes made on your phone and laptop are now combined instead of one replacing the other. The app also checks for changes from your other devices whenever you come back to it.',
      'Your data is backed up every day for 30 days, and just before you import a backup or erase everything. Restore any of them from Settings → Backup & sync.',
      'If your changes can’t reach the cloud, a message says so, and Settings shows how much room your data takes.',
      'Debts can have a promo rate, like 0% until a date. The payoff plan uses it until then, shows what to pay each month to clear it in time, and Today reminds you a month before it ends.',
      'Debt payoff now shows whether you’re ahead of plan, on track or behind, with your real balances next to the plan on a chart.',
      'After you log pay, tap Split it to share it out by your plan, then log the Savings and Debt rows to your goal and debt in one tap.',
      'One plan for the whole app: the plan you pick on What you can afford or the split calculator is used for both, and for suggested budget limits. The split calculator now takes your debt minimums off the top first, the same way What you can afford does.',
    ],
  },
  {
    id: '2026-12-04-cash-or-bank',
    date: '2026-12-04',
    title: 'Income: cash, bank or both',
    items: [
      'When you add income, say whether you got it in cash or as a bank deposit.',
      'In Settings, pick your main income: Cash, Bank or Both. With Cash, bank deposits aren’t counted as income, so cash you deposit isn’t counted twice. With Bank, only deposits count.',
      'With Both, a bank deposit that’s close to cash you logged a few days before is flagged in Activity → To review. Say if it’s the same money and it’s counted once.',
      'Change it anytime. Nothing is deleted: entries that don’t count stay in Activity, crossed out, and your totals, What you can afford and the split calculator update right away.',
    ],
  },
  {
    id: '2026-12-04-split-view',
    date: '2026-12-04',
    title: 'Choose which split plans to show',
    items: [
      'The split calculator can now show all plans, just the one suggested for you, or one plan you pick.',
      'Suggested follows What you can afford, so it switches on its own when your income or spending changes.',
      'Change it anytime. Your choice is saved with your account, on every device.',
    ],
  },
  {
    id: '2026-12-03-suggested-limits',
    date: '2026-12-03',
    title: 'Suggested budget limits',
    items: [
      'Budget now suggests a limit for each category from what you’ve actually spent over the last 3 months, with the reason next to each one.',
      'Bills are covered in full. Shopping and day-to-day are trimmed toward your plan from What you can afford, by no more than 25% at a time.',
      'Tick the ones you want and confirm to replace your current limits. Nothing changes until you do.',
      'Ways to cut costs: subscriptions, places you buy from often, spending that’s climbing, and what the money you free up does to your debt.',
      'One button adds the money the new limits free up to your extra debt payment.',
    ],
  },
  {
    id: '2026-12-03-category-suggestions',
    date: '2026-12-03',
    title: 'Spot transactions in the wrong category',
    items: [
      'Activity → To review now lists transactions that look like they’re in the wrong category, with the category they probably belong in and why.',
      'Suggestions come from the name, the bank’s description and category, your debts, and how you’ve categorized the same place before. Nothing is sent anywhere.',
      'Move a whole merchant at once, pick a different category, or keep it as it is. The app remembers your choice for that merchant.',
      'Adding or editing a transaction suggests a category as you type, and CSV imports fill in more categories before asking the AI.',
    ],
  },
  {
    id: '2026-12-03-bank-details',
    date: '2026-12-03',
    title: 'More detail on bank transactions',
    items: [
      'Transactions from your bank now show where and how you paid (in store or online, the city, which card) under the name.',
      'Tap a bank transaction’s name to see everything your bank sent: the merchant, the text on your statement, the day you bought it versus the day it posted, and the bank’s own category.',
      'Transactions already imported get these details filled in on the next sync. Nothing else about them changes.',
      'Search in Activity also finds the merchant, statement text and city.',
      'CSV imports keep the extra columns (memo, type, check number…), but never balances or account numbers.',
    ],
  },
  {
    id: '2026-12-03-afford-page',
    date: '2026-12-03',
    title: 'What you can afford has its own page',
    items: [
      'Find it in the menu. It now holds everything about where your income goes: the Spending Analysis and Personalized Plan from Debt payoff moved here, so there’s one set of numbers.',
      'Your month: your average income, what went to bills, day-to-day, debt and savings, and what’s left or short.',
      'A suggested budget per week and per month next to what you actually spend, with the reason it was picked.',
      'What to do next: where spare money should go, or which costs to cut first and how much sooner you’d be debt-free.',
      'Clearer labels on Today, Budget, Recurring and Debt payoff, so each number says what it is and for which period.',
    ],
  },
  {
    id: '2026-12-03-debt-linked',
    date: '2026-12-03',
    title: 'Debt payments now count everywhere',
    items: [
      'A Debt Payment in Activity now asks which debt it paid, and comes off that debt’s balance. Edit or delete it and the balance goes back.',
      'Your past debt payments were linked to their debts automatically. Balances weren’t changed.',
      'Each debt shows what you’ve paid this month, and its reminder stops once the minimum is paid.',
      'What you can afford: debt minimums come off the top, so an Emergency plan still covers them, and the healthy debt limit is never $0.',
      'Healthy debt, the Spending Analysis and the split table all use the same debt figure: what you’ve actually paid.',
      'Debt payoff uses the income you log. The typed monthly income is only used until you log some.',
      'Budget has Debt Payment and Savings categories. Debt Payment follows your minimums + extra until you set your own limit.',
    ],
  },
  {
    id: '2026-12-03-income-plan',
    date: '2026-12-03',
    title: 'What you can afford, from your income',
    items: [
      'The split calculator now works out what you can afford from your last 3 months of income, spending and debts, and updates as you log more.',
      'If your pay swings week to week, it plans on a bit less than your average to keep a cushion.',
      'It recommends the breakdown that fits you, and shows each category per week and per month next to what you actually spend.',
      'Healthy debt: a payment and balance limit made for your income, with the reasons spelled out. It’s also on Today and on Debt payoff.',
    ],
  },
  {
    id: '2026-12-03-split-five',
    date: '2026-12-03',
    title: 'Split calculator: rounded to $5',
    items: [
      'Each category now gets a round amount in steps of $5, and the total never goes over what you typed.',
      'Anything under $5 that can’t be shared out shows as Leftover at the bottom of each breakdown.',
    ],
  },
  {
    id: '2026-12-03-split-debt',
    date: '2026-12-03',
    title: 'Split calculator: new percentages and a Debt slice',
    items: [
      'A new Debt category for extra debt payments, on top of the minimums in Bills.',
      'Ideal 50/15/10/15/10, Conservative 60/15/10/15/0, Reconstruction 50/20/5/10/15 and Emergency 80/0/0/20/0 (Bills / Savings / Shopping / Day-to-day / Debt).',
    ],
  },
  {
    id: '2026-12-03-split',
    date: '2026-12-03',
    title: 'Split calculator',
    items: [
      'Type an amount and see how it splits across Bills, Savings, Shopping and Day-to-day expenses.',
      'All four breakdowns side by side: Ideal, Conservative, Reconstruction and Emergency.',
      'It only does the maths: nothing is logged as income or a transaction. Find it under More (on a phone) or in the sidebar.',
    ],
  },
  {
    id: '2026-12-01-review-bulk',
    date: '2026-12-01',
    title: 'Review bank deposits faster',
    items: [
      'Skip all, or skip everything up to a date, in one tap.',
      'Sort deposits by date or amount, and narrow them to an amount range.',
      'Select all (or just the ones shown) and count them as income or skip them together.',
    ],
  },
  {
    id: '2026-12-01-review',
    date: '2026-12-01',
    title: 'Tidier data, and you decide what counts as income',
    items: [
      'Activity → To review finds transactions recorded twice. Remove the extra with one tap, or keep both.',
      'Paid mostly in cash? Turn on “Check bank deposits” in Settings → Banks, and money coming into your bank waits for you to choose: income, or skip.',
      'Tapping “paid” twice on a bill no longer records it twice.',
    ],
  },
  {
    id: '2026-12-01-usernames',
    date: '2026-12-01',
    title: 'Sign in with a username',
    items: [
      'Choose a username in Settings → Account, then sign in with it or with your email.',
      'Usernames are unique, so nobody else can take yours.',
    ],
  },
  {
    id: '2026-12-01-logo',
    date: '2026-12-01',
    title: 'A new look for the logo, and this page',
    items: [
      'A new FinanceOS logo: a neat little stack of coins in the app’s own colours. It’s on your home screen icon too.',
      'What’s new: after each update you’ll see what changed, right here. Find past updates any time in Settings.',
    ],
  },
  {
    id: '2026-12-01-signin',
    date: '2026-12-01',
    title: 'Your own account',
    items: [
      'Your data is now protected by an account with a password, instead of a sync code.',
      'Pick a unique username when you sign up, and sign in with either your username or your email.',
      'Sign in on your phone, iPad and laptop to see the same data everywhere.',
      'Invite-only: the admin can invite people from Settings, and each person gets their own private data.',
      'Signing out clears the data saved on that device.',
    ],
  },
  {
    id: '2026-12-01-banks',
    date: '2026-12-01',
    title: 'Connect your banks, and track Klarna',
    items: [
      'Connect a bank or card in Settings → Banks. Transactions and balances come in automatically (read-only through Plaid).',
      'Cards and loans can be tracked as debts that update their balance, interest rate and minimum payment on their own.',
      'Klarna pay-in-4 plans are spotted in your transactions, show what’s left to pay, and pay down as each instalment goes out.',
      'Transfers between your own accounts and card payments aren’t counted as spending twice.',
    ],
  },
  {
    id: '2026-12-01-devices',
    date: '2026-12-01',
    title: 'Made to fit every screen',
    items: [
      'iPad gets its own layout with a slim sidebar; laptops use the full width, with no empty margins.',
      'All pages use the same clean cards for numbers and lists.',
      'Edit and delete buttons now always show on touch screens.',
      'Each page has its own address, so refreshing keeps your place and Back works.',
    ],
  },
  {
    id: '2026-12-01-strategy',
    date: '2026-12-01',
    title: 'A smarter debt strategy',
    items: [
      'Compare Avalanche, Snowball and your own order side by side: time to debt-free, total interest and your first win.',
      'Set your own payoff order with up and down buttons.',
      '"What if" cards show how much sooner you’d finish by paying a little extra.',
      'Warnings when a minimum payment doesn’t even cover the interest.',
    ],
  },
  {
    id: '2026-12-01-styles',
    date: '2026-12-01',
    title: 'Pick your style',
    items: [
      'Five styles to choose from in Settings: Evening, Calm, Ledger, Block and Aurora.',
      'Light, dark or automatic mode, all working offline.',
    ],
  },
  {
    id: '2026-12-01-ai',
    date: '2026-12-01',
    title: 'An AI money coach',
    items: [
      'Turn on the AI coach in Settings for personal tips on cutting costs and paying off debt faster.',
      'Imported transactions can be sorted into categories automatically.',
      'Repeating charges you aren’t tracking yet (often forgotten subscriptions) are spotted for you.',
      'The debt planner now uses your actual debt budget, not your whole income.',
    ],
  },
  {
    id: '2026-12-01-redesign',
    date: '2026-12-01',
    title: 'A warm new design',
    items: [
      'A calmer, warmer look with a dark mode first.',
      'Today page that shows what needs you and what’s coming up.',
      'Updates now reach your phone right away, without reinstalling.',
      'Fixes for dates in some time zones and for edits occasionally not syncing.',
    ],
  },
  {
    id: '2026-03-19-launch',
    date: '2026-03-19',
    title: 'FinanceOS launched',
    items: [
      'Budget, transactions, savings goals, recurring bills and debt payoff in one place.',
      'Import transactions from your bank’s CSV file, and export your data any time.',
      'Works offline and installs on your phone like an app.',
    ],
  },
];

export const LATEST_RELEASE = CHANGELOG[0].id;

/** Updates the person hasn't seen yet (newest first). */
export function unseenReleases(lastSeenId) {
  if (!lastSeenId) return [];
  const idx = CHANGELOG.findIndex((r) => r.id === lastSeenId);
  return idx === -1 ? [CHANGELOG[0]] : CHANGELOG.slice(0, idx);
}
