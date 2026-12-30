/**
 * "How it works" (Settings) and the first-time tour. All the words live here.
 *
 * Keep it true: a change to what a page does updates its section in the same release.
 * `page` is the address its "Open" button goes to; `aiOnly` shows only with the assistant.
 */
export const GUIDE = [
  {
    id: 'today', page: 'dashboard', title: 'Today',
    tips: [
      'Safe to spend is what’s left after bills, debt payments and money you’ve set aside.',
      'The bar shows today’s spending against it. The chart shows past days; tap one for its numbers.',
      'Bills, subscriptions, debt payments, bank fees and moves to savings don’t count as spending there.',
      'Spent totals include debt payments, but not money moved to your own savings.',
      'Debt payments shows what’s next. Tap Paycheck by paycheck for the rest.',
      'For yearly and quarterly bills, tap Add what I set aside to track what you’ve saved.',
      'If a due date passes with nothing logged, you’ll be asked “Did you pay this?”.',
    ],
  },
  {
    id: 'add', page: 'transactions', title: 'Logging money',
    tips: [
      'Tap the + button to log money in or out.',
      'Activity lists everything. You can search it, and import a bank statement as a CSV file.',
      'Activity → To review asks about possible doubles and records of earlier payments.',
      'Swipe a row on a phone to edit or delete it. Deleting offers Undo.',
    ],
  },
  {
    id: 'budget', page: 'budget', title: 'Budget',
    tips: ['Set a limit for each category and see what’s left this month.'],
  },
  {
    id: 'debt', page: 'debt', title: 'Debt',
    tips: [
      'Add each debt with its balance, interest rate, minimum and due day.',
      'Add its payment website and a Pay online button takes you straight there.',
      'Three tabs: your debts, your progress, and ways to pay it faster.',
      'Snowball pays the smallest balance first. Avalanche pays the highest rate first.',
    ],
  },
  {
    id: 'plan', page: 'plan', title: 'Your plan and Split',
    tips: [
      'Three tabs: what’s safe until payday, your usual month, and what to do next.',
      'The Flexible plan starts from your real bills and updates each time you log income.',
      'A good week, or spending under your limit, gives you a little extra to spend.',
      'The money coach lists what to do first and the subscriptions you could cancel.',
      'The Split calculator divides a paycheck the way your plan says. Pick All plans to compare.',
    ],
  },
  {
    id: 'bills', page: 'subscriptions', title: 'Bills: recurring, planned, coming in',
    tips: [
      'Recurring holds bills and subscriptions. A bill can pay a debt.',
      'A bill you’re behind on shows which months you missed. Pay back settles the oldest first.',
      'Say if a bill is paid with cash or card. Cash bills come out of the cash you hold.',
      'Give a bill its payment website to pay early or retry a failed charge in one tap.',
      'Planned expenses are future costs you can save for bit by bit.',
      'Savings adds up all you have: bank, cash, pockets and goals. A pocket can pay a bill, like rent.',
      'Money coming in keeps your paydays and money you’re expecting.',
    ],
  },
  {
    id: 'checkin', page: 'checkin', title: 'Check-in and recap',
    tips: [
      'The weekly check-in takes five minutes: confirm payments and see progress.',
      'The monthly recap compares balances with your bank and shows how the month went.',
    ],
  },
  {
    id: 'assistant', aiOnly: true, title: 'Assistant',
    tips: [
      'Tap ✦ to ask about your money or add things by typing. Nothing saves until you say so.',
      'Used some savings or cash? Say “I used $200 from my starter fund” and tap Save to update it.',
      'Tell it a plan, like paying a card and then using it for a bill. It checks dates, room and cost.',
      'Answers appear as they’re written. Changes to your data show once they’re ready to check.',
      'Settings → Which AI answers: a server, or Apple’s AI on your iPhone, which sends nothing anywhere.',
      'Faster answers, when offered, sends your summary when you open the chat. It’s off until you turn it on.',
    ],
  },
  {
    id: 'agents', page: 'settings', title: 'Agent apps',
    tips: [
      'Connect Claude or Muse in Settings, then ask it to pay a bill or tell you what’s due.',
      'It uses the bill’s pay link and checks with you before paying. Then it marks the bill paid here.',
      'Or tap Pay for me on a bill or debt. When Claude asks you to sign in, tick “Save for next time”.',
      'Pay for me uses one Claude Duet chat for every bill. Settings can switch it to a new Claude chat each time.',
      'With Claude connected, Settings can also set up Claude Duet to get bills ready as they come due.',
    ],
  },
  {
    id: 'email', page: 'settings', title: 'Bank emails',
    tips: [
      'Turn on transaction alerts at your bank, then connect your email in Settings.',
      'Email is read every few minutes, even with the app closed. With Payment reminders on, you’re told about each alert.',
      'Purchases show up from the alert. When the bank sync brings the same one, it isn’t counted twice.',
    ],
  },
  {
    id: 'account', page: 'settings', title: 'Your account',
    tips: [
      'Keep your recovery code safe: it gets you back in if you forget your password.',
      'Add FinanceOS to your home screen to get reminders on your phone.',
      'Settings has your look, reminders, bank connections and backups.',
      'Longer sections are folded away on a phone. Tap one to open it.',
      'Settings, the weekly check-in and the monthly recap are behind the square button at the top.',
      'If a screen breaks or looks cut off, the app reports it to be fixed, without anything written on it.',
    ],
  },
];

/** The first-time tour, shown once after creating an account. */
export const TOUR = [
  { title: 'Welcome to FinanceOS', text: 'It shows what’s safe to spend and when you’ll be out of debt.' },
  { title: 'Start with three things', text: 'What you have now, your pay and your debts. “Get set up” on Today walks you through them.' },
  { title: 'Log as you go', text: 'Tap + whenever money moves. Today and your debt-free date update by themselves.' },
  { title: 'Stuck? Look here', text: 'The square button at the top, then Settings → How it works, explains every page.' },
];
