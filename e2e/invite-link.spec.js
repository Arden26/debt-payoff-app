/**
 * One-time invite links: the owner makes one in the admin panel; opening it offers "Create your
 * account" with any email. The server side is covered by inviteLinks.test.js.
 */
import { test, expect, ACCOUNT, NOW, SCENARIOS } from './fixtures.js';

const TOKEN = 'c'.repeat(64);

async function mock(page, { signedIn = false } = {}) {
  const calls = [];
  let account = signedIn ? { ...ACCOUNT, admin: true } : null;
  let links = [];
  await page.clock.install({ time: NOW });
  await page.route('**/api/**', async (route) => {
    const path = new URL(route.request().url()).pathname.replace(/^\/api\//, '');
    const json = (body, status = 200) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
    if (path === 'auth/me') return account ? json({ account }) : json({ error: 'auth' }, 401);
    if (path === 'auth/invite') return route.request().postDataJSON().token === TOKEN ? json({ ok: true }) : json({ error: 'bad_invite' }, 400);
    if (path === 'auth/signup') {
      calls.push(route.request().postDataJSON());
      account = ACCOUNT;
      return json({ account });
    }
    if (path === 'admin') {
      if (route.request().method() === 'GET') {
        return json({
          totals: { accounts: 1, new7: 0, active7: 1, active30: 1, logins30: 1, newFeedback: 0 },
          days: [], series: { signups: [], logins: [], active: [] }, features: [], accounts: [], feedback: [], invites: [], aiAccess: [], inviteLinks: links, signupMode: 'invite',
          requests: [{ email: 'friend@example.com', username: 'friend', created_at: NOW.getTime() }],
        });
      }
      const body = route.request().postDataJSON();
      calls.push(body);
      links = body.action === 'invite_link' ? [{ id: 'h1', created_at: NOW.getTime() }] : [];
      return json({ ok: true, url: `https://app.test/#invite=${TOKEN}` });
    }
    if (path === 'load') return json({ data: { ...SCENARIOS.full(), updatedAt: NOW.getTime() } });
    return json({ ok: true });
  });
  return calls;
}

test('an invite link opens Create your account and signs the person up', async ({ page, errors }) => {
  const calls = await mock(page);
  await page.goto(`/#invite=${TOKEN}`);
  await expect(page.getByRole('heading', { name: 'Create your account' })).toBeVisible();
  await expect(page.getByText(/You’ve been invited/)).toBeVisible();
  await page.getByLabel('Email').fill('new@example.com');
  await page.getByLabel('Username').fill('newbie');
  await page.getByLabel('Password').fill('a-brand-new-password');
  await page.getByRole('button', { name: /Create account/ }).click();
  await page.locator('[aria-label="Add transaction"]').first().waitFor({ state: 'attached' });
  expect(calls).toEqual([{ email: 'new@example.com', username: 'newbie', password: 'a-brand-new-password', invite: TOKEN }]);
  expect(page.url()).not.toContain(TOKEN);
  await expect(page.getByText('You’re already signed in.')).toHaveCount(0);
  expect(errors).toEqual([]);
});

test('a used invite link says so before the form is filled in', async ({ page }) => {
  await mock(page);
  await page.goto(`/#invite=${'d'.repeat(64)}`);
  await expect(page.getByRole('alert')).toHaveText(/expired or was already used/);
});

test('opened while signed in, the link is left unused', async ({ page }) => {
  const calls = await mock(page, { signedIn: true });
  await page.goto(`/#invite=${TOKEN}`);
  await expect(page.getByText('You’re already signed in.')).toBeVisible();
  expect(page.url()).not.toContain(TOKEN);
  expect(calls).toEqual([]);
});

test('the owner makes a link and can cancel it', async ({ page, errors }) => {
  const calls = await mock(page, { signedIn: true });
  await page.goto('/#/admin');
  await page.getByRole('tab', { name: 'People' }).click();
  await page.getByRole('button', { name: 'Make invite link' }).click();
  await expect(page.getByTestId('invite-url')).toHaveText(`https://app.test/#invite=${TOKEN}`);
  await expect(page.getByText('Unused link')).toBeVisible();
  await page.getByRole('button', { name: /Cancel invite link/ }).click();
  await expect(page.getByText('Unused link')).toHaveCount(0);
  await expect(page.getByTestId('invite-url')).toHaveCount(0);
  expect(calls.map((c) => c.action)).toEqual(['invite_link', 'invite_link_revoke']);
  expect(errors).toEqual([]);
});

test('ask first: sends a request and says so', async ({ page, errors }) => {
  await page.clock.install({ time: NOW });
  await page.route('**/api/**', async (route) => {
    const path = new URL(route.request().url()).pathname.replace(/^\/api\//, '');
    const json = (body, status = 200) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
    if (path === 'auth/me') return json({ error: 'auth', signup: 'approval' }, 401);
    if (path === 'auth/signup') return json({ requested: true });
    return json({ ok: true });
  });
  await page.goto('/');
  await page.getByRole('button', { name: 'Ask to join' }).click();
  await page.getByLabel('Email').fill('new@example.com');
  await page.getByLabel('Username').fill('newbie');
  await page.getByLabel('Password').fill('a-brand-new-password');
  await page.getByRole('button', { name: /Send request/ }).click();
  await expect(page.getByRole('heading', { name: 'Request sent' })).toBeVisible();
  expect(errors).toEqual([]);
});

test('the owner switches who can join and approves a request', async ({ page, errors }) => {
  const calls = await mock(page, { signedIn: true });
  await page.goto('/#/admin');
  await page.getByRole('tab', { name: /People/ }).click();
  await page.getByRole('radio', { name: /Ask me first/ }).click();
  await expect.poll(() => calls.at(-1)).toEqual({ action: 'signup_mode', mode: 'approval' });
  await page.getByRole('radio', { name: /Open to everyone/ }).click();
  await page.getByRole('button', { name: 'Open to everyone', exact: true }).click();
  await expect.poll(() => calls.at(-1)).toEqual({ action: 'signup_mode', mode: 'open' });
  await page.getByRole('button', { name: 'Approve friend@example.com' }).click();
  await expect.poll(() => calls.at(-1)).toEqual({ action: 'request_approve', email: 'friend@example.com' });
  expect(errors).toEqual([]);
});
