import { expect, test } from '@playwright/test';
import { fixtureSession, fixtureUser } from './auth-session.mjs';

async function signedIn(page, profile = {}) {
  await page.addInitScript(
    session => localStorage.setItem('sb-127-auth-token', JSON.stringify(session)),
    fixtureSession(),
  );
  const row = { id: fixtureUser.id, full_name: 'Fixture Pilot', role: 'private', account_type: 'private', ...profile };
  await page.route('**/rest/v1/profiles*', route => route.fulfill({ json: [row] }));
}

test('signed-out visitors return to Saved after login', async ({ page }) => {
  await page.goto('/dashboard?tab=saved');
  await expect(page).toHaveURL(/\/login\?next=%2Fdashboard%3Ftab%3Dsaved$/);
  await expect(page.locator('form').getByRole('button', { name: 'Sign In' })).toBeVisible();
});

test('unverified business remains in onboarding on mobile and can open its shortlist', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await signedIn(page, { account_type: 'business', pending_dealer: true });
  await page.goto('/dashboard?tab=bulk');
  await expect(page.getByRole('heading', { name: 'Verify your business' })).toBeVisible();
  await page.getByRole('button', { name: 'Saved aircraft', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Saved aircraft' })).toBeVisible();
  await expect(page.getByRole('button', { name: /Lead pipeline|Bulk import/ })).toHaveCount(0);
  await page.getByRole('button', { name: 'Back to verification' }).click();
  await expect(page.getByRole('heading', { name: 'Verify your business' })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(2);
});

test('dealer keeps the selected dashboard tab across reloads during public badge review', async ({ page }) => {
  await signedIn(page, {
    account_type: 'business', role: 'dealer', is_dealer: true,
    abn_verified_at: '2026-01-01T00:00:00Z', pending_dealer: true,
  });
  await page.goto('/dashboard?tab=saved');
  await expect(page.getByRole('heading', { name: 'Saved aircraft' })).toBeVisible();
  await page.getByRole('button', { name: 'Business profile' }).click();
  await expect(page).toHaveURL(/dashboard\?tab=business$/);
  await page.reload();
  await expect(page.getByText('Your dealer application is awaiting admin review.')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Bulk import' })).toBeVisible();
});

test('profile outage keeps account tools closed until retry loads the right account', async ({ page }) => {
  await signedIn(page, { account_type: 'business' });
  let unavailable = true;
  await page.route('**/rest/v1/profiles*', route => unavailable
    ? route.fulfill({ status: 503, json: { message: 'Unavailable' } })
    : route.fallback());
  await page.goto('/dashboard');
  await expect(page.getByRole('heading', { name: 'Account temporarily unavailable' })).toBeVisible({ timeout: 20000 });
  await expect(page.getByText('My FlightSales')).toHaveCount(0);
  unavailable = false;
  await page.getByRole('button', { name: 'Try again' }).click();
  await expect(page.getByRole('heading', { name: 'Verify your business' })).toBeVisible();
});

test('suspension overrides both admin and seller workspaces', async ({ page }) => {
  await signedIn(page, { role: 'admin', suspended_at: '2026-01-01T00:00:00Z' });
  for (const path of ['/admin', '/dashboard', '/sell']) {
    await page.goto(path);
    await expect(page.getByRole('heading', { name: 'Account suspended' })).toBeVisible();
    await expect(page.getByText(/Admin control centre|My FlightSales|Step 1: Aircraft Details/)).toHaveCount(0);
  }
});
