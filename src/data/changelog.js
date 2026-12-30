/**
 * Release notes: the one place "What's new" reads from. Newest release first.
 *
 * Every change a person could notice ships with a version bump (package.json "version") and an
 * entry here with the SAME version. src/data/__tests__/changelog.test.js fails if they differ.
 * See docs/RELEASES.md for the whole process.
 *
 * Writing rules (the test enforces the lengths):
 * - title: a short upbeat release title, a few words.
 * - 1 to 4 items. Item title: a few words, max 28 characters. Item text: one friendly sentence a
 *   non-technical person gets excited about, max 110 characters.
 * - No jargon, file names or internals. Only what is actually live in that version.
 */

/**
 * @typedef {'sparkles' | 'refresh' | 'bell' | 'shield' | 'heart' | 'search' | 'palette' | 'zap'
 *   | 'wallet' | 'card' | 'calendar' | 'chart' | 'bank' | 'phone'} ChangeIcon
 * @typedef {{ icon: ChangeIcon, title: string, text: string }} ChangeItem
 * @typedef {{ version: string, date: string, title: string, items: ChangeItem[] }} Release
 */

/** @type {ChangeIcon[]} */
export const CHANGE_ICONS = ['sparkles', 'refresh', 'bell', 'shield', 'heart', 'search', 'palette', 'zap', 'wallet', 'card', 'calendar', 'chart', 'bank', 'phone'];

/** @type {Release[]} */
export const CHANGELOG = [
  {
    version: '1.49.1',
    date: '2026-12-30',
    title: 'Answers you can trust',
    items: [
      { icon: 'shield', title: 'No false “I added it”', text: 'The assistant never says something is saved before you tap to save it.' },
      { icon: 'search', title: 'Amounts are checked', text: 'Amounts it writes are checked against your real numbers, and made-up ones are left out.' },
    ],
  },
  {
    version: '1.49.0',
    date: '2026-12-30',
    title: 'Spent means spent',
    items: [
      { icon: 'wallet', title: 'Saving isn’t spending', text: 'Money you move to your own savings no longer counts in what you spent.' },
      { icon: 'card', title: 'Debt shown on its own', text: 'Under your month’s total you’ll see how much of it paid down debt.' },
      { icon: 'search', title: 'Catch double entries', text: 'Today now asks about entries that may be counted twice or belong to an earlier time.' },
    ],
  },
  {
    version: '1.48.0',
    date: '2026-12-30',
    title: 'An assistant that listens',
    items: [
      { icon: 'wallet', title: 'Change what you have', text: 'Say “I used $200 from my savings” and tap Save. You see the old and new amount first.' },
      { icon: 'sparkles', title: 'It asks when unsure', text: 'If it can’t tell which money you mean, it asks once and you tap the answer.' },
      { icon: 'zap', title: 'Answers at a glance', text: 'Short lines, plain words and bold amounts, with fewer repeats.' },
    ],
  },
  {
    version: '1.47.0',
    date: '2026-12-27',
    title: 'Faster bank emails',
    items: [
      { icon: 'zap', title: 'Read while you’re away', text: 'Bank alerts are picked up every few minutes, even with the app closed.' },
      { icon: 'bank', title: 'More kinds of alerts', text: 'Deposits, refunds and reversed charges are now understood too.' },
      { icon: 'search', title: 'No more silent waiting', text: 'Settings shows your last alert and how to turn your bank’s alerts on.' },
    ],
  },
  {
    version: '1.46.0',
    date: '2026-12-27',
    title: 'AI that stays on your iPhone',
    items: [
      { icon: 'phone', title: 'Apple’s AI, as a choice', text: 'In the iPhone app, let Apple Intelligence answer. Your numbers never leave the phone.' },
      { icon: 'sparkles', title: 'Pick which AI answers', text: 'Choose in Settings or the assistant. It’s never switched to another one behind your back.' },
    ],
  },
  {
    version: '1.45.0',
    date: '2026-12-27',
    title: 'Catches more glitches',
    items: [
      { icon: 'search', title: 'Spots more screen faults', text: 'Cards touching, text behind the clock, big gaps and stuck highlights now get noticed.' },
    ],
  },
  {
    version: '1.44.0',
    date: '2026-12-27',
    title: 'Less to read, everywhere',
    items: [
      { icon: 'sparkles', title: 'A shorter Today', text: 'Lists show what’s most urgent first. Tap “more” whenever you want to see the rest.' },
      { icon: 'chart', title: 'Tidier Budget and Bills', text: 'One clean line per category, icons on your bills, and extra details tucked away until you tap.' },
      { icon: 'zap', title: 'Quicker to scan', text: 'Repeated numbers and long explanations are gone, so what matters stands out.' },
    ],
  },
  {
    version: '1.43.1',
    date: '2026-12-27',
    title: 'At home in Trailhead',
    items: [
      { icon: 'palette', title: 'Colours that match', text: 'The bar at the top of your screen, and Trailhead’s menu, now follow your light or dark look.' },
      { icon: 'shield', title: 'Easier code saving', text: 'If copying your recovery code is blocked, it’s selected for you to copy by hand.' },
    ],
  },
  {
    version: '1.43.0',
    date: '2026-12-27',
    title: 'Clearer Plan, Debt and Bills',
    items: [
      { icon: 'sparkles', title: 'Real tabs on Plan and Debt', text: 'Each page is now three short tabs instead of one long scroll, and the tab you tap is the one you see.' },
      { icon: 'wallet', title: 'Paid with cash or card', text: 'Say how you pay each bill. Cash bills come out of the cash you hold, and Bills shows if you have enough.' },
      { icon: 'chart', title: 'More bars, less reading', text: 'Your month, spending cuts and healthy debt are easy to see now. Tap for the details when you want them.' },
      { icon: 'phone', title: 'Tidier on iPhone', text: 'Text no longer runs under the clock, cards have room between them, and the empty chart is fixed.' },
    ],
  },
  {
    version: '1.42.0',
    date: '2026-12-27',
    title: 'A coach you can trust',
    items: [
      { icon: 'sparkles', title: 'A new money coach', text: 'It’s short, uses your real numbers and is always up to date. No more tapping Update.' },
      { icon: 'wallet', title: 'Real ways to save', text: 'It lists subscriptions you could cancel at their real price, and never a debt you owe.' },
      { icon: 'zap', title: 'Ask where to cut', text: 'Ask the assistant “Where can I cut costs?” and the answer is there right away.' },
    ],
  },
  {
    version: '1.41.2',
    date: '2026-12-27',
    title: 'Today’s spending, counted right',
    items: [
      { icon: 'chart', title: 'Only real spending counts', text: 'Subscriptions, bills and debt payments no longer fill up today’s bar or the past days.' },
      { icon: 'bank', title: 'Savings moves left out', text: 'Money moved to your own savings, bank fees and interest aren’t counted as spending either.' },
    ],
  },
  {
    version: '1.41.1',
    date: '2026-12-27',
    title: 'Smoother page changes',
    items: [
      { icon: 'zap', title: 'No more stuck taps', text: 'If a page change ever stalls in Safari, it now finishes by itself within a second.' },
    ],
  },
  {
    version: '1.41.0',
    date: '2026-12-27',
    title: 'Only what you can use',
    items: [
      { icon: 'shield', title: 'A tidier app', text: 'Extras that aren’t turned on for your account stay out of your way.' },
      { icon: 'sparkles', title: 'Owner controls', text: 'The app’s owner can now choose, person by person, who gets cloud AI and Plaid banks.' },
    ],
  },
  {
    version: '1.40.1',
    date: '2026-12-27',
    title: 'Quicker with everyday things',
    items: [
      { icon: 'wallet', title: 'Log spending in a snap', text: 'Tell the assistant “I spent $12 at Target” and the Add button shows right away.' },
      { icon: 'zap', title: 'Less waiting', text: 'The AI has less to read, so answers can start and finish sooner.' },
    ],
  },
  {
    version: '1.40.0',
    date: '2026-12-27',
    title: 'A plan that moves with you',
    items: [
      { icon: 'sparkles', title: 'The Flexible plan', text: 'Your plan now starts from your real bills and updates every time you log income.' },
      { icon: 'heart', title: 'Room for you', text: 'Savings and shopping get a little whenever your must-pays are covered.' },
      { icon: 'wallet', title: 'Spend a bit more', text: 'A good week, or spending under your limit, gives you a little extra to enjoy.' },
      { icon: 'calendar', title: 'Tips count too', text: 'Your daily limit now expects a careful share of the tips you’ll earn before payday.' },
    ],
  },
  {
    version: '1.39.5',
    date: '2026-12-27',
    title: 'Close it any time',
    items: [
      { icon: 'phone', title: 'Close while typing', text: 'The ✕ on the chat and other sheets now stays below the clock, so it works with the keyboard up.' },
    ],
  },
  {
    version: '1.39.4',
    date: '2026-12-27',
    title: 'One number everywhere',
    items: [
      { icon: 'wallet', title: 'Today’s limit matches', text: 'Today, the Plan page and the assistant now agree on your limit and what’s left of it.' },
    ],
  },
  {
    version: '1.39.3',
    date: '2026-12-27',
    title: 'A steadier chat',
    items: [
      { icon: 'phone', title: 'Chat holds still', text: 'The assistant is built to sit steady above the iPhone keyboard while you type, with the page behind it still.' },
    ],
  },
  {
    version: '1.39.2',
    date: '2026-12-27',
    title: 'No waiting on a sleeping AI',
    items: [
      { icon: 'zap', title: 'Switches over sooner', text: 'If the AI server is off, a backup answers within seconds instead of leaving you waiting.' },
    ],
  },
  {
    version: '1.39.1',
    date: '2026-12-27',
    title: 'A quicker assistant',
    items: [
      { icon: 'zap', title: 'Answers as they’re written', text: 'The first words show right away instead of after a long wait.' },
      { icon: 'sparkles', title: 'Straight to the point', text: 'Shorter answers from the AI, so you get what you asked for sooner.' },
    ],
  },
  {
    version: '1.39.0',
    date: '2026-12-27',
    title: 'Days at a glance',
    items: [
      { icon: 'wallet', title: 'Today’s spending bar', text: 'See what you’ve spent against today’s limit, and by how much if you go over.' },
      { icon: 'chart', title: 'Your last two weeks', text: 'A bar for each day, green in range and red over. Judging starts from now.' },
    ],
  },
  {
    version: '1.38.0',
    date: '2026-12-27',
    title: 'No more long menu',
    items: [
      { icon: 'zap', title: 'Five tabs, no list', text: 'Today, Activity, Bills, Plan and Debt. Related pages sit side by side at the top.' },
      { icon: 'phone', title: 'Three big tiles', text: 'Settings, check-in and recap are behind the square button at the top.' },
    ],
  },
  {
    version: '1.37.0',
    date: '2026-12-26',
    title: 'Fixes itself sooner',
    items: [
      { icon: 'search', title: 'Spots broken screens', text: 'The app now notices cut-off or off-screen bits and reports them, so they get fixed faster.' },
      { icon: 'shield', title: 'Your words stay yours', text: 'Those reports never include anything written on your screen, only which part broke.' },
    ],
  },
  {
    version: '1.36.0',
    date: '2026-12-26',
    title: 'Less scrolling',
    items: [
      { icon: 'zap', title: 'Long sections fold away', text: 'Settings, Debt and Your plan are far shorter. Each closed card still shows where you stand.' },
      { icon: 'chart', title: 'A tidier Budget', text: 'Categories with nothing spent wait behind one tap.' },
    ],
  },
  {
    version: '1.35.0',
    date: '2026-12-26',
    title: 'All your money counts',
    items: [
      { icon: 'wallet', title: 'Bank, cash and savings', text: 'Savings now shows everything you have in one total. Add the cash you hold in one tap.' },
      { icon: 'calendar', title: 'Pockets for bills', text: 'Keep cash for rent in its own pocket. Mark rent paid and the pocket empties by itself.' },
      { icon: 'shield', title: 'Nothing held twice', text: 'Safe to spend knows what a pocket already covers, so that bill stops shrinking your day.' },
    ],
  },
  {
    version: '1.34.1',
    date: '2026-12-26',
    title: 'Bills counted right',
    items: [
      { icon: 'shield', title: 'Missed months stay put', text: 'Paying a bill through a connected app no longer takes it off your missed months.' },
      { icon: 'bank', title: 'No double payments', text: 'An early bank charge is counted once when a connected app marks that bill paid.' },
    ],
  },
  {
    version: '1.34.0',
    date: '2026-12-26',
    title: 'Know what you missed',
    items: [
      { icon: 'calendar', title: 'Missed months, listed', text: 'A bill you’re behind on now shows how many payments you missed and which months.' },
      { icon: 'wallet', title: 'New months stay separate', text: 'Paying this month’s bill no longer comes off what you owe for missed ones.' },
      { icon: 'sparkles', title: 'You set the pace', text: 'In Pay back, add an earlier month you missed or change how much you pay back each month.' },
    ],
  },
  {
    version: '1.33.3',
    date: '2026-12-26',
    title: 'A shorter Settings page',
    items: [
      { icon: 'zap', title: 'Lists that fold away', text: 'Styles and holidays now stay closed until you tap them, and still show what you picked.' },
    ],
  },
  {
    version: '1.33.2',
    date: '2026-12-26',
    title: 'One tap for school',
    items: [
      { icon: 'zap', title: 'Attendance app, one tap', text: 'Signed in here? Connecting your attendance app now takes a single Allow, no password.' },
    ],
  },
  {
    version: '1.33.1',
    date: '2026-12-26',
    title: 'Lighter behind the scenes',
    items: [
      { icon: 'zap', title: 'Uses much less data', text: 'Saving and reminders now send far less back and forth, with your money data as safe as before.' },
      { icon: 'bell', title: 'Email alerts, calmer', text: 'With a connected inbox, FinanceOS checks when you open it and every 5 minutes while open.' },
    ],
  },
  {
    version: '1.33.0',
    date: '2026-12-26',
    title: 'One chat for all your bills',
    items: [
      { icon: 'sparkles', title: 'No more chat pile-up', text: 'Pay for me now uses one Claude Duet chat. Want new chats instead? Switch it in Settings.' },
      { icon: 'zap', title: 'Marked paid for you', text: 'Claude is now told to mark every bill paid here as soon as the payment goes through.' },
    ],
  },
  {
    version: '1.32.1',
    date: '2026-12-26',
    title: 'Opens on a weak signal',
    items: [
      { icon: 'phone', title: 'No more blank error page', text: 'FinanceOS opens again when your connection is slow or offline, instead of showing a Safari error.' },
    ],
  },
  {
    version: '1.32.0',
    date: '2026-12-26',
    title: 'New ways to join',
    items: [
      { icon: 'sparkles', title: 'One-time invite links', text: 'The owner can now send a link that lets one new person join with any email they like.' },
      { icon: 'shield', title: 'Choose who can join', text: 'The owner picks invite only, approve each request, or open to everyone.' },
    ],
  },
  {
    version: '1.31.0',
    date: '2026-12-26',
    title: 'Paying bills, fewer taps',
    items: [
      { icon: 'zap', title: 'Straight to Claude', text: 'Pay for me now opens Claude with the bill and its website already filled in.' },
      { icon: 'calendar', title: 'Bills as they come due', text: 'Set up Claude Duet once in Settings. It gets each payment ready and asks you first.' },
      { icon: 'shield', title: 'No paying twice', text: 'Claude is told to stop if the bill is already paid or on autopay.' },
    ],
  },
  {
    version: '1.30.1',
    date: '2026-12-25',
    title: 'Mention it, log it',
    items: [
      { icon: 'wallet', title: 'Catches your spending', text: 'Say “I spent $12 at CVS, am I ok?” and the assistant answers and offers to log it.' },
    ],
  },
  {
    version: '1.30.0',
    date: '2026-12-25',
    title: 'Your data, your choice',
    items: [
      { icon: 'shield', title: 'Where your summary goes', text: 'The AI notes in the app now say plainly which AI gets your money summary, and when.' },
      { icon: 'phone', title: 'Answers start at the top', text: 'Long assistant answers now always open at their first line.' },
    ],
  },
  {
    version: '1.29.3',
    date: '2026-12-25',
    title: 'An assistant you can trust',
    items: [
      { icon: 'shield', title: 'No more false “Done”', text: 'If the assistant says it added something but didn’t, it now tries again or tells you nothing changed.' },
    ],
  },
  {
    version: '1.29.2',
    date: '2026-12-25',
    title: 'Connecting Claude works better',
    items: [
      { icon: 'zap', title: 'Easier to connect', text: 'Your phone can now fill in your saved password. Signed in already? Just tap Allow.' },
      { icon: 'shield', title: 'No more false starts', text: 'The Go key and double taps no longer cancel it, and only finished connections are listed.' },
    ],
  },
  {
    version: '1.29.1',
    date: '2026-12-25',
    title: 'The assistant, closer to home',
    items: [
      { icon: 'shield', title: 'Home computer first', text: 'The assistant asks the app’s home computer first, with a quick online backup if it’s busy.' },
    ],
  },
  {
    version: '1.29.0',
    date: '2026-12-25',
    title: 'Purchases from your email',
    items: [
      { icon: 'zap', title: 'Bank alerts, added fast', text: 'Connect your email in Settings and bank alerts land here as they arrive.' },
      { icon: 'shield', title: 'Never counted twice', text: 'When your bank sync brings the same purchase, the two become one.' },
    ],
  },
  {
    version: '1.28.0',
    date: '2026-12-25',
    title: 'A quicker, sharper assistant',
    items: [
      { icon: 'zap', title: 'Faster answers', text: 'The assistant answers in seconds and moves on by itself if one try gets stuck.' },
      { icon: 'card', title: 'Checks your card plans', text: 'Pay a card, then use it for a bill? See if it fits, the dates and what it costs.' },
      { icon: 'sparkles', title: 'Remembers your plan', text: 'Ask “should I do that?” and it still knows which plan you mean.' },
    ],
  },
  {
    version: '1.27.0',
    date: '2026-12-25',
    title: 'Track what you set aside',
    items: [
      { icon: 'wallet', title: 'Save up for big bills', text: 'On Today, add what you set aside for a yearly or quarterly bill and watch it fill up.' },
      { icon: 'shield', title: 'Kept out of spending', text: 'Money you set aside is held back from Safe to spend until the bill is due.' },
    ],
  },
  {
    version: '1.26.1',
    date: '2026-12-25',
    title: 'Pay buttons on every bill',
    items: [
      { icon: 'card', title: 'Add a pay link right there', text: 'Every bill and debt has an Add pay link button, so there is no form to dig through.' },
      { icon: 'sparkles', title: 'Pay for me', text: 'Tap it on a bill or debt to hand the payment to Claude or Muse.' },
    ],
  },
  {
    version: '1.26.0',
    date: '2026-12-24',
    title: 'Ask an agent to pay a bill',
    items: [
      { icon: 'zap', title: 'Connect Claude or Muse', text: 'Tap Connect in Settings, allow it, and your agent can see which bills are due.' },
      { icon: 'card', title: 'Pay by asking', text: 'It opens the bill’s pay link, checks with you before paying, then marks it paid here.' },
      { icon: 'shield', title: 'You stay in charge', text: 'It never gets your FinanceOS password, and you can disconnect it any time.' },
    ],
  },
  {
    version: '1.25.0',
    date: '2026-12-24',
    title: 'Pay with one tap',
    items: [
      { icon: 'card', title: 'Pay links on bills and debts', text: 'Save where you pay each one, then tap Pay to go straight there. No more searching.' },
    ],
  },
  {
    version: '1.24.0',
    date: '2026-12-24',
    title: 'Safer, quicker, clearer',
    items: [
      { icon: 'shield', title: 'Recovery codes', text: 'Forgot your password? A saved code gets you back in. Make yours in Settings.' },
      { icon: 'card', title: 'Did you pay this?', text: 'Missed a due date? We ask instead of guessing, and put anything unpaid first.' },
      { icon: 'search', title: 'How it works', text: 'A short guide in Settings, a tour for new people and home screen steps for phones.' },
      { icon: 'zap', title: 'Opens faster', text: 'The app now loads what you need first and the rest in the background.' },
    ],
  },
  {
    version: '1.23.1',
    date: '2026-12-24',
    title: 'Quicker to open',
    items: [
      { icon: 'zap', title: 'A lighter start', text: 'Charts now load only when you need them, so the app has less to open.' },
      { icon: 'phone', title: 'iPhone screen fit', text: 'A new try at stopping the home screen app from sitting short of the bottom after typing.' },
    ],
  },
  {
    version: '1.23.0',
    date: '2026-12-24',
    title: 'More like a real iPhone app',
    items: [
      { icon: 'phone', title: 'A proper launch screen', text: 'Opening from your Home Screen now shows the FinanceOS mark instead of a blank screen.' },
      { icon: 'sparkles', title: 'iPhone-style questions', text: 'Restore, import and delete now ask with a sheet from the bottom, not a web pop-up.' },
      { icon: 'wallet', title: 'Exports use Share', text: 'Save backups and reports to Files, AirDrop or Mail from the iPhone share sheet.' },
      { icon: 'refresh', title: 'Tabs keep your place', text: 'Switch tabs and come back to the same spot, just like other iPhone apps.' },
    ],
  },
  {
    version: '1.22.0',
    date: '2026-12-24',
    title: 'Smarter right on your phone',
    items: [
      { icon: 'sparkles', title: 'Learns your categories', text: 'New places now get sorted the way you sorted similar ones before.' },
      { icon: 'zap', title: 'Ask it your way', text: 'The assistant now gets many more ways of asking money questions, instantly.' },
    ],
  },
  {
    version: '1.21.0',
    date: '2026-12-24',
    title: 'Happy holidays from FinanceOS',
    items: [
      { icon: 'sparkles', title: 'Holiday looks', text: 'Gentle snow for Christmas, lights for Hanukkah and Diwali, lanterns for Eid, and more through the year.' },
      { icon: 'palette', title: 'Pick your holidays', text: 'Turn them all off, or choose the ones you celebrate, in Settings. Preview any of them there too.' },
      { icon: 'calendar', title: 'Your country’s dates', text: 'Mother’s Day, Father’s Day and Thanksgiving land on the right day for where you live.' },
    ],
  },
  {
    version: '1.20.0',
    date: '2026-12-24',
    title: 'A money brain in your pocket',
    items: [
      { icon: 'sparkles', title: 'Can I afford it?', text: 'Ask the assistant about any purchase and get a clear yes, tight or not yet, with the numbers behind it.' },
      { icon: 'wallet', title: 'Where spare money goes', text: 'Got a bonus or refund? See the best order to use it, from bills behind to the debt that costs most.' },
      { icon: 'chart', title: 'Your next best moves', text: 'Tap “What should I do next?” for the few things that matter most right now, ranked for you.' },
      { icon: 'shield', title: 'Works on your device', text: 'These answers are worked out right on your device, instantly, even offline, and nothing is sent.' },
    ],
  },
  {
    version: '1.19.0',
    date: '2026-12-23',
    title: 'Tap to pay, logged for you',
    items: [
      { icon: 'phone', title: 'Apple Pay logs itself', text: 'Pay with Apple Pay and the purchase shows up here on its own, no typing needed.' },
      { icon: 'bank', title: 'Never counted twice', text: 'When your bank sends the same charge, it fills in the final amount, tip included.' },
    ],
  },
  {
    version: '1.18.1',
    date: '2026-12-19',
    title: 'Smoother on iPhone',
    items: [
      { icon: 'phone', title: 'Sheets sit where they should', text: 'Open a sheet right as a page slides in and it now sits where it should, full size.' },
      { icon: 'bank', title: 'New banks sync right away', text: 'Connecting a bank through SimpleFIN or Teller now brings in your transactions straight away.' },
      { icon: 'zap', title: 'Typing on the amount pad', text: 'With a keyboard attached, typing numbers into the amount works after tapping the keypad too.' },
    ],
  },
  {
    version: '1.18.0',
    date: '2026-12-19',
    title: 'A steadier, handier assistant',
    items: [
      { icon: 'zap', title: 'Answers when it’s busy', text: 'If the AI is busy, the assistant quietly asks another one, so you get an answer instead of an error.' },
      { icon: 'sparkles', title: 'Change or remove things', text: 'Ask the assistant to change a bill or fix or remove a spending entry. Nothing changes until you tap.' },
      { icon: 'refresh', title: 'Try again', text: 'If an answer still doesn’t come, one tap asks your question again.' },
    ],
  },
  {
    version: '1.17.0',
    date: '2026-12-19',
    title: 'Banks that stay current',
    items: [
      { icon: 'bank', title: 'New charges right away', text: 'Purchases show up as pending the moment your bank has them, then settle by themselves.' },
      { icon: 'wallet', title: 'Live balances', text: 'Bank balances refresh straight from your bank every couple of hours, no reconnecting needed.' },
      { icon: 'refresh', title: 'Sync now checks the bank', text: 'Tapping Sync now asks your bank for anything new instead of waiting for the daily update.' },
    ],
  },
  {
    version: '1.16.0',
    date: '2026-12-19',
    title: 'Back in, even if you forget',
    items: [
      { icon: 'shield', title: 'Forgot password', text: 'Locked out? Tap Forgot password on the sign-in screen to get a link and pick a new one.' },
      { icon: 'heart', title: 'Signed out everywhere else', text: 'A new password signs out every other device, so only you stay in.' },
    ],
  },
  {
    version: '1.15.0',
    date: '2026-12-19',
    title: 'Reminders that find you',
    items: [
      { icon: 'bell', title: 'Reminders when it’s closed', text: 'Bills, debt payments and paydays now pop up on your phone even when FinanceOS isn’t open.' },
      { icon: 'calendar', title: 'Pick your time', text: 'Choose when reminders arrive in Settings, and get one more nudge on the day something is due.' },
      { icon: 'phone', title: 'Tap to jump right in', text: 'Tapping a reminder opens the right page, so paying or logging takes seconds.' },
    ],
  },
  {
    version: '1.14.0',
    date: '2026-12-19',
    title: 'Your month, in review',
    items: [
      { icon: 'bank', title: 'Balances vs your bank', text: 'Once a month your debts are checked against the bank, so your payoff date stays honest.' },
      { icon: 'calendar', title: 'Monthly recap', text: 'See what you paid off, the interest it cost, and where spending went over.' },
      { icon: 'chart', title: 'Next month’s plan', text: 'The recap shows how your debt-free date moved and where the extra money goes next.' },
    ],
  },
  {
    version: '1.13.0',
    date: '2026-12-19',
    title: 'Smoother, clearer, sturdier',
    items: [
      { icon: 'shield', title: 'Problems report themselves', text: 'If a screen ever hits a problem, a short report is sent so it gets fixed fast.' },
      { icon: 'wallet', title: 'Clearer daily number', text: 'Today now reads "$25 a day until payday", so you know exactly what the number means.' },
      { icon: 'phone', title: 'Nothing hides under tabs', text: 'The page fades out gently behind the tab bar on your phone, so nothing looks cut off.' },
      { icon: 'zap', title: 'Tidy Split buttons', text: 'The Split buttons now sit neatly on one line, even on small phones.' },
    ],
  },
  {
    version: '1.12.1',
    date: '2026-12-19',
    title: 'Two styles, done really well',
    items: [
      { icon: 'palette', title: 'Aura and Pulse', text: 'We’re focusing on our two favourite styles, so every screen gets more polish, faster.' },
      { icon: 'sparkles', title: 'Moved to Aura for you', text: 'Were you on Tide or Envelope? You’re now in Aura. Try Pulse anytime in Settings → Appearance.' },
    ],
  },
  {
    version: '1.12.0',
    date: '2026-12-19',
    title: 'Updates, the smooth way',
    items: [
      { icon: 'sparkles', title: 'See what’s new', text: 'After each update a small note tells you what changed. Tap See for the full story.' },
      { icon: 'refresh', title: 'Always up to date', text: 'The app updates itself while you’re away, so you never have to reload it.' },
      { icon: 'bell', title: 'One kind of notice', text: 'Saved, Undo and other quick notes now rise above the tab bar. Swipe one down to clear it.' },
    ],
  },
  {
    version: '1.11.1',
    date: '2026-12-19',
    title: 'Sheets stay put on iPhone',
    items: [
      { icon: 'phone', title: 'Full-size sheets', text: 'After typing, sheets keep their full size and place instead of shrinking to a strip.' },
      { icon: 'zap', title: 'Room to finish typing', text: 'The last field in a sheet scrolls clear of the bar above the iPhone keyboard.' },
    ],
  },
  {
    version: '1.11.0',
    date: '2026-12-19',
    title: 'Paydays your way',
    items: [
      { icon: 'calendar', title: 'Money coming in', text: 'A new page under More shows your paydays and money you’re expecting, all in one place.' },
      { icon: 'wallet', title: 'Pay that changes', text: 'Pay that varies is fine: the app plans on about what you usually get.' },
      { icon: 'bell', title: 'Log, remind or just show', text: 'For each payday, choose whether it’s logged for you, you get a reminder, or it’s just shown.' },
      { icon: 'calendar', title: 'Tap a day', text: 'Tap any day on Today’s month calendar to see what’s due and what went out.' },
    ],
  },
  {
    version: '1.10.0',
    date: '2026-12-18',
    title: 'Bills and debts in sync',
    items: [
      { icon: 'refresh', title: 'Bills that pay debts', text: 'A bill on Recurring can pay one debt or several, and ticking it paid comes off them.' },
      { icon: 'zap', title: 'Fills itself in', text: 'Start typing a bill or debt when adding a transaction and the rest is filled in for you.' },
      { icon: 'bank', title: 'Bank payments checked', text: 'A payment from your bank marks its bill paid, and it’s only ever counted once.' },
    ],
  },
  {
    version: '1.9.0',
    date: '2026-12-12',
    title: 'Paycheck by paycheck',
    items: [
      { icon: 'calendar', title: 'Debt payments on Today', text: 'See what’s due next and what to pay from each paycheck, soonest first.' },
      { icon: 'card', title: 'Weekly to yearly', text: 'Weekly, monthly and yearly debts, and Klarna pay-in-4, each land on their real dates.' },
      { icon: 'bank', title: 'Bank sync you can trust', text: 'Settings tells you when a bank stops sending transactions, with a Reconnect button.' },
      { icon: 'bank', title: 'SimpleFIN Bridge', text: 'Connect up to 25 banks for a flat $15 a year, with no per-bank fees.' },
    ],
  },
  {
    version: '1.8.0',
    date: '2026-12-08',
    title: 'Plan ahead, catch up',
    items: [
      { icon: 'calendar', title: 'Planned expenses', text: 'Add something you’ll need to pay for and the app shows how much to save each paycheck.' },
      { icon: 'heart', title: 'Missed bills', text: 'Bills that slipped past their due date can become an interest-free debt you pay back.' },
      { icon: 'phone', title: 'Typing feels native', text: 'Only the sheet slides up with the keyboard, and the page behind it stays put.' },
    ],
  },
  {
    version: '1.7.0',
    date: '2026-12-07',
    title: 'Safer and smoother',
    items: [
      { icon: 'shield', title: 'Your account, your call', text: 'Change your password, sign out other devices, or delete your account in Settings.' },
      { icon: 'zap', title: 'Smoother forms', text: 'Amount boxes open the number pad, and “done” puts the keyboard away.' },
      { icon: 'heart', title: 'Works with VoiceOver', text: 'Every field and switch now has a name VoiceOver reads out.' },
    ],
  },
  {
    version: '1.6.0',
    date: '2026-12-06',
    title: 'Never stuck at $0',
    items: [
      { icon: 'wallet', title: 'Essentials come first', text: 'Safe to spend always keeps money back for food, gas and health.' },
      { icon: 'sparkles', title: 'Fixes when you’re short', text: 'See the fewest changes that would cover a short week. Nothing changes until you say so.' },
      { icon: 'search', title: 'Easier to find things', text: 'A More tab, jump chips on Plan and Debt, and swipe-to-delete with Undo.' },
    ],
  },
  {
    version: '1.5.0',
    date: '2026-12-05',
    title: 'Meet Pulse',
    items: [
      { icon: 'palette', title: 'A new look: Pulse', text: 'One big number that rolls into place, and charts you can drag a finger across.' },
      { icon: 'chart', title: 'Watch interest live', text: 'See your debt interest tick up, and slide an extra payment to move your debt-free date.' },
      { icon: 'heart', title: 'Send feedback', text: 'Tell us what to fix or suggest an idea, right from Settings.' },
    ],
  },
  {
    version: '1.4.0',
    date: '2026-12-04',
    title: 'Tools to get debt-free',
    items: [
      { icon: 'wallet', title: 'Safe to spend today', text: 'One number for what you can spend before payday, after bills and your plan.' },
      { icon: 'chart', title: 'Cash-flow forecast', text: 'See your balance day by day until payday, with a warning before you’d dip below $0.' },
      { icon: 'calendar', title: 'Weekly check-in', text: 'Five minutes a week to tidy categories, confirm payments and see your progress.' },
      { icon: 'chart', title: 'One Plan page', text: 'What you can afford, healthy debt and your next steps, all from one set of numbers.' },
    ],
  },
  {
    version: '1.3.0',
    date: '2026-12-04',
    title: 'Three new looks',
    items: [
      { icon: 'palette', title: 'Aura, Tide and Envelope', text: 'Three full styles in light and dark. Pick yours in Settings → Appearance.' },
      { icon: 'sparkles', title: 'A new app icon', text: 'A line of light on deep indigo that dips, then climbs.' },
      { icon: 'phone', title: 'Feels like an iPhone app', text: 'No more zooming, sheets you swipe down, and a light tap you can feel.' },
      { icon: 'refresh', title: 'Safer syncing', text: 'Changes from your phone and laptop are combined, and your data is backed up daily.' },
    ],
  },
  {
    version: '1.2.0',
    date: '2026-12-03',
    title: 'Know what you can afford',
    items: [
      { icon: 'chart', title: 'Split calculator', text: 'Type an amount and see how it splits across bills, savings, spending and debt.' },
      { icon: 'wallet', title: 'Suggested limits', text: 'Budget suggests a limit for each category from what you actually spend.' },
      { icon: 'search', title: 'Wrong category?', text: 'Activity spots transactions that look like they’re in the wrong category.' },
      { icon: 'card', title: 'Debt payments count', text: 'A debt payment in Activity comes off that debt’s balance right away.' },
    ],
  },
  {
    version: '1.1.0',
    date: '2026-12-01',
    title: 'Your own account',
    items: [
      { icon: 'shield', title: 'Sign in your way', text: 'A private account with a password. Sign in with your username or email on any device.' },
      { icon: 'bank', title: 'Connect your banks', text: 'Transactions and balances come in on their own, and Klarna plans are tracked for you.' },
      { icon: 'chart', title: 'A smarter debt strategy', text: 'Compare Avalanche, Snowball and your own order: time to debt-free and total interest.' },
      { icon: 'sparkles', title: 'An AI money coach', text: 'Personal tips on cutting costs and paying off debt faster.' },
    ],
  },
  {
    version: '1.0.0',
    date: '2026-03-19',
    title: 'FinanceOS is here',
    items: [
      { icon: 'wallet', title: 'All your money, one place', text: 'Budget, transactions, savings goals, recurring bills and debt payoff together.' },
      { icon: 'bank', title: 'Bring your history', text: 'Import your bank’s CSV file, and export your data any time.' },
      { icon: 'phone', title: 'Works offline', text: 'Install it on your phone like an app, and it works without a connection.' },
    ],
  },
];

export const LATEST = CHANGELOG[0];
