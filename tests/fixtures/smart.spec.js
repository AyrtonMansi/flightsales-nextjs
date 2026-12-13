import { test, expect } from '@playwright/test';

const query = 'Show me a Cessna 182 in Brisbane under $300k';

test('a shared smart link returns the filtered listing in raw HTML', async ({ request }) => {
  const response = await request.get('/buy?smart=' + encodeURIComponent(query));
  const params = new URL(response.url()).searchParams;
  expect(Object.fromEntries(params)).toMatchObject({q:'182', make:'Cessna', state:'QLD', price:'-300000'});
  expect(params.has('smart')).toBe(false);
  const html = await response.text();
  expect(html).toContain('Test Cessna 182');
  expect(html).not.toContain('Test Cirrus SR22');
});

test('smart search previews, replaces and submits a draft on mobile', async ({ page }) => {
  await page.setViewportSize({width:390, height:844});
  await page.goto('/buy');
  const field = page.getByRole('textbox', {name:'Search aircraft', exact:true});
  await field.fill(query);
  await expect(page.locator('.fs-card')).toHaveCount(1);
  await expect(page.locator('.fs-card-title-link')).toContainText('Cessna');
  await field.fill('Cirrus SR22 with less than 1,000 hours');
  await page.getByRole('button', {name:'Run smart search'}).click();
  await expect(page.locator('.fs-card-title-link')).toContainText('Cirrus');
  await expect(page).toHaveURL(/hours=1000/);
  expect(new URL(page.url()).searchParams.has('price')).toBe(false);
});

test('search, hours and sorting stay in sync across reloads', async ({ page }) => {
  await page.goto('/buy');
  const filters = page.getByRole('complementary', { name: 'Filters' });
  const groups = filters.getByRole('button', { expanded: false });
  await expect(groups).toHaveCount(9);
  await filters.getByRole('button', { name: /Engine & hours/ }).click();
  await filters.getByRole('spinbutton', { name: /Total airframe hours/ }).fill('900');
  await page.getByRole('combobox', { name: 'Sort by' }).selectOption('price-asc');
  await page.getByRole('textbox', { name: 'Search aircraft' }).fill(query);
  await page.getByRole('button', { name: 'Run smart search' }).click();
  await expect(page.locator('.fs-results-count')).toHaveText('1 result');
  await expect(page.getByRole('textbox', { name: 'Search aircraft' })).toHaveValue(query);
  await expect(page).toHaveURL(/price=-300000/);
  expect(Object.fromEntries(new URL(page.url()).searchParams)).toMatchObject({
    hours: '900', make: 'Cessna', state: 'QLD', sort: 'price-asc',
  });
  await page.reload();
  await expect(page.locator('.fs-card-title-link')).toHaveText('Test Cessna 182');
  await page.getByRole('button', { name: /Remove filter: Total airframe hours/ }).click();
  await expect(page).not.toHaveURL(/hours=/);
  await page.getByRole('button', { name: 'Clear all' }).click();
  await expect(page).toHaveURL('/buy?sort=price-asc');
});

test('mobile filters keep typed intent, discard cancelled changes and apply selections once', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/buy');
  const open = page.getByRole('button', { name: /^Filters/ });
  const sheet = page.getByRole('dialog', { name: 'Filters' });
  await page.getByRole('textbox', { name: 'Search aircraft' }).fill('Cessna 182');
  await open.click();
  await expect(sheet).toBeVisible();
  await expect(page.getByRole('complementary', { name: 'Filters' })).toHaveCount(0);
  await sheet.getByRole('button', { name: /Seller & condition/ }).click();
  await sheet.getByLabel('Private seller').check();
  await page.keyboard.press('Escape');
  await expect(open).toBeFocused();
  await expect(page).toHaveURL(/make=Cessna/);
  await expect(page).not.toHaveURL(/private=/);
  await open.click();
  await sheet.getByRole('button', { name: /Engine & hours/ }).click();
  await sheet.getByRole('spinbutton', { name: /Hours since major overhaul/ }).fill('0');
  await sheet.getByRole('button', { name: /Show .* aircraft|Apply filters/ }).click();
  await expect(sheet).toHaveCount(0);
  await expect(page).toHaveURL(/smoh=0/);
  const reveal = page.getByRole('button', { name: /^\+\d+ more$/ });
  await reveal.click();
  await expect(page.getByRole('button', { name: /Remove filter: Hrs since overhaul/ })).toBeVisible();
  await expect(page).toHaveURL(/make=Cessna/);
  await expect(page.locator('.fs-card-title-link')).toHaveText('Test Cessna 182');
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(1);
});
