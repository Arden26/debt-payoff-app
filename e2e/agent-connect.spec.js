import { expect } from '@playwright/test';
import { test } from './fixtures.js';
import { consentPage, page as shell } from '../server/connectPage.js';

/** The Allow page an agent app opens (served by workers/mcp), in a real browser. */

const DETAILS = { clientName: 'Claude', clientDomain: '', redirectHost: 'claude.ai', redirectIsLoopback: false };

async function openAllow(page, user) {
  const posts = [];
  await page.route('https://connector.test/authorize', async (route) => {
    const req = route.request();
    if (req.method() === 'POST') {
      posts.push(Object.fromEntries(new URLSearchParams(req.postData())));
      await new Promise((r) => { setTimeout(r, 400); }); // a slow phone connection
      return route.fulfill({ contentType: 'text/html', body: 'Back in Claude' });
    }
    const res = shell('Connect', consentPage(DETAILS, 'h1', 'https://connector.test/authorize', null, user));
    return route.fulfill({ status: 200, headers: Object.fromEntries(res.headers), body: await res.text() });
  });
  await page.goto('https://connector.test/authorize');
  return posts;
}

test('the keyboard’s Go key allows, never denies', async ({ page, errors }) => {
  const posts = await openAllow(page);
  await page.getByLabel('Email or username').fill('arden');
  await page.getByLabel('Password').fill('secret');
  await page.getByLabel('Password').press('Enter');
  await expect(page.getByText('Back in Claude')).toBeVisible();
  expect(posts).toEqual([{ decision: 'approve', handle: 'h1', login: 'arden', password: 'secret' }]);
  expect(errors).toEqual([]);
});

test('tapping Allow twice connects once', async ({ page, errors }) => {
  const posts = await openAllow(page, { id: 'u1', email: 'arden@example.com' });
  await page.getByRole('button', { name: 'Allow', exact: true }).dblclick();
  await expect(page.getByText('Back in Claude')).toBeVisible();
  expect(posts).toEqual([{ decision: 'allow', handle: 'h1' }]);
  expect(errors).toEqual([]);
});

test('Deny still denies', async ({ page }) => {
  const posts = await openAllow(page, { id: 'u1', email: 'arden@example.com' });
  await page.getByRole('button', { name: 'Deny' }).click();
  await expect(page.getByText('Back in Claude')).toBeVisible();
  expect(posts).toEqual([{ decision: 'deny', handle: 'h1' }]);
});
