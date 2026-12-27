/**
 * Forgot password: use the recovery code, or ask for a link from the sign-in screen, then open a reset link, choose a new
 * password and land in the app signed in. The server side is covered by passwordReset.test.js.
 */
import { test, expect, ACCOUNT, NOW, SCENARIOS } from './fixtures.js';

const TOKEN = 'a'.repeat(64);

async function mockSignedOut(page, { email = true } = {}) {
  const calls = [];
  let signedIn = false;
  await page.clock.install({ time: NOW });
  await page.route('**/api/**', async (route) => {
    const path = new URL(route.request().url()).pathname.replace(/^\/api\//, '');
    const json = (body, status = 200) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
    if (path === 'auth/me') return signedIn ? json({ account: ACCOUNT }) : json({ error: 'auth' }, 401);
    if (path === 'auth/recover') {
      const body = route.request().postDataJSON();
      calls.push(['recover', body]);
      if (body.code !== 'GOOD-CODE') return json({ error: 'bad_code' }, 400);
      signedIn = true;
      return json({ account: ACCOUNT, recovery: 'NEW2-CODE-HERE-ABCD' });
    }
    if (path === 'auth/forgot') { calls.push(['forgot', route.request().postDataJSON()]); return json({ ok: true, email }); }
    if (path === 'auth/reset') {
      const body = route.request().postDataJSON();
      calls.push(['reset', body]);
      if (body.token !== TOKEN) return json({ error: 'bad_link' }, 400);
      signedIn = true;
      return json({ account: ACCOUNT });
    }
    if (path === 'load') return json({ data: { ...SCENARIOS.full(), updatedAt: NOW.getTime() } });
    return json({ ok: true });
  });
  return calls;
}

test('Forgot password sends a link without saying whether the account exists', async ({ page, errors }) => {
  const calls = await mockSignedOut(page);
  await page.goto('/');
  await page.getByLabel('Email or username').fill('me@example.com');
  await page.getByRole('button', { name: 'Forgot password?' }).click();
  await expect(page.getByLabel('Email or username')).toHaveValue('me@example.com');
  await page.getByRole('button', { name: 'No code?' }).click();
  await expect(page.getByLabel('Email or username')).toHaveValue('me@example.com');
  await page.getByRole('button', { name: /Send reset link/ }).click();
  await expect(page.getByText('Check your email')).toBeVisible();
  await expect(page.getByText(/If that account exists/)).toBeVisible();
  expect(calls).toEqual([['forgot', { login: 'me@example.com' }]]);
  await page.getByRole('button', { name: 'Back to sign in' }).click();
  await expect(page.getByRole('heading', { name: 'Sign in' })).toBeVisible();
  expect(errors).toEqual([]);
});

test('without reset emails it says to ask the owner for a link', async ({ page }) => {
  await mockSignedOut(page, { email: false });
  await page.goto('/');
  await page.getByRole('button', { name: 'Forgot password?' }).click();
  await page.getByRole('button', { name: 'No code?' }).click();
  await page.getByLabel('Email or username').fill('tester');
  await page.getByRole('button', { name: /Send reset link/ }).click();
  await expect(page.getByText(/Ask the person who invited you/)).toBeVisible();
});

test('a reset link sets a new password, signs in and leaves no token in the address', async ({ page, errors }) => {
  const calls = await mockSignedOut(page);
  await page.goto(`/#reset=${TOKEN}`);
  await expect(page.getByRole('heading', { name: 'Choose a new password' })).toBeVisible();
  const save = page.getByRole('button', { name: /Save and sign in/ });
  await page.getByLabel('New password').fill('short');
  await expect(save).toBeDisabled();
  await page.getByLabel('New password').fill('a-brand-new-password');
  await save.click();
  await page.locator('[aria-label="Add transaction"]').first().waitFor({ state: 'attached' });
  expect(calls.at(-1)).toEqual(['reset', { token: TOKEN, password: 'a-brand-new-password' }]);
  expect(page.url()).not.toContain(TOKEN);
  await expect(page.getByText('New password saved.')).toBeVisible();
  expect(errors).toEqual([]);
});

test('an expired link says so', async ({ page }) => {
  await mockSignedOut(page);
  await page.goto(`/#reset=${'b'.repeat(64)}`);
  await page.getByLabel('New password').fill('a-brand-new-password');
  await page.getByRole('button', { name: /Save and sign in/ }).click();
  await expect(page.getByRole('alert')).toHaveText(/expired or was already used/);
});

test('the recovery code sets a new password and shows the next code once', async ({ page, errors }) => {
  const calls = await mockSignedOut(page);
  await page.goto('/');
  await page.getByRole('button', { name: 'Forgot password?' }).click();
  await page.getByLabel('Email or username').fill('tester');
  await page.getByLabel('Recovery code').fill('GOOD-CODE');
  await page.getByLabel('New password').fill('a-brand-new-password');
  await page.getByRole('button', { name: /Save and sign in/ }).click();
  await expect(page.getByTestId('recovery-code')).toHaveText('NEW2-CODE-HERE-ABCD');
  expect(calls.at(-1)).toEqual(['recover', { login: 'tester', code: 'GOOD-CODE', password: 'a-brand-new-password' }]);
  // Copying can be blocked (inside Trailhead, right after signing in): the code is selected to copy by hand.
  await page.evaluate(() => Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: () => Promise.reject(new Error('blocked')) } }));
  await page.getByRole('button', { name: 'Copy code' }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Couldn’t copy it here' })).toBeVisible();
  expect(await page.evaluate(() => window.getSelection().toString().trim())).toBe('NEW2-CODE-HERE-ABCD');
  await page.getByRole('button', { name: 'I saved it' }).click();
  await expect(page.getByTestId('recovery-code')).toHaveCount(0);
  expect(errors).toEqual([]);
});
