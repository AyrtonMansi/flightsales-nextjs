'use strict';
// No credentials, external traffic, write access or production services.
const assert = require('node:assert/strict');
const test = require('node:test');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ts = require('typescript');
const { chromium } = require('@playwright/test');

const root = path.resolve(__dirname, '../..');
const read = file => fs.readFileSync(path.join(root, file), 'utf8');

test('the opt-in seller channel vocabulary matches the buyer codes and database checks', () => {
  const codes = file => read(file).match(/const sources = new Set\(\[(.*?)\]\)/)[1].match(/[a-z_]+/g);
  const expected = codes('launch/preview.js');
  assert.equal(new Set(expected).size, 13);
  for (const file of ['api/account.js','api/buyer-alerts.js','launch/account.js']) {
    assert.deepEqual(codes(file), expected);
  }
  const migration = read('supabase/migrations/2026_12_18_measurement.sql');
  for (const pattern of [/source IN \(([^)]+)\)/, /'launch_source_v1' IN \(([^)]+)\)/]) {
    const list = migration.match(pattern)[1].match(/[a-z_]+/g).filter(value => value !== 'unknown');
    assert.deepEqual(list, expected);
  }
});

test('custom events discard identities, free text, unrecognised labels and unknown event names', () => {
  const calls = [];
  const window = { plausible: (...args) => calls.push(args) };
  const js = ts.transpileModule(read('src/lib/analytics.js'), {
    compilerOptions: { module:ts.ModuleKind.CommonJS, target:ts.ScriptTarget.ES2022 },
  }).outputText;
  const { track } = vm.runInNewContext(js + '\nexports', { window, exports:{} });
  track('quicklook_open', { id:'hidden' });
  track('search_submit', { source:'buy_ai', q:'hidden', len:100 });
  track('enquiry_submit', { source:'hidden@example.invalid' });
  track('listing_submitted', { photos:false });
  track('listing_submit_failed', { stage:'photos', message:'hidden' });
  track('hidden');
  track('__proto__');
  assert.deepEqual(JSON.parse(JSON.stringify(calls)), [
    ['quicklook_open',null],
    ['search_submit',{props:{source:'buy_ai'}}],
    ['enquiry_submit',null],
    ['listing_submitted',{props:{photos:false}}],
    ['listing_submit_failed',{props:{stage:'photos'}}],
  ]);
  window.plausible = () => { throw new Error('offline'); };
  assert.doesNotThrow(() => track('quicklook_open'));
  delete window.plausible;
  assert.doesNotThrow(() => track('quicklook_open'));
});

test('a seller can ignore or opt into one source tag, without query strings or marketing permission', async t => {
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport:{ width:320,height:700 }, reducedMotion:'reduce',serviceWorkers:'block' });
  page.setDefaultTimeout(5000);
  const origin = 'http://127.0.0.1:3317';
  const errors = [], posts = [];
  let mode;
  page.on('pageerror', e => errors.push(e.message));
  await page.addInitScript(() => {
    window.turnstile = {
      render(_element, options) { options.callback(); return 1; },
      getResponse: () => 'synthetic', remove() {}, reset() {},
    };
  });
  await page.route('**/*', route => {
    const request = route.request();
    const url = new URL(request.url());
    if (url.origin !== origin) {
      errors.push('unexpected external request');
      return route.abort();
    }
    if (url.pathname === '/api/account') {
      if (request.method() === 'POST') {
        posts.push(request.postDataJSON());
        return route.fulfill({ json:{sent:true} });
      }
      return route.fulfill({ json:{siteKey:'synthetic',mode} });
    }
    if (url.pathname === '/list.html') {
      if (request.headers().referer || url.search) errors.push('leaked URL');
    }
    if (/^\/(index\.html|list\.html|(?:account|list|style|preview)\.(?:css|js)|assets\/[a-z-]+\.(?:woff2|svg))$/.test(url.pathname)) {
      return route.fulfill({ path:path.join(root,'launch',url.pathname) });
    }
    return route.fulfill({status:204});
  });
  for (const [query,tag,optIn] of [
    ['?src=club&campaign=launch&name=hidden','club',false],
    ['?src=club','club',true],
    ['?src=direct','direct',true],
    ['?src=club&src=search',null,false],
    ['?src=hidden@example.invalid',null,false],
    ['',null,false],
  ]) {
    await page.goto(origin+'/index.html'+query);
    const link = page.getByRole('link',{name:'Prepare my free listing'});
    assert.equal(await link.evaluate(el => el.href), origin+'/list.html'+(tag ? '#src='+tag : ''));
    await link.click();
    await page.locator('#account button').first().click();
    await page.locator('#sign-in').waitFor();
    assert.equal(page.url(), origin+'/list.html');
    const box = page.locator('#sign-in input[type=checkbox]');
    assert.equal(await box.count(), tag ? 1 : 0);
    if (tag) assert.equal(await box.isChecked(), false);
    if (optIn) await box.check();
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
    await page.locator('#sign-in input[type=email]').fill('synthetic@example.invalid');
    await page.locator('#sign-in button').click();
    await page.locator('#again').waitFor();
    assert.deepEqual(posts.at(-1), {
      action:'start', type:'private',email:'synthetic@example.invalid',challenge:'synthetic',
      ...(optIn ? { source:tag,sourceConsent:true } : {}),
    });
  }
  mode = 'open';
  await page.goto('about:blank');
  await page.goto(origin+'/list.html#src=club');
  await page.locator('#sign-in').waitFor();
  assert.equal(await page.locator('#sign-in input[type=checkbox]').count(), 0);
  assert.equal(posts.length, 6);
  assert.deepEqual(errors, []);
});
