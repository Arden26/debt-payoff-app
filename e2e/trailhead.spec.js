/**
 * Sign in with Trailhead: the button, the first time back, connecting in Settings, combining two
 * accounts, and the one-time note. The server side is covered by trailhead.test.js.
 */
import { test, expect, ACCOUNT, NOW, SCENARIOS } from './fixtures.js';

const status = { linked: false, email: null, merge: null };
const plan = (keepId = 'a', on = true) => ({
  accounts: [
    { id: 'a', name: '@penny', email: 'p@x.test', counts: { transactions: 120, debts: 3, bills: 6, goals: 1, owed: 4200 } },
    { id: 'b', name: '@penny.two', email: 'q@x.test', counts: { transactions: 8, debts: 1, bills: 0, goals: 0, owed: 480 } },
  ],
  keepId, forced: false, joined: on ? 3 : 2, banks: ['Ally'], after: { transactions: 126, debts: on ? 3 : 4, bills: 6, goals: 1, owed: 4200 }, seen: { a: 1, b: 2 },
  matches: [
    { key: 'debts:d2', list: 'debts', strength: 'maybe', combine: on, keep: { label: 'Chase card', amount: 500, date: '' }, other: { label: 'Chase card', amount: 480, date: '' } },
    { key: 'transactions:t2', list: 'transactions', strength: 'likely', combine: true, keep: { label: 'Trader Joe’s', amount: 46.2, date: '2026-12-01' }, other: { label: 'Trader Joe’s', amount: 46.2, date: '2026-12-01' } },
  ],
});

async function mock(page, { account = null, answers = {}, trailhead = true } = {}) {
  const calls = [];
  let current = account;
  await page.clock.install({ time: NOW });
  await page.route('**/api/**', async (route) => {
    const path = new URL(route.request().url()).pathname.replace(/^\/api\//, '');
    const body = route.request().method() === 'POST' ? route.request().postDataJSON() : null;
    const json = (out, code = 200) => route.fulfill({ status: code, contentType: 'application/json', body: JSON.stringify(out) });
    if (path.startsWith('auth/') && path !== 'auth/me') calls.push([path.slice(5), body]);
    if (path === 'save') calls.push(['save', body.data.settings]);
    if (answers[path]) return json(...[answers[path](body)].flat());
    if (path === 'auth/me') return current ? json({ account: current }) : json({ error: 'auth', signup: 'open', trailhead }, 401);
    if (['auth/login', 'auth/signup', 'auth/reset'].includes(path)) { current = { ...ACCOUNT, trailhead: { linked: true, notice: false } }; return json({ account: current, ...(path === 'auth/reset' ? { recovery: 'NEW2-CODE-HERE-ABCD' } : {}) }); }
    if (path === 'auth/trailhead/status') return json(status);
    if (path === 'load') return json({ data: { ...SCENARIOS.full(), updatedAt: NOW.getTime() } });
    return json({ ok: true });
  });
  return calls;
}
const signedIn = { ...ACCOUNT, trailhead: { linked: false, notice: false } };
const inApp = (page) => page.locator('[aria-label="Add transaction"]').first().waitFor({ state: 'attached' });

test('the button is there only when the server has it', async ({ page, errors }) => {
  await mock(page);
  await page.goto('/');
  await expect(page.getByRole('button', { name: 'Sign in with Trailhead' })).toBeVisible();
  await page.unrouteAll({ behavior: 'ignoreErrors' });
  await page.route('**/api/**', (r) => r.fulfill({ status: 401, contentType: 'application/json', body: '{"error":"auth","signup":"invite"}' }));
  await page.goto('/?again');
  await expect(page.getByRole('heading', { name: 'Sign in' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Sign in with Trailhead' })).toHaveCount(0);
  expect(errors).toEqual([]);
});

test('a refusal says so and leaves the password sign-in there', async ({ page }) => {
  await mock(page);
  await page.goto('/?trailhead=denied');
  await expect(page.getByRole('alert')).toHaveText(/didn’t let you in/);
  await expect(page.getByLabel('Password')).toBeVisible();
  expect(page.url()).not.toContain('trailhead');
});

test('first time back: signing in once connects the account', async ({ page, errors }) => {
  const calls = await mock(page, { answers: { 'auth/trailhead/person': () => ({ email: 'me@trailhead.test', name: 'Me', existingOnly: false, invite: null }) } });
  await page.goto('/?trailhead=new');
  await expect(page.getByText('me@trailhead.test')).toBeVisible();
  await page.getByLabel('Email or username').fill('penny');
  await page.getByLabel('FinanceOS password').fill('a-long-password');
  await page.getByRole('button', { name: /Connect and sign in/ }).click();
  await inApp(page);
  expect(calls).toContainEqual(['login', { login: 'penny', password: 'a-long-password', trailhead: true }]);
  expect(errors).toEqual([]);
});

test('first time back: someone new needs no password', async ({ page }) => {
  const calls = await mock(page, { answers: { 'auth/trailhead/person': () => ({ email: 'me@trailhead.test', name: 'Me', existingOnly: false, invite: null }) } });
  await page.goto('/?trailhead=new');
  await page.getByRole('button', { name: 'I’m new here' }).click();
  await expect(page.getByLabel('Email')).toHaveValue('me@trailhead.test');
  await page.getByLabel('Username').fill('newbie');
  await page.getByRole('button', { name: /Create account/ }).click();
  await inApp(page);
  expect(calls).toContainEqual(['signup', { email: 'me@trailhead.test', username: 'newbie', password: null, trailhead: true }]);
});

test('Settings asks for the password before going to Trailhead', async ({ page, errors }) => {
  const calls = await mock(page, { account: signedIn, answers: { 'auth/trailhead/connect': () => ({ url: '/?trailhead=connected#/settings' }) } });
  await page.goto('/#/settings');
  await page.getByRole('button', { name: /Trailhead Connect/ }).click();
  await page.getByLabel('Your FinanceOS password').fill('a-long-password');
  await page.waitForLoadState('networkidle');
  await page.getByRole('button', { name: 'Continue to Trailhead' }).click();
  await expect(page.getByText('Trailhead Connect is on', { exact: true }).first()).toBeVisible();
  expect(calls).toContainEqual(['trailhead/connect', { password: 'a-long-password' }]);
  expect(errors).toEqual([]);
});

for (const admin of [false, true]) {
  test(`Settings ${admin ? 'never promises the owner a way back' : 'says Trailhead is a way back'}`, async ({ page }) => {
    await mock(page, { account: { ...signedIn, admin } });
    await page.goto('/#/settings');
    await page.getByRole('button', { name: /Trailhead Connect/ }).click();
    await expect(page.getByText(/If your Trailhead already has another/)).toBeVisible();
    await expect(page.getByText(/one recovery key gets you back in here too/)).toHaveCount(admin ? 0 : 1);
    await expect(page.getByText(/keep your FinanceOS recovery code/)).toHaveCount(admin ? 1 : 0);
  });
}

test('combining: prove, choose, look, then do it', async ({ page, errors }) => {
  const calls = await mock(page, {
    account: signedIn,
    answers: {
      'auth/trailhead/merge_open': (b) => (b.proof === 'the-other-one' ? { ok: true } : [{ error: 'wrong_proof' }, 403]),
      'auth/trailhead/merge_preview': (b) => plan(b.keepId, b.choices['debts:d2'] ?? false),
    },
  });
  await page.goto('/?trailhead=merge#/settings');
  const sheet = page.getByRole('dialog');
  await sheet.getByLabel(/other account’s password/).fill('nope');
  await sheet.getByRole('button', { name: 'Continue' }).click();
  await expect(sheet.getByRole('alert')).toHaveText(/isn’t the other account’s/);
  await sheet.getByLabel(/other account’s password/).fill('the-other-one');
  await sheet.getByRole('button', { name: 'Continue' }).click();
  await expect(sheet.getByRole('radio', { name: /@penny 120/ })).toBeChecked();
  await sheet.getByRole('switch', { name: 'Chase card is the same' }).click();
  await expect(sheet.getByTestId('combine-after')).toContainText('3 duplicates left out');
  await expect(sheet.getByText(/Connect Ally again/)).toBeVisible();
  await page.waitForLoadState('networkidle');
  await sheet.getByRole('button', { name: 'Combine into @penny', exact: true }).click();
  await expect(page.getByText('Accounts combined')).toBeVisible();
  expect(calls.find(([p]) => p === 'trailhead/merge')[1]).toEqual({ keepId: 'a', choices: { 'debts:d2': true }, seen: { a: 1, b: 2 } });
  expect(errors.filter((e) => !/403/.test(e))).toEqual([]);
});

test('the combine sheet fits a small phone', async ({ page }) => {
  await mock(page, { account: signedIn, answers: { 'auth/trailhead/merge_preview': (b) => plan(b.keepId) } });
  await page.setViewportSize({ width: 320, height: 640 });
  await page.goto('/?trailhead=merge#/settings');
  const sheet = page.getByRole('dialog');
  await sheet.getByLabel(/other account’s password/).fill('x');
  await sheet.getByRole('button', { name: 'Continue' }).click();
  await sheet.getByRole('button', { name: /Combine into/ }).scrollIntoViewIfNeeded();
  await expect(sheet.getByRole('button', { name: /Combine into/ })).toBeInViewport();
  expect(await sheet.evaluate((el) => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
});

test('a combined account can be undone for 30 days', async ({ page }) => {
  const merge = { id: 'm1', name: '@penny.two', at: NOW.getTime() - 86400000, until: NOW.getTime() + 29 * 86400000 };
  const calls = await mock(page, { account: { ...signedIn, trailhead: { linked: true, notice: false } }, answers: { 'auth/trailhead/status': () => ({ linked: true, email: 'me@trailhead.test', merge }) } });
  await page.goto('/#/settings');
  await page.waitForLoadState('networkidle');
  await page.getByRole('button', { name: 'Undo', exact: true }).click();
  await page.getByRole('button', { name: 'Undo combining' }).click();
  await expect(page.getByText('Two accounts again')).toBeVisible();
  expect(calls).toContainEqual(['trailhead/merge_undo', { id: 'm1' }]);
});

test('the note shows once, only when switched on', async ({ page }) => {
  const calls = await mock(page, { account: { ...signedIn, trailhead: { linked: false, notice: true } } });
  await page.goto('/');
  await expect(page.getByText('New: Trailhead Connect')).toBeVisible();
  await page.getByRole('button', { name: 'Connect', exact: true }).click();
  await expect(page.getByRole('button', { name: /Trailhead Connect/ })).toBeVisible();
  await expect(page.getByText('New: Trailhead Connect', { exact: true })).toHaveCount(0);
  await page.clock.runFor(1500);
  await expect.poll(() => calls.filter(([p, s]) => p === 'save' && s.trailheadTold).length).toBeGreaterThan(0);
});

test('forgot password: Trailhead comes after the recovery code, then a new password', async ({ page, errors }) => {
  const calls = await mock(page);
  await page.goto('/');
  await page.getByRole('button', { name: 'Forgot password?' }).click();
  await expect(page.getByLabel('FinanceOS recovery code')).toBeVisible();
  await expect(page.getByText('Connected to Trailhead? Sign in with it, or use your Trailhead recovery key there, and choose a new password.')).toBeVisible();
  await page.waitForLoadState('networkidle');
  await page.route('**/api/auth/trailhead/start?for=reset', (r) => r.fulfill({ contentType: 'text/html', body: 'Trailhead' }));
  const [start] = await Promise.all([page.waitForRequest('**/api/auth/trailhead/start?for=reset'), page.getByRole('button', { name: 'Sign in with Trailhead' }).click()]);
  expect(start.isNavigationRequest()).toBe(true);
  await page.goto('/?trailhead=reset#/dashboard');
  await expect(page.getByRole('heading', { name: 'Choose a new password' })).toBeVisible();
  await page.getByLabel('New password').fill('short');
  await expect(page.getByRole('button', { name: /Save and sign in/ })).toBeDisabled();
  await page.getByLabel('New password').fill('a-brand-new-one');
  await page.getByRole('button', { name: /Save and sign in/ }).click();
  await expect(page.getByText('NEW2-CODE-HERE-ABCD')).toBeVisible();
  expect(calls).toContainEqual(['reset', { trailhead: true, password: 'a-brand-new-one' }]);
  expect(errors).toEqual([]);
});

test('forgot password: a refusal says what to do instead', async ({ page }) => {
  await mock(page);
  await page.goto('/?trailhead=noreset');
  await expect(page.getByRole('alert')).toHaveText(/isn’t connected to an account it can reset here.*Use your FinanceOS recovery code/);
});

test('at another address the button is a way to the main one', async ({ page }) => {
  await mock(page, { trailhead: 'elsewhere' });
  await page.goto('/');
  const link = page.getByRole('link', { name: 'financeos.spotterlink.app' });
  await expect(link).toHaveAttribute('href', 'https://financeos.spotterlink.app/');
  await expect(page.getByText(/hasn’t saved yet/)).toBeVisible();
  await expect(page.getByRole('button', { name: 'Sign in with Trailhead' })).toHaveCount(0);
  await page.getByRole('button', { name: 'Forgot password?' }).click();
  await expect(link).toBeVisible();
});

test('I have another account: both passwords, then pick which to keep', async ({ page, errors }) => {
  const calls = await mock(page, {
    account: { ...signedIn, trailhead: { linked: true, notice: false } },
    answers: {
      'auth/trailhead/status': () => ({ linked: true, email: 'me@trailhead.test', merge: null }),
      'auth/trailhead/merge_other': (b) => (b.password === 'the-other-one' ? { ok: true } : [{ error: 'wrong' }, 403]),
      'auth/trailhead/merge_preview': (b) => plan(b.keepId),
    },
  });
  await page.goto('/#/settings');
  await page.getByRole('button', { name: /Trailhead Connect/ }).click();
  await page.getByRole('button', { name: 'I have another account' }).click();
  await page.getByLabel('The other account’s email or username').fill('penny.two');
  await page.getByLabel('The other account’s password').fill('nope');
  await page.getByLabel('This account’s password').fill('a-long-password');
  await page.getByRole('button', { name: 'Continue', exact: true }).click();
  await expect(page.getByText(/isn’t the other account’s/)).toBeVisible();
  await page.getByLabel('The other account’s password').fill('the-other-one');
  await page.getByRole('button', { name: 'Continue', exact: true }).click();
  await expect(page.getByRole('dialog').getByText('Which account do you keep?')).toBeVisible();
  expect(calls.filter(([p]) => p === 'trailhead/merge_other')).toHaveLength(2);
  expect(errors.filter((e) => !/403/.test(e))).toEqual([]);
});
