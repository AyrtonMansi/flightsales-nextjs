'use strict'

const test = require('node:test')
const assert = require('node:assert/strict')
const path = require('node:path')
const { chromium } = require('@playwright/test')

const root = path.resolve(__dirname, '../../launch')
const origin = 'https://help.invalid'

async function offlinePage(t, width, height) {
  const browser = await chromium.launch()
  t.after(() => browser.close())
  const page = await browser.newPage({
    viewport: { width, height }, hasTouch: true, reducedMotion: 'reduce', serviceWorkers: 'block',
  })
  page.setDefaultTimeout(5000)
  await page.context().setOffline(true)
  const errors = []
  page.on('pageerror', error => errors.push(error.message))
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'clipboard', { value: { writeText: async text => { window.copied = text } } })
  })
  await page.route('**/*', route => {
    const request = route.request()
    const url = new URL(request.url())
    if (url.origin === origin && request.method() === 'GET') {
      if (url.pathname === '/api/account') return route.fulfill({ status: 503, json: { error: 'preview' } })
      if (/^\/(?:index\.html|list\.html|(?:style|list|preview|account)\.(?:css|js)|assets\/[a-z-]+\.(?:woff2|svg|webp))$/.test(url.pathname)) {
        return route.fulfill({ path: path.join(root, url.pathname) })
      }
    }
    errors.push('Unexpected request ' + request.method() + ' ' + url.pathname)
    return route.abort()
  })
  t.after(() => assert.deepEqual(errors, []))
  return page
}

async function checkFit(dialog) {
  assert.equal(await dialog.evaluate(el => {
    const box = el.getBoundingClientRect()
    const close = el.querySelector('[data-close]').getBoundingClientRect()
    const body = el.querySelector('.help-body')
    return box.left >= 0 && box.right <= innerWidth && box.top >= 0 && box.bottom <= innerHeight &&
      close.top >= box.top && close.bottom <= box.bottom &&
      el.scrollWidth <= el.clientWidth && body.scrollWidth <= body.clientWidth
  }), true)
}

test('seller guide works on a small phone without an invitation or an active mailbox', async t => {
  const page = await offlinePage(t, 320, 568)
  await page.goto(origin + '/index.html?src=club')
  await page.locator('[data-support]').first().tap()
  const dialog = page.getByRole('dialog', { name: 'Get listing help' })
  await dialog.waitFor()
  const action = dialog.getByRole('link', { name: 'Start or manage a listing' })
  assert.equal(await action.evaluate(link => link.href), origin + '/list.html#src=club')
  assert.equal(await action.getAttribute('referrerpolicy'), 'no-referrer')
  assert.equal(await dialog.locator('#message').isVisible(), false)
  await checkFit(dialog)
  assert.ok(await dialog.locator('.help-body').evaluate(el => el.scrollHeight <= el.clientHeight))
  for (const [label, answer] of [
    ['Look up a rego', /CASA.*Enter manually/],
    ['Save a private draft', /same browser.*doesn’t reserve/],
    ['Fix a photo upload', /JPEG, PNG or WebP.*same tab/],
    ['Trouble signing in?', /latest email link.*junk folder/],
    ['Check a submission', /reference.*Manage my listings.*confirm availability/],
  ]) {
    await dialog.locator('summary', { hasText: label }).tap()
    const open = dialog.locator('details[open] p')
    await open.waitFor()
    assert.match(await open.innerText(), answer)
    await checkFit(dialog)
  }
  await dialog.getByRole('button', { name: 'Close listing help' }).tap()
  await dialog.waitFor({ state: 'hidden' })
  await page.locator('[data-support]').last().tap()
  await dialog.waitFor()
  assert.equal(await dialog.locator('details[open]').count(), 0)
  await action.tap()
  await page.locator('#registration').waitFor()
  assert.equal(new URL(page.url()).pathname, '/list.html')
})

test('invitation replies stay optional, copy locally and reset on close', async t => {
  const page = await offlinePage(t, 390, 700)
  await page.goto(origin + '/index.html#support')
  const dialog = page.locator('#help[open]')
  await dialog.waitFor()
  assert.equal(await page.locator('#buyer-alert').isVisible(), false)
  await dialog.getByText('Reply to an invitation', { exact: true }).press('Enter')
  await dialog.locator('#message').waitFor()
  await checkFit(dialog)
  assert.equal(await dialog.locator('#compose').isVisible(), false)
  assert.equal(await dialog.locator('#compose').getAttribute('href'), null)
  await dialog.getByRole('button', { name: 'Dealer or broker' }).tap()
  assert.match(await dialog.locator('#message').inputValue(), /dealer stock/)
  await dialog.getByRole('button', { name: 'Private seller' }).tap()
  const message = dialog.locator('#message')
  await message.fill('')
  await dialog.locator('#copy-reply').tap()
  assert.match(await dialog.locator('#feedback').innerText(), /Add a message/)
  await message.fill('Help with my listing')
  await dialog.locator('#copy-reply').tap()
  assert.match(await dialog.locator('#feedback').innerText(), /invitation reply/)
  assert.doesNotMatch(await page.evaluate(() => window.copied), /marketing/)
  await dialog.locator('#updates').check()
  await dialog.locator('#copy-reply').tap()
  assert.match(await page.evaluate(() => window.copied), /Help with my listing.*marketing/s)
  await checkFit(dialog)
  await page.keyboard.press('Escape')
  await page.waitForURL(origin + '/index.html')
  await page.locator('[data-support]').first().tap()
  await dialog.locator('#invitation summary').tap()
  assert.equal(await dialog.locator('#updates').isChecked(), false)
  assert.doesNotMatch(await message.inputValue(), /Help with my listing/)
})
