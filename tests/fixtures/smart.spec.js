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
