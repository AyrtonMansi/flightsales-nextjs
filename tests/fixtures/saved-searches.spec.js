import { expect, test } from '@playwright/test';
import { fixtureSession, fixtureUser } from './auth-session.mjs';

const trigger = page => page.getByRole('button', { name: 'Saved searches', exact: true });
const panel = page => page.getByRole('dialog', { name: 'Saved searches' });

test('buyers save and replay a fresh smart search with manual filters and no email subscription', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 640 });
  await page.addInitScript(s => localStorage.setItem('sb-127-auth-token', JSON.stringify(s)), fixtureSession());
  let row;
  const requests = [];
  await page.route('**/rest/v1/saved_searches*', route => {
    const req = route.request();
    const params = new URL(req.url()).searchParams;
    if (req.method() === 'POST') {
      row = { ...req.postDataJSON(), id: 'first' };
      return route.fulfill({ status: 201, json: row });
    }
    requests.push([req.method(), params.get('user_id'), params.get('id')]);
    if (req.method() === 'DELETE') {
      row = null;
      return route.fulfill({ json: { id: 'first' } });
    }
    return route.fulfill({ json: row ? [row] : [] });
  });
  await page.goto('/buy?smoh=0&sort=price-asc&ifr=1');
  await expect(trigger(page)).toBeVisible();
  expect(requests).toHaveLength(0);
  await page.getByRole('textbox', { name: 'Search aircraft' }).fill('Cessna 182 in Brisbane under $300k');
  await trigger(page).click();
  const dialog = panel(page);
  await dialog.getByLabel('Search name').fill('Queensland shortlist');
  await dialog.getByRole('button', { name: 'Save search', exact: true }).click();
  const saved = dialog.getByRole('link', { name: 'Queensland shortlist' });
  await expect(saved).toBeVisible();
  expect(row).toMatchObject({ user_id: fixtureUser.id, frequency: 'off', name: 'Queensland shortlist' });
  expect(await dialog.evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
  await page.keyboard.press('Escape');
  await expect(trigger(page)).toBeFocused();
  await page.goto('/buy');
  await trigger(page).click();
  await saved.click();
  await expect(page).toHaveURL(/smoh=0/);
  expect(Object.fromEntries(new URL(page.url()).searchParams)).toEqual({
    q: '182', cat: 'Single Engine Piston', make: 'Cessna', state: 'QLD', price: '-300000',
    ifr: '1', smoh: '0', sort: 'price-asc',
  });
  await trigger(page).click();
  await dialog.getByRole('button', { name: 'Remove Queensland shortlist' }).click();
  await dialog.getByRole('button', { name: 'Confirm removal' }).click();
  await expect(dialog.getByText('No saved searches yet.')).toBeVisible();
  expect(requests.every(([, owner]) => owner === 'eq.' + fixtureUser.id)).toBe(true);
  expect(requests.at(-1)).toEqual(['DELETE', 'eq.' + fixtureUser.id, 'eq.first']);
});

test('a failed search save keeps the buyer’s name and supports retry', async ({ page }) => {
  await page.addInitScript(s => localStorage.setItem('sb-127-auth-token', JSON.stringify(s)), fixtureSession());
  let attempts = 0;
  await page.route('**/rest/v1/saved_searches*', route => {
    if (route.request().method() === 'GET') return route.fulfill({ json: [] });
    if (++attempts === 1) return route.fulfill({ status: 403, json: { message: 'Rejected' } });
    return route.fulfill({ status: 201, json: { id: 'second', ...route.request().postDataJSON() } });
  });
  await page.goto('/buy?make=Diamond&model=DA40');
  await trigger(page).click();
  const dialog = panel(page);
  const name = dialog.getByLabel('Search name');
  await name.fill('My DA40');
  const save = dialog.getByRole('button', { name: 'Save search', exact: true });
  await save.click();
  await expect(dialog.getByRole('alert')).toContainText('try again');
  await expect(name).toHaveValue('My DA40');
  await expect(dialog.getByRole('link')).toHaveCount(0);
  await save.click();
  await expect(dialog.getByRole('link', { name: 'My DA40' })).toHaveAttribute('href', '/buy?make=Diamond+Aircraft&model=DA40');
  await expect(save).toHaveCount(0);
});
