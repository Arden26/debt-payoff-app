/**
 * End-to-end test helpers: realistic data sets, a mocked /api, and a page that opens signed in.
 *
 * The app talks to Cloudflare Functions under /api. Every test mocks those calls, so nothing
 * touches a real account. Saves are captured on `page.saves` so a test can check what was synced.
 * The clock starts at Mon Dec 7 2026, noon, Pacific so dates like "overdue" are stable.
 */
import { test as base, expect } from '@playwright/test';
import { CHANGELOG } from '../src/data/changelog.js';

export const NOW = new Date('2026-12-07T12:00:00-08:00');
export const STYLES = ['aura', 'pulse'];
export const ROUTES = ['', 'transactions', 'budget', 'savings', 'income', 'planned', 'subscriptions', 'debt', 'plan', 'split', 'checkin', 'recap', 'settings'];

const day = (offset) => {
  const d = new Date(NOW);
  d.setDate(d.getDate() + offset);
  return d.toISOString().slice(0, 10);
};

let n = 0;
const id = (p) => `${p}-${++n}`;

function weeklyIncome(weeks, amount = 820) {
  return Array.from({ length: weeks }, (_, i) => ({
    id: id('inc'), type: 'income', name: 'Paycheck', amount: amount + (i % 3) * 15,
    date: day(-7 * i - 3), category: 'Salary', notes: '', incomeSource: 'cash',
  }));
}

function spending(days, perDay = 2) {
  const shops = [
    ['Trader Joe\'s', 'Food', 46.2], ['Shell', 'Transport', 38.5], ['Chipotle', 'Food', 13.75],
    ['Target', 'Shopping', 64.1], ['CVS', 'Healthcare', 18.4], ['Netflix', 'Subscriptions', 15.49],
    ['Uber', 'Transport', 22.3], ['AMC', 'Entertainment', 31], ['PG&E', 'Utilities', 96.4],
  ];
  const out = [];
  for (let d = 0; d < days; d++) {
    for (let k = 0; k < perDay; k++) {
      const [name, category, amount] = shops[(d * perDay + k) % shops.length];
      out.push({ id: id('exp'), type: 'expense', name, amount, date: day(-d), category, notes: '' });
    }
  }
  return out;
}

const DEBTS = () => [
  { id: 'debt-visa', name: 'Chase Visa', balance: 3200, apr: 24.99, minPayment: 95, dueDay: 15, kind: 'card', creditLimit: 5000 },
  { id: 'debt-car', name: 'Car loan', balance: 9800, apr: 7.5, minPayment: 310, dueDay: 2, kind: 'loan' },
  { id: 'debt-klarna', name: 'Klarna', balance: 240, apr: 0, minPayment: 60, dueDay: 20 },
];

const RECURRING = () => [
  // Due Dec 1 and not marked paid: overdue on Dec 7.
  { id: 'rec-rent', name: 'Rent', amount: 1200, frequency: 'monthly', nextDate: day(-6), category: 'Housing', type: 'bill', isActive: true },
  { id: 'rec-phone', name: 'Phone', amount: 55, frequency: 'monthly', nextDate: day(5), category: 'Utilities', type: 'bill', isActive: true },
  { id: 'rec-spotify', name: 'Spotify', amount: 11.99, frequency: 'monthly', nextDate: day(9), category: 'Subscriptions', type: 'subscription', isActive: true },
  { id: 'rec-pay', name: 'Paycheck', amount: 820, frequency: 'weekly', nextDate: day(4), category: 'Salary', type: 'income', isActive: true },
];

// Planned expenses: one saving toward it, one dated before payday, one to do with spare money.
const PLANNED = () => [
  { id: 'pl-windshield', name: 'Windshield', low: 300, high: 500, urgency: 'urgent', how: 'save', saved: 120, date: day(24), category: 'Transport' },
  { id: 'pl-dentist', name: 'Dentist cleaning', low: 95, urgency: 'soon', how: 'cash', saved: 0, date: day(2), category: 'Healthcare' },
  { id: 'pl-laptop', name: 'New laptop', low: 900, high: 1300, urgency: 'someday', how: 'save', saved: 0, category: 'Shopping' },
];

const baseSettings = (extra = {}) => ({
  extraDebtPayment: 50,
  debtStrategy: 'avalanche',
  currency: 'USD',
  incomeMode: 'mixed',
  ...extra,
});

/** Data sets. Each one exercises cards that the others never render. */
export const SCENARIOS = {
  // Arden's usual month: weekly income, bills (one overdue), three debts, money on hand set.
  full: () => ({
    transactions: [...weeklyIncome(13), ...spending(40)],
    recurringItems: RECURRING(),
    savingsGoals: [{ id: 'goal-1', name: 'Starter fund', targetAmount: 1000, currentAmount: 260, deadline: day(90), color: '#10b981', icon: '🏦' }],
    debts: DEBTS(),
    plannedExpenses: PLANNED(),
    settings: baseSettings({ onHand: { amount: 640, at: day(-2) }, lastCheckIn: day(-8) }),
  }),
  // Same, but "what you have now" never typed (the app estimates it).
  noOnHand: () => ({
    transactions: [...weeklyIncome(13), ...spending(40)],
    recurringItems: RECURRING(),
    savingsGoals: [],
    debts: DEBTS(),
    settings: baseSettings(),
  }),
  // Spent far more than came in, on hand is negative: the essentials floor must still hold.
  overspent: () => ({
    transactions: [...weeklyIncome(4, 300), ...spending(30, 4)],
    recurringItems: RECURRING(),
    savingsGoals: [],
    debts: DEBTS(),
    settings: baseSettings({ onHand: { amount: -85, at: day(-1) } }),
  }),
  // Debt-free person.
  noDebts: () => ({
    transactions: [...weeklyIncome(8), ...spending(20)],
    recurringItems: RECURRING().filter((r) => r.type !== 'bill' || r.id !== 'rec-rent'),
    savingsGoals: [],
    debts: [],
    settings: baseSettings({ noDebts: true, onHand: { amount: 1500, at: day(-1) } }),
  }),
  // Brand-new account: nothing at all.
  empty: () => ({ transactions: [], recurringItems: [], savingsGoals: [], debts: [], settings: baseSettings() }),
  // A year of history: lots of rows.
  many: () => ({
    transactions: [...weeklyIncome(52), ...spending(365, 4)],
    recurringItems: RECURRING(),
    savingsGoals: [],
    debts: DEBTS(),
    plannedExpenses: [
      ...PLANNED(),
      { id: 'pl-long', name: 'Replace the whole kitchen countertop and backsplash before the holidays', low: 2400, high: 5200, urgency: 'later', how: 'save', saved: 0, category: 'Housing' },
      { id: 'pl-done', name: 'Glasses', low: 180, urgency: 'soon', how: 'cash', saved: 0, doneAt: day(-20), paid: 210, category: 'Healthcare' },
    ],
    expectedIncome: [
      { id: 'ex-1', name: 'Tax refund', amount: 1400, date: '', createdAt: day(-10) },
      { id: 'ex-2', name: 'Security deposit back from the old apartment landlord', amount: 650, date: day(12), createdAt: day(-30) },
      { id: 'ex-3', name: 'Bonus', amount: 500, date: day(-40), createdAt: day(-60), receivedAt: day(-5), received: 480, txnId: 'none' },
    ],
    settings: baseSettings({ onHand: { amount: 900, at: day(-3) } }),
  }),
};

export const ACCOUNT = { sessionId: 'e2e-session', email: 'tester@example.com', username: 'tester', admin: false, plaid: false, ai: true, cloud: true };

/**
 * Mock every /api call. `data` is what /api/load returns. Saves land in `saves` and become the
 * cloud copy, like the real server.
 */
export async function mockApi(page, data, { account = ACCOUNT, ai, hang = [] } = {}) {
  const saves = [];
  const aiCalls = [];
  let cloud = { ...data, updatedAt: NOW.getTime() - 60_000 };
  await page.route('**/api/**', async (route) => {
    const url = new URL(route.request().url());
    const path = url.pathname.replace(/^\/api\//, '');
    const json = (body, status = 200) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
    if (hang.includes(path)) return undefined; // never answered
    if (path === 'auth/me') return json({ account });
    if (path === 'load') return json({ data: cloud });
    if (path === 'save') {
      const body = route.request().postDataJSON();
      saves.push(body.data);
      cloud = body.data;
      return json({ ok: true });
    }
    if (path === 'backups') return json({ backups: [] });
    if (path === 'ai') {
      if (!ai) return json({ error: 'AI off in tests' }, 503);
      const body = route.request().postDataJSON();
      aiCalls.push(body);
      // A handler can answer with an error: { __status: 503, error: 'busy' }.
      const { __status, ...out } = (await ai(body)) || {};
      return json(out, __status || 200);
    }
    return json({ ok: true });
  });
  saves.aiCalls = aiCalls;
  return saves;
}

/** Open the app signed in with a data set, a style and a colour mode. */
/**
 * `seen` is the last version the person saw What's new for (localStorage); it defaults to the
 * current version so the notice stays out of the way. Pass null to leave it unset.
 */
/**
 * `now` moves the clock (default NOW, which is during Hanukkah 2026). The holiday hello for the
 * default date is marked as already seen so it stays out of other tests' notices.
 */
export async function openApp(page, { scenario = 'full', data, style = 'aura', mode = 'light', route = '', ai, account, hang, seen = CHANGELOG[0].version, now = NOW } = {}) {
  const payload = data ?? SCENARIOS[scenario]();
  await page.clock.install({ time: now }); // starts at NOW and keeps running
  const saves = await mockApi(page, payload, { ai, hang, ...(account ? { account } : {}) });
  await page.addInitScript(([s, m, v]) => {
    if (sessionStorage.getItem('e2e-init')) return; // keep what the test changed across reloads
    sessionStorage.setItem('e2e-init', '1');
    localStorage.setItem('financeos_style', s);
    localStorage.setItem('financeos_theme', m);
    if (v) localStorage.setItem('financeos-seen-version', v);
    localStorage.setItem('financeos-holiday-greeted', 'hanukkah:2026');
  }, [style, mode, seen]);
  await page.goto(`/#/${route}`);
  await page.locator('[aria-label="Add transaction"]').first().waitFor({ state: 'attached' });
  return { saves, payload, aiCalls: saves.aiCalls };
}

/** Open folded cards (Settings, Debt, Plan) by their titles; ones already open are left alone. */
export async function unfold(page, ...titles) {
  for (const title of titles) {
    const row = page.locator('button.ux-fold').filter({ hasText: title }).first();
    await row.waitFor();
    if ((await row.getAttribute('aria-expanded')) !== 'true') await row.click();
  }
}

/** Collect uncaught errors and console errors for the whole test. */
export const test = base.extend({
  // The app scrolls smoothly (index.css). Playwright scrolls to a button and taps straight away, so on a
  // busy machine the page can still be moving between touch down and up, and the tap is lost.
  page: async ({ page }, use) => {
    await page.addInitScript(() => {
      const still = new CSSStyleSheet();
      still.replaceSync('html { scroll-behavior: auto !important; }');
      document.adoptedStyleSheets = [...document.adoptedStyleSheets, still];
    });
    await use(page);
  },
  errors: async ({ page }, use) => {
    const errors = [];
    page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
    page.on('console', (m) => {
      if (m.type() !== 'error') return;
      const text = m.text();
      // Mocked AI is deliberately unavailable; service worker registration is off in preview.
      if (/\/api\/ai|503|Failed to load resource/.test(text)) return;
      // Safari (WebKit) warns about this viewport key, which only Chrome and Android read; iOS ignores it.
      if (/Viewport argument key "interactive-widget"/.test(text)) return;
      errors.push(`console: ${text}`);
    });
    await use(errors);
  },
});

export { expect };
