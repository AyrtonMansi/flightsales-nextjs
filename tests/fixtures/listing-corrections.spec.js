import { expect, test } from '@playwright/test';
import { fixtureSession, fixtureUser } from './auth-session.mjs';

const listing = {
  id: '20000000-0000-0000-0000-000000000008', title: 'Fixture 182',
  user_id: fixtureUser.id, city: 'Brisbane', price: 180000, ttaf: 122.5, eng_hours: 0,
  images: ['/images/jet-ascent-sky.webp'], specs: { photos_pending: false, seats: 4 }, status: 'rejected',
  rejection_reason: 'Please replace the blurry exterior photo.',
  updated_at: '2026-12-01T01:00:00Z',
};

async function openEditor(page, { dealer = false, failUpload = 0, stale = false, draft = false } = {}) {
  const profile = dealer
    ? { role: 'dealer', account_type: 'business', is_dealer: true, dealer_id: 'dealer', abn_verified_at: '2026-01-01' }
    : { role: 'private', account_type: 'private' };
  const stock = draft ? { ...listing, status: 'pending', rejection_reason: null, images: [],
    specs: { ...listing.specs, photos_pending: true } } : listing;
  const uploads = [];
  const writes = [];
  await page.addInitScript(s => localStorage.setItem('sb-127-auth-token', JSON.stringify(s)), fixtureSession());
  await page.route('**/rest/v1/profiles*', r => r.fulfill({ json: [{ id: fixtureUser.id, full_name: 'Fixture pilot', ...profile }] }));
  await page.route('**/rest/v1/aircraft?*', r => {
    const req = r.request();
    if (req.method() === 'OPTIONS') return r.fulfill({ status: 200 });
    if (req.method() === 'GET') return r.fulfill({ headers: { 'content-range': '0-0/1' }, json: [stock] });
    const body = req.postDataJSON();
    writes.push({ method: req.method(), params: new URL(req.url()).searchParams, body });
    return stale ? r.fulfill({ status: 406, json: { code: 'PGRST116', message: 'No matching row' } })
      : r.fulfill({ json: { ...stock, ...body } });
  });
  await page.route('**/storage/v1/object/aircraft-images/**', r => {
    if (r.request().method() === 'OPTIONS') return r.fulfill({ status: 200 });
    uploads.push(new URL(r.request().url()).pathname.split('/aircraft-images/')[1]);
    return uploads.length === failUpload
      ? r.fulfill({ status: 400, json: { message: 'Fixture failure' } })
      : r.fulfill({ json: { Key: 'stored' } });
  });
  await page.goto('/dashboard?tab=listings');
  await page.getByRole('button', { name: draft ? 'Add photos' : 'Edit', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Edit listing' });
  await expect(dialog).toBeVisible();
  const buffer = Buffer.from(await page.evaluate(() => document.createElement('canvas').toDataURL('image/jpeg').split(',')[1]), 'base64');
  const choose = (...names) => dialog.locator('input[type=file]').setInputFiles(names.map(name => ({ name, mimeType: 'image/jpeg', buffer })));
  return { dialog, choose, uploads, writes };
}

test('owner can replace photos and resubmit the same listing after an interrupted upload', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 740 });
  const { dialog, choose, uploads, writes } = await openEditor(page, { failUpload: 2 });
  await expect(dialog).toContainText(listing.rejection_reason);
  await dialog.getByLabel('Description').fill('Clearer exterior and cabin photos.');
  await choose('exterior.jpg', 'cabin.jpg');
  await dialog.getByLabel(/Replace all existing photos/).check();
  await dialog.getByLabel(/Resubmit for review/).check();
  expect(await dialog.evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(2);
  const submit = dialog.getByRole('button', { name: 'Save & resubmit' });
  await submit.click();
  await expect(dialog.getByRole('alert')).toContainText('Photo 2 did not upload');
  await expect(dialog).toContainText(listing.rejection_reason);
  await expect(dialog.getByLabel('Description')).toHaveValue('Clearer exterior and cabin photos.');
  expect(writes).toHaveLength(0);
  await submit.click();
  await expect(dialog).toHaveCount(0);
  expect(uploads).toHaveLength(3);
  expect(uploads.every(path => path.startsWith(listing.id + '/'))).toBe(true);
  expect(writes).toHaveLength(1);
  const [{ params, method, body }] = writes;
  expect(method).toBe('PATCH');
  expect(params.get('id')).toBe('eq.' + listing.id);
  expect(params.get('status')).toBe('eq.rejected');
  expect(params.get('updated_at')).toBe('eq.' + listing.updated_at);
  expect(body).toMatchObject({ status: 'pending', ttaf: 122.5, eng_hours: 0,
    images: [expect.stringContaining(uploads[0]), expect.stringContaining(uploads[2])] });
  expect(body).not.toHaveProperty('rejection_reason');
  expect(body).not.toHaveProperty('specs');
});

test('dealer can add photos without replacing the existing set or resubmitting', async ({ page }) => {
  const { dialog, choose, uploads, writes } = await openEditor(page, { dealer: true });
  await choose('cockpit.jpg');
  await dialog.getByRole('button', { name: 'Save changes' }).click();
  await expect(dialog).toHaveCount(0);
  expect(writes[0].body.images).toEqual([...listing.images, expect.stringContaining(uploads[0])]);
  for (const field of ['status', 'rejection_reason', 'dealer_id', 'specs']) expect(writes[0].body).not.toHaveProperty(field);
});

test('stale correction cannot overwrite another review and retains unsaved text', async ({ page }) => {
  const { dialog, writes } = await openEditor(page, { stale: true });
  await dialog.getByLabel('Title').fill('Corrected title');
  await dialog.getByRole('button', { name: 'Save changes' }).click();
  await expect(dialog.getByRole('alert')).toContainText('This listing has changed');
  await expect(dialog.getByLabel('Title')).toHaveValue('Corrected title');
  expect(writes[0].body).not.toHaveProperty('images');
});

test('dealer photo drafts require a photo and retain the other imported specifications', async ({ page }) => {
  const { dialog, choose, writes } = await openEditor(page, { dealer: true, draft: true });
  await expect(dialog.getByLabel('Choose photos to finish submission')).toHaveAttribute('required', '');
  await expect(dialog.getByLabel(/Resubmit for review/)).toHaveCount(0);
  await choose('cover.jpg');
  await dialog.getByRole('button', { name: 'Save changes' }).click();
  await expect(dialog).toHaveCount(0);
  expect(writes[0].body.specs).toEqual({ seats: 4, photos_pending: false });
  expect(writes[0].body).not.toHaveProperty('status');
});
