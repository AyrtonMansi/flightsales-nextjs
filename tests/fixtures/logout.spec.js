import { expect, test } from '@playwright/test';
import { fixtureSession } from './auth-session.mjs';

test.beforeEach(async ({ page }) => {
  await page.addInitScript(session => {
    if (sessionStorage.getItem('logout-fixture')) return;
    sessionStorage.setItem('logout-fixture', 'ready');
    localStorage.setItem('sb-127-auth-token', JSON.stringify(session));
  }, fixtureSession());
  await page.route('**/auth/v1/logout*', route => route.fulfill({ status: 204 }));
});

test('a failed sign-out keeps the dashboard visible and allows retry', async ({ page }) => {
  const errors = [];
  page.on('pageerror', error => errors.push(error.name));
  await page.route('**/auth/v1/logout*', route => route.fulfill({
    status: 400, json: { message: 'Synthetic service failure' },
  }), { times: 1 });
  await page.goto('/dashboard?tab=saved');
  const signOut = page.locator('.fs-dash-hero').getByRole('button', { name: 'Sign out' });
  await signOut.click();
  await expect(page.locator('.fs-toast')).toContainText('Could not sign out');
  await expect(page).toHaveURL('/dashboard?tab=saved');
  await expect(signOut).toBeVisible();
  await signOut.click();
  await expect(page).toHaveURL('/');
  await expect(page.getByRole('button', { name: 'Account menu' })).toHaveCount(0);
  expect(errors).toEqual([]);
});

test('signing out while browsing rechecks access on Back to a saved dashboard tab', async ({ page }) => {
  await page.goto('/dashboard?tab=saved');
  await expect(page.getByRole('heading', { name: 'Saved aircraft' })).toBeVisible();
  await page.locator('.fs-nav-links').getByRole('link', { name: 'Buy', exact: true }).click();
  await expect(page).toHaveURL('/buy');
  await page.getByRole('button', { name: 'Account menu' }).click();
  await page.locator('#fs-account-menu').getByRole('button', { name: 'Sign out' }).click();
  await expect(page.getByRole('button', { name: 'Account menu' })).toHaveCount(0);
  await expect(page).toHaveURL('/buy');
  await page.goBack();
  await expect(page).toHaveURL(/\/login\?next=%2Fdashboard%3Ftab%3Dsaved$/);
  await expect(page.locator('form').getByRole('button', { name: 'Sign In' })).toBeVisible();
});
