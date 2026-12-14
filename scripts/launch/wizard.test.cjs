// Run with node --test scripts/launch/wizard.test.cjs. No credentials or live API calls.
const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const path = require('node:path');
const fs = require('node:fs/promises');
const { createHash } = require('node:crypto');
const { chromium } = require('@playwright/test');

const types = { json:'application/json', html:'text/html', css:'text/css', js:'text/javascript', svg:'image/svg+xml', woff2:'font/woff2' };
const seller = { id:'synthetic-owner', email:'owner@example.test', needsAbn:false };

function mockService() {
  const begins = [], uploads = [], receipts = [], errors = [];
  let active = seller, attempts = 0, lookups = 0;
  const server = http.createServer(async (req, res) => {
    function json(payload, status = 200) {
      res.writeHead(status, {'Content-Type':'application/json'}).end(JSON.stringify(payload));
    }
    try {
      const {pathname, searchParams} = new URL(req.url, 'http://127.0.0.1');
      if (req.method === 'GET') {
        if (pathname === '/api/account') return json(active ? {user:active} : {error:'unauthorized'}, active ? 200 : 401);
        if (pathname === '/api/reservations') {
          lookups++;
          return json({listings:receipts});
        }
        if (pathname === '/favicon.ico') return res.writeHead(204).end();
        assert.match(pathname, /^\/(?:(?:account|list|style)\.(?:html|css|js)|registry\/[A-Z0-9]\.json|assets\/[a-z-]+\.(?:woff2|svg))$/);
        const file = await fs.readFile(path.join(__dirname, '../../launch', pathname));
        res.writeHead(200, {'Content-Type':types[pathname.split('.').pop()]}).end(file);
        return;
      }
      assert.equal(req.method, 'POST');
      const chunks = [];
      for await (const chunk of req) chunks.push(chunk);
      const body = Buffer.concat(chunks);
      if (pathname === '/api/account') {
        assert.equal(JSON.parse(body).action, 'logout');
        active = null;
        return json({ok:true});
      }
      assert.equal(pathname, '/api/reservations');
      if (searchParams.get('action') === 'photo') {
        const id = searchParams.get('id'), slot = Number(searchParams.get('slot'));
        assert.equal(id, begins.at(-1).id);
        assert.equal(req.headers['content-type'], 'image/jpeg');
        assert.equal(body.readUInt16BE(), 0xffd8);
        assert(body.length <= 2_000_000);
        assert.equal(createHash('sha256').update(body).digest('hex'), begins.at(-1).details.photo_hashes[slot]);
        uploads.push(slot);
        if (uploads.length === 2) return json({error:'upload_failed'}, 503);
        return json({id,slot});
      }
      const data = JSON.parse(body);
      if (data.action === 'begin') {
        begins.push(data);
        const stage = receipts.some(row => row.id === data.id) ? 'reserved' : 'draft';
        return json({id:data.id,stage});
      }
      assert.equal(data.action, 'reserve');
      assert.equal(data.id, begins.at(-1).id);
      attempts++;
      receipts.push({id:data.id, stage:'reserved', details:begins.at(-1).details});
      // Simulate a committed reservation whose response never reaches the seller.
      if (attempts === 1) return res.writeHead(200, {'Content-Type':'application/json'}).end('{"id":');
      return json({id:data.id,stage:'reserved'});
    } catch (error) {
      errors.push(error);
      json({error:'unavailable'}, 500);
    }
  });
  return {server, begins, uploads, receipts, errors, lookups:() => lookups};
}

async function syntheticPhoto(page, width) {
  const data = await page.evaluate(w => {
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = 480;
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = w > 1000 ? '#4466bb' : '#225588';
    ctx.fillRect(0,0,w,480);
    return canvas.toDataURL('image/png').split(',')[1];
  }, width);
  return {name:'synthetic-' + width + '.png', mimeType:'image/png', buffer:Buffer.from(data,'base64')};
}

test('signed-in seller can retry a photo failure and recover a lost receipt without duplicates', async t => {
  const api = mockService();
  await new Promise(resolve => api.server.listen(0,'127.0.0.1',resolve));
  t.after(() => api.server.close());
  const origin = 'http://127.0.0.1:' + api.server.address().port;
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const page = await browser.newPage({viewport:{width:390,height:844},reducedMotion:'reduce',serviceWorkers:'block'});
  page.setDefaultTimeout(5000);
  await page.route('**/*', route => {
    if (new URL(route.request().url()).origin === origin) return route.continue();
    api.errors.push(new Error('Unexpected external request'));
    return route.abort();
  });
  page.on('pageerror', error => api.errors.push(error));
  const find = selector => page.locator(selector);
  const field = name => find('#list-form [name="' + name + '"]');
  const next = () => find('#list-next').click();
  const checkFit = async () => assert.equal(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth), 0);
  await page.goto(origin + '/list.html');
  await find('#owner').waitFor();
  assert.equal(await find('#owner').textContent(), seller.email);
  await find('#manual').click();
  await next();
  assert(await find('[name=manufacturer][aria-invalid]').isVisible());
  const info = {
    manufacturer:'Cessna', model:'182', year:'2016', city:'Brisbane', ttaf:'830.75',
    price:'$280,000', description:'Synthetic aircraft with a recently refurbished cabin.'
  };
  async function fillDetails(engine='') {
    for(const key of ['manufacturer','model','year']) await field(key).fill(info[key]);
    await field('category').selectOption('Single Engine Piston');
    await next();
    await field('condition').selectOption('Pre-Owned');
    await field('ttaf').fill(info.ttaf);
    if (engine) await field('eng_hours').fill(engine);
    await next();
    await field('state').selectOption('QLD');
    for(const key of ['city','description','price']) await field(key).fill(info[key]);
  }
  await fillDetails();
  await checkFit();
  await next();
  await next();
  assert.match(await find('#photo-error').textContent(), /at least one photo/i);
  const large = await syntheticPhoto(page,2700), small = await syntheticPhoto(page,950);
  await find('#list-files').setInputFiles([large,small,large]);
  await find('#chosen-photos li:nth-child(2) img').waitFor();
  assert.equal(await find('#chosen-photos img').count(),2);
  assert.match(await find('#photo-error').textContent(),/duplicate/i);
  const coverWidth = () => find('#chosen-photos img').first().evaluate(async image => {
    await image.decode();
    return image.naturalWidth;
  });
  assert.equal(await coverWidth(),2048);
  await page.getByRole('button',{name:/Make cover/}).click();
  assert.equal(await coverWidth(),950);
  await checkFit();
  await next();
  await next();
  assert(await find('[name=authority][aria-invalid]').isVisible());
  assert.equal(api.begins.length,0);
  await field('authority').check();
  await checkFit();
  await page.evaluate(() => {
    const form = document.getElementById('list-form');
    form.requestSubmit();
    form.requestSubmit();
  });
  await page.getByText(/upload was interrupted/).waitFor();
  assert.equal(api.begins.length,1);
  assert.equal(api.receipts.length,0);
  assert.equal(api.begins[0].photoCount,2);
  const {photo_hashes,...details} = api.begins[0].details;
  assert.equal(new Set(photo_hashes).size,2);
  assert.deepEqual(details,{
    ...info, year:2016, ttaf:830.75, price:280000, eng_hours:null, rego:'',
    category:'Single Engine Piston', condition:'Pre-Owned', state:'QLD', authority:true
  });
  await next();
  await find('#submit-error').waitFor();
  assert.match(await find('#submit-error').textContent(), /connection interrupted/i);
  await next();
  await find('#list-success').waitFor();
  await find('#receipts summary').click();
  assert.match(await find('#receipts').innerText(),/2016 Cessna 182/);
  assert(api.lookups() >= 2);
  assert.equal(api.receipts.length,1);
  assert.equal(api.begins.length,3);
  assert.deepEqual(api.begins[0],api.begins[1]);
  assert.deepEqual(api.begins[0],api.begins[2]);
  assert.deepEqual(api.uploads,[0,1,0,1]);
  assert.equal(await find('#reservation-id').textContent(),api.receipts[0].id);
  await checkFit();

  await find('#list-another').click();
  await page.setViewportSize({width:1280,height:900});
  assert.equal(await field('manufacturer').inputValue(),'');
  await field('rego').fill('vh-abc');
  await find('#manual').click();
  await fillDetails('0');
  await next();
  await find('#list-files').setInputFiles(small);
  await find('#chosen-photos img').waitFor();
  await next();
  await field('authority').check();
  await next();
  await find('#list-success').waitFor();
  assert.equal(api.receipts.length,2);
  assert.notEqual(api.receipts[1].id,api.receipts[0].id);
  assert.equal(api.receipts[1].details.eng_hours,0);
  assert.equal(api.receipts[1].details.rego,'VH-ABC');
  await checkFit();
  await find('#list-another').click();
  await find('#manual').click();
  await field('manufacturer').fill('Temporary draft');
  await find('#logout').click();
  await page.waitForFunction(() => !document.querySelector('[name=manufacturer]').value);
  assert.deepEqual(api.errors,[]);
});

test('a seller can prepare photos offline, sign in later and recover the draft without publishing', async t => {
  const api = mockService();
  await new Promise(resolve => api.server.listen(0,'127.0.0.1',resolve));
  t.after(() => api.server.close());
  const origin = 'http://127.0.0.1:' + api.server.address().port;
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const page = await browser.newPage({viewport:{width:320,height:770},reducedMotion:'reduce'});
  page.setDefaultTimeout(10000);
  page.on('pageerror', error => api.errors.push(error));
  let unavailable=true;
  await page.route('**/*', route => {
    const url = new URL(route.request().url());
    if (url.origin !== origin) return route.abort();
    if (unavailable && url.pathname==='/api/account') return route.fulfill({status:503,json:{error:'unavailable'}});
    return route.continue();
  });
  const find = selector => page.locator(selector);
  const next = () => find('#list-next').click();
  await page.goto(origin + '/list.html');
  await find('#wizard').waitFor();
  await find('#manual').click();
  await find('[name=manufacturer]').fill('Cessna');
  await find('#draft-save').click();
  await find('#draft-restore').waitFor();
  await page.reload();
  await find('#draft-restore').click();
  assert.equal(await find('[name=manufacturer]').inputValue(),'Cessna');
  await find('[name=model]').fill('182');
  await find('[name=year]').fill('2008');
  await find('[name=category]').selectOption('Single Engine Piston');
  await next();
  await find('[name=ttaf]').fill('100.5');
  await find('[name=eng_hours]').fill('0');
  await find('[name=condition]').selectOption('Pre-Owned');
  await next();
  await find('[name=city]').fill('Brisbane');
  await find('[name=price]').fill('210000');
  await find('[name=description]').fill('Synthetic aircraft for a local draft test.');
  await find('[name=state]').selectOption('QLD');
  await next();
  await find('#list-files').setInputFiles(await syntheticPhoto(page,900));
  await find('#chosen-photos img').waitFor();
  await next();
  assert.equal(await find('[name=authority]').isVisible(),false);
  assert.match(await find('#list-next').innerText(),/Save draft/);
  await next();
  await page.getByText(/Draft saved in this browser/).waitFor();
  assert.equal(await find('#list-success').isVisible(),false);
  assert.equal(api.begins.length,0);
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth-innerWidth),0);
  unavailable=false;
  await page.reload();
  await find('#owner').waitFor();
  await find('#draft-restore').click();
  assert.equal(await find('[name=ttaf]').inputValue(),'100.5');
  assert.equal(await find('[name=eng_hours]').inputValue(),'0');
  await find('#list-review').waitFor();
  await find('#review-photos img').evaluate(image=>image.decode());
  assert.equal(await find('[name=authority]').isChecked(),false);
  page.once('dialog',dialog=>dialog.accept());
  await find('#draft-delete').click();
  await page.getByText(/Saved copy deleted/).waitFor();
  await page.reload();
  await find('#owner').waitFor();
  assert.equal(await find('[name=manufacturer]').inputValue(),'');
  assert.equal(await find('#draft-restore').isVisible(),false);
  assert.deepEqual(api.errors,[]);
});

test('registration suggestions use the first character only, can be corrected and fall back gracefully',async t=>{
  const api=mockService();
  await new Promise(resolve=>api.server.listen(0,'127.0.0.1',resolve));
  t.after(()=>api.server.close());
  const origin='http://127.0.0.1:'+api.server.address().port;
  const browser=await chromium.launch();
  t.after(()=>browser.close());
  const page=await browser.newPage({viewport:{width:375,height:812}});
  page.setDefaultTimeout(6500);
  const resources=[];
  await page.route('**/*', route=>{
    const url=new URL(route.request().url());
    if (url.origin!==origin) return route.abort();
    if (url.pathname.startsWith('/registry/')) {
      resources.push(url.pathname+url.search);
      if (url.pathname==='/registry/D.json') return route.fulfill({json:{
        date:new Date().toISOString().slice(0,10),aircraft:{DM1:['Cessna','150E',1964,'Single Engine Piston',726]}
      }});
      if (url.pathname==='/registry/F.json') return route.abort();
      return route.fulfill({json:{date:'2020-01-01',aircraft:{}}});
    }
    return route.continue();
  });
  await page.goto(origin+'/list.html');
  const rego=page.locator('[name=rego]'), make=page.locator('[name=manufacturer]');
  await rego.fill('dm1');
  await rego.press('Enter');
  await make.waitFor();
  assert.equal(await make.inputValue(),'Cessna');
  assert.equal(await page.locator('[name=model]').inputValue(),'150E');
  assert.equal(await page.locator('[name=year]').inputValue(),'1964');
  assert.equal(await page.locator('[name=category]').inputValue(),'Single Engine Piston');
  assert.equal(await rego.inputValue(),'VH-DM1');
  await page.locator('#list-back').click();
  await rego.fill('VH-F00');
  await page.locator('#list-next').click();
  await page.getByText(/can’t check the register/).waitFor();
  assert.equal(await make.inputValue(),'');
  await rego.fill('VH-A00');
  await page.locator('#list-next').click();
  await page.getByText(/can’t check the register/).waitFor();
  assert.deepEqual(resources,['/registry/D.json','/registry/F.json','/registry/A.json']);
  await page.locator('#manual').click();
  await make.fill('Piper');
  assert.equal(await make.inputValue(),'Piper');
  assert.equal(api.begins.length,0);
  assert.deepEqual(api.errors,[]);
});
