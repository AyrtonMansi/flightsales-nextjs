// Run with node --test scripts/launch/wizard.test.cjs. No credentials or live API calls.
const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const path = require('node:path');
const fs = require('node:fs/promises');
const { createHash, randomUUID } = require('node:crypto');
const { chromium } = require('@playwright/test');

const types = { json:'application/json', html:'text/html', css:'text/css', js:'text/javascript', svg:'image/svg+xml', woff2:'font/woff2' };
const seller = { id:'synthetic-owner', email:'owner@example.test', needsAbn:false };

function mockService({pageSize=20, interruptUpload=true, mode}={}) {
  const begins = [], uploads = [], receipts = [], errors = [];
  const images = new Map(), changes = [], revisions = [];
  let active = seller, attempts = 0, lookups = 0;
  const server = http.createServer(async (req, res) => {
    function json(payload, status = 200) {
      res.writeHead(status, {'Content-Type':'application/json'}).end(JSON.stringify(payload));
    }
    try {
      const {pathname, searchParams} = new URL(req.url, 'http://127.0.0.1');
      if (req.method === 'GET') {
        if (pathname === '/api/account') return json(active ? {user:active,mode} : {error:'unauthorized'}, active ? 200 : 401);
        if (pathname === '/api/reservations') {
          if (searchParams.get('action')==='photo') {
            const key=searchParams.get('id')+'/'+searchParams.get('slot');
            assert(images.has(key));
            return res.writeHead(200,{'Content-Type':'image/jpeg'}).end(images.get(key));
          }
          lookups++;
          const ordered=[...receipts].reverse();
          const before=searchParams.get('before');
          const start=before?ordered.findIndex(row=>row.submitted_at+','+row.id===before)+1:0;
          const listings=ordered.slice(start,start+pageSize);
          const last=listings.at(-1);
          return json({listings,next:start+pageSize<ordered.length?last.submitted_at+','+last.id:null});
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
        if (interruptUpload && uploads.length === 2) return json({error:'upload_failed'}, 503);
        images.set(id+'/'+slot,body);
        return json({id,slot});
      }
      const data = JSON.parse(body);
      if (data.action === 'begin') {
        begins.push(data);
        const stage = receipts.some(row => row.id === data.id) ? 'reserved' : 'draft';
        return json({id:data.id,stage});
      }
      if (['confirm','sold','withdraw'].includes(data.action)) {
        const row=receipts.find(r=>r.id===data.id);
        assert(row && !['sold','withdrawn'].includes(row.review_state));
        if (row.stage==='transferred') {
          if (mode!=='paused' || !row.market?.version || row.market.version!==data.transferVersion) {
            return json({error:'reservation_conflict'},409);
          }
          if (data.action!=='confirm') {
            row.market={...row.market,status:data.action==='sold'?'sold':'archived',version:null,canConfirm:false};
            row.confirmed_at=null;
            changes.push(data);
            return json({id:row.id,review_state:data.action==='sold'?'sold':'withdrawn'});
          }
        }
        if (data.action==='confirm') {
          assert.equal(data.attest,true);
          assert.equal(row.review_state,'approved');
          row.confirmed_at=new Date().toISOString();
        } else row.review_state=data.action==='sold'?'sold':'withdrawn';
        changes.push(data);
        return json({id:row.id,review_state:row.review_state});
      }
      assert.equal(data.action, 'reserve');
      assert.equal(data.id, begins.at(-1).id);
      if (data.revisionOf) {
        revisions.push(data);
        const prior=receipts.find(row=>row.id===data.revisionOf);
        assert(prior && prior.id!==data.id);
        if (prior.review_state==='withdrawn') {
          assert(receipts.some(row=>row.id===data.id && row.revision_of===prior.id));
          return json({id:data.id,stage:'reserved'});
        }
        prior.review_state='withdrawn';
      }
      attempts++;
      receipts.push({id:data.id, stage:'reserved', review_state:'pending', submitted_at:new Date().toISOString(),
        details:begins.at(-1).details, photo_count:begins.at(-1).photoCount, revision_of:data.revisionOf});
      // Simulate a committed reservation whose response never reaches the seller.
      if (attempts === 1) return res.writeHead(200, {'Content-Type':'application/json'}).end('{"id":');
      return json({id:data.id,stage:'reserved'});
    } catch (error) {
      errors.push(error);
      json({error:'unavailable'}, 500);
    }
  });
  return {server, begins, uploads, receipts, errors, images, changes, revisions, lookups:() => lookups};
}

async function syntheticPhoto(page, width, format='png') {
  const data = await page.evaluate(([w,type]) => {
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = 480;
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = w > 1000 ? '#4466bb' : '#225588';
    ctx.fillRect(0,0,w,480);
    return canvas.toDataURL('image/'+type).split(',')[1];
  }, [width,format]);
  return {name:'synthetic-' + width + '.'+format, mimeType:'image/'+format, buffer:Buffer.from(data,'base64')};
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

test('seller manages paged receipts, recovers private photos and retries an atomic edit after a lost response', async t => {
  const api=mockService({pageSize:1,interruptUpload:false});
  await new Promise(resolve=>api.server.listen(0,'127.0.0.1',resolve));
  t.after(()=>api.server.close());
  const origin='http://127.0.0.1:'+api.server.address().port;
  const browser=await chromium.launch();
  t.after(()=>browser.close());
  const page=await browser.newPage({viewport:{width:320,height:812},reducedMotion:'reduce',serviceWorkers:'block'});
  page.setDefaultTimeout(10000);
  page.on('pageerror',e=>api.errors.push(e));
  const find=selector=>page.locator(selector);
  const action=name=>find('#receipts').getByRole('button',{name,exact:true}).click();
  const checkFit=async()=>assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth-innerWidth),0);
  let corrupt=true;
  await page.route('**/*',route=>{
    const url=new URL(route.request().url());
    if(url.origin!==origin) {
      api.errors.push(new Error('Unexpected external request'));
      return route.abort();
    }
    if(corrupt && route.request().method()==='GET' && url.searchParams.get('slot')==='1') {
      return route.fulfill({contentType:'image/jpeg',body:Buffer.from('wrong bytes')});
    }
    return route.continue();
  });
  const source=randomUUID(), older=randomUUID(), photo_hashes=[];
  for(const [slot,width] of [950,1400].entries()) {
    const {buffer}=await syntheticPhoto(page,width,'jpeg');
    api.images.set(source+'/'+slot,buffer);
    photo_hashes.push(createHash('sha256').update(buffer).digest('hex'));
  }
  const details={manufacturer:'Cessna',model:'182',year:2016,city:'Brisbane',ttaf:830.75,eng_hours:0,
    price:275000,description:'Synthetic aircraft for a seller editing test.',category:'Single Engine Piston',
    condition:'Pre-Owned',state:'QLD',rego:'VH-ABC',authority:true,photo_hashes};
  const row={id:source,details,submitted_at:'2026-12-13T11:55:06.123456+00:00',photo_count:2,stage:'reserved',review_state:'approved'};
  api.receipts.push({...row,id:older,details:{...details,rego:'VH-DEF'},review_state:'rejected',
    review_note:'Please add a cabin photo. <img src=x>'},row);
  await page.goto(origin+'/list.html');
  await find('#receipts summary').click();
  await find('#receipts').getByText(/VH-ABC/).waitFor();
  await checkFit();
  page.once('dialog',dialog=>dialog.dismiss());
  await action('Confirm availability');
  assert.equal(api.changes.length,0);
  let prompt;
  page.once('dialog',dialog=>{prompt=dialog.message();return dialog.accept();});
  await action('Confirm availability');
  await find('#receipts').getByText(/Availability confirmed/).waitFor();
  assert.match(prompt,/VH-ABC.*still available.*authorise FlightSales/s);
  assert.deepEqual(api.changes,[{action:'confirm',id:source,attest:true}]);
  row.confirmed_at=new Date(Date.now()-49*60*60*1000).toISOString();
  await action('Refresh listings');
  await find('#receipts').getByText(/Reconfirm availability within 48 hours/).waitFor();
  page.once('dialog',dialog=>dialog.accept());
  await action('Reconfirm availability');
  await find('#receipts').getByText(/Availability confirmed/).waitFor();
  assert.deepEqual(api.changes[1],{action:'confirm',id:source,attest:true});
  await action('Older listings');
  await find('#receipts').getByText(/Changes requested.*cabin photo/).waitFor();
  assert.equal(await find('#receipts img').count(),0);
  await action('Newer listings');
  await find('#receipts').getByText(/VH-ABC/).waitFor();
  await find('[name=rego]').fill('XYZ');
  await action('Edit listing');
  await find('#receipts').getByText(/couldn’t recover all the photos/).waitFor();
  assert.equal(await find('[name=rego]').inputValue(),'XYZ');
  assert.equal(await find('#revision').isVisible(),false);
  corrupt=false;
  page.once('dialog',dialog=>dialog.accept());
  await action('Edit listing');
  await find('#revision').waitFor();
  await find('#list-review').waitFor();
  assert.equal(await find('[name=authority]').isChecked(),false);
  assert.equal(await find('#review-photos img').count(),2);
  assert.equal(await find('[name=eng_hours]').inputValue(),'0');
  await checkFit();
  await find('[data-edit="3"]').click();
  await find('[name=price]').fill('260,000');
  await find('#list-next').click();
  await page.getByRole('button',{name:/Make cover/}).click();
  await find('#list-next').click();
  await find('#draft-save').click();
  await find('#draft-restore').waitFor();
  await page.reload();
  await find('#draft-restore').click();
  await find('#revision').waitFor();
  assert.equal(await find('[name=authority]').isChecked(),false);
  await find('#review-photos img').first().evaluate(image=>image.decode());
  assert.equal(await find('#review-photos img').first().evaluate(image=>image.naturalWidth),1400);
  await find('#list-next').click();
  assert.equal(api.begins.length,0);
  await find('[name=authority]').check();
  await find('#list-next').click();
  await find('#submit-error').getByText(/Connection interrupted/).waitFor();
  assert.equal(api.receipts.length,3);
  assert.equal(row.review_state,'withdrawn');
  await find('#list-next').click();
  await find('#list-success').waitFor();
  assert.match(await find('#list-success h2').textContent(),/Changes submitted/);
  assert.equal(api.revisions.length,2);
  assert.deepEqual(api.revisions[0],api.revisions[1]);
  assert.equal(api.revisions[0].revisionOf,source);
  const replacement=api.receipts.at(-1);
  assert.notEqual(replacement.id,source);
  assert.equal(await find('#reservation-id').textContent(),replacement.id);
  assert.equal(replacement.details.price,260000);
  assert.deepEqual(replacement.details.photo_hashes,[...photo_hashes].reverse());
  assert.deepEqual(api.uploads,[0,1]);
  assert.equal(api.receipts.length,3);
  await page.setViewportSize({width:1024,height:820});
  await find('#receipts summary').click();
  await find('#receipts').getByText(/Awaiting review/).waitFor();
  page.once('dialog',dialog=>dialog.accept());
  await action('Mark sold');
  await find('#receipts').getByText('Sold',{exact:true}).waitFor();
  assert.equal(await find('#list-success').isVisible(),false);
  assert.equal(await find('#receipts li button').count(),0);
  await action('Older listings');
  await find('#receipts').getByText(/Withdrawn from launch/).waitFor();
  assert.equal(await find('#receipts li button').count(),0);
  await action('Older listings');
  await find('#receipts').getByText(/VH-DEF/).waitFor();
  page.once('dialog',dialog=>dialog.accept());
  await action('Withdraw');
  await find('#receipts').getByText(/Withdrawn from launch/).waitFor();
  assert.equal(await find('#receipts li button').count(),0);
  assert.deepEqual(api.changes.slice(-2),[{action:'sold',id:replacement.id},{action:'withdraw',id:older}]);
  await checkFit();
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
  const offer = page.getByText('Free listing terms and privacy', {exact:true});
  await offer.press('Enter');
  assert.match(await find('.offer-guide').innerText(), /48 hours before launch/);
  assert.match(await find('.offer-guide').innerText(), /no card, automatic subscription or charge/);
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth-innerWidth),0);
  await offer.press('Enter');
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

test('a returning seller can recover the signed-out aircraft and photos alongside an older signed-in draft', async t=>{
  const api=mockService();
  await new Promise(resolve=>api.server.listen(0,'127.0.0.1',resolve));
  t.after(()=>api.server.close());
  const origin='http://127.0.0.1:'+api.server.address().port;
  const browser=await chromium.launch();
  t.after(()=>browser.close());
  const context=await browser.newContext({viewport:{width:320,height:760},serviceWorkers:'block'});
  context.setDefaultTimeout(6000);
  context.on('page',tab=>tab.on('pageerror',e=>api.errors.push(e)));
  let page=await context.newPage();
  let signedIn=true;
  await context.route('**/*',route=>{
    const url=new URL(route.request().url());
    if(url.origin!==origin) return route.abort();
    if(!signedIn && url.pathname==='/api/account') return route.fulfill({json:{siteKey:true}});
    return route.continue();
  });
  const find=selector=>page.locator(selector);
  const next=()=>find('#list-next').click();
  await page.goto(origin+'/list.html');
  await find('[name=rego]').fill('VH-OLD');
  await find('#draft-save').click();
  await find('#draft-restore').waitFor();

  signedIn=false;
  await page.reload();
  await find('#wizard').waitFor();
  assert.equal(await find('#draft-restore').isVisible(),false);
  await find('[name=rego]').fill('VH-NEW');
  await find('#manual').click();
  await find('[name=manufacturer]').fill('Cessna');
  await find('[name=model]').fill('182');
  await find('[name=year]').fill('2008');
  await find('[name=category]').selectOption('Single Engine Piston');
  await next();
  await find('[name=condition]').selectOption('Pre-Owned');
  await find('[name=ttaf]').fill('123.45');
  await next();
  await find('[name=city]').fill('Brisbane');
  await find('[name=state]').selectOption('QLD');
  await find('[name=price]').fill('210000');
  await find('[name=description]').fill('Second synthetic aircraft for draft recovery.');
  await next();
  await find('#list-files').setInputFiles(await syntheticPhoto(page,900));
  await find('#chosen-photos img').waitFor();
  await next();
  await page.getByRole('button',{name:'Save and sign in'}).click();
  await find('#sign-in').waitFor();

  // The email link opens in a new tab in the same browser.
  signedIn=true;
  page=await context.newPage();
  await page.goto(origin+'/list.html');
  await find('#draft-restore').waitFor();
  assert.equal(await page.getByRole('button',{name:/^Resume/}).count(),2);
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth-innerWidth),0);
  await page.getByRole('button',{name:/Resume signed-out draft/}).click();
  await find('#review-photos img').evaluate(img=>img.decode());
  assert.equal(await find('[name=rego]').inputValue(),'VH-NEW');
  assert.equal(await find('[name=authority]').isChecked(),false);
  page.once('dialog',dialog=>dialog.accept());
  await page.getByRole('button',{name:/Delete signed-out draft/}).click();
  await page.getByText(/Saved copy deleted/).waitFor();
  await page.reload();
  await find('#draft-restore').waitFor();
  assert.equal(await page.getByRole('button',{name:/^Resume/}).count(),1);
  await find('#draft-restore').click();
  assert.equal(await find('[name=rego]').inputValue(),'VH-OLD');
  assert.equal(api.begins.length,0);
  assert.deepEqual(api.errors,[]);
});

test('a signed-in save claims only the resumed guest draft and rolls back both slots on conflicts', async t => {
  const api = mockService();
  await new Promise(resolve => api.server.listen(0, '127.0.0.1', resolve));
  t.after(() => api.server.close());
  const origin = 'http://127.0.0.1:' + api.server.address().port;
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const context = await browser.newContext({viewport:{width:320,height:740}, serviceWorkers:'block'});
  context.setDefaultTimeout(10000);
  const guest = await context.newPage();
  const owner = await context.newPage();
  let signedOut = false;
  await context.route('**/*', route => {
    const req = route.request(), url = new URL(req.url());
    if (url.origin !== origin) return route.abort();
    if (url.pathname === '/api/account') {
      if (req.method() === 'POST') {
        assert.equal(req.postDataJSON().action, 'logout');
        signedOut = true;
        return route.fulfill({json:{ok:true}});
      }
      if (signedOut || req.frame().page() === guest) return route.fulfill({json:{siteKey:true}});
    }
    return route.continue();
  });
  const save = async (page, rego) => {
    await page.locator('[name=rego]').fill(rego);
    await page.locator('#draft-save').press('Enter');
    await page.getByText(/Draft saved in this browser/).waitFor();
    await page.locator('#draft-restore').waitFor();
  };
  const slots = () => owner.evaluate(() => new Promise((resolve, reject) => {
    const open = indexedDB.open('flight-sales-drafts', 1);
    open.onerror = () => reject(open.error);
    open.onsuccess = () => {
      const db = open.result;
      const read = db.transaction('aircraft').objectStore('aircraft').getAll();
      read.onsuccess = () => resolve(Object.fromEntries(read.result.map(row => [row.key, row.values.rego])));
      read.onerror = () => reject(read.error);
      db.close();
    };
  }));
  const editGuest = async () => {
    await owner.reload();
    await owner.getByRole('button', {name:/Resume signed-out draft/}).press('Enter');
    await owner.getByRole('button', {name:/Resume signed-in draft/}).waitFor();
    await owner.locator('[name=rego]').fill('VH-NEW');
  };
  const move = async accept => {
    owner.once('dialog', d => accept ? d.accept() : d.dismiss());
    await owner.locator('#draft-save').press('Enter');
  };
  await owner.goto(origin + '/list.html');
  await save(owner, 'VH-OLD');
  await guest.goto(origin + '/list.html');
  await save(guest, 'VH-AAA');
  await editGuest();
  await move(false);
  assert.deepEqual(await slots(), {guest:'VH-AAA', [seller.id]:'VH-OLD'});

  // Another tab changed the source after the seller opened it.
  await guest.reload();
  await guest.locator('#draft-restore').press('Enter');
  await save(guest, 'VH-BBB');
  await move(true);
  await owner.getByText(/Couldn’t save your draft/).waitFor();
  assert.deepEqual(await slots(), {guest:'VH-BBB', [seller.id]:'VH-OLD'});

  // A newer signed-in draft also wins if the destination changed in another tab.
  await editGuest();
  const other = await context.newPage();
  await other.goto(origin + '/list.html');
  await other.getByRole('button', {name:/Resume signed-in draft/}).press('Enter');
  await save(other, 'VH-ALT');
  await other.close();
  await move(true);
  await owner.getByText(/Couldn’t save your draft/).waitFor();
  assert.deepEqual(await slots(), {guest:'VH-BBB', [seller.id]:'VH-ALT'});

  // A failure after the account write must roll back the deletion too.
  await editGuest();
  await owner.evaluate(() => {
    const put = IDBObjectStore.prototype.put;
    IDBObjectStore.prototype.put = function (...args) {
      IDBObjectStore.prototype.put = put;
      const request = put.apply(this, args);
      request.addEventListener('success', () => this.transaction.abort(), {once:true});
      return request;
    };
  });
  await move(true);
  await owner.getByText(/Couldn’t save your draft/).waitFor();
  assert.deepEqual(await slots(), {guest:'VH-BBB', [seller.id]:'VH-ALT'});
  await owner.getByRole('button', {name:/Resume signed-in draft/}).waitFor();
  await move(true);
  await owner.getByText(/Draft saved in this browser/).waitFor();
  assert.deepEqual(await slots(), {[seller.id]:'VH-NEW'});
  await owner.locator('#logout').press('Enter');
  // Both states have an account-row button. Wait for the signed-out panel,
  // so a slow logout cannot satisfy this assertion with “Signing out…”.
  await owner.locator('#account').getByRole('button', {name:'Sign in', exact:true}).waitFor();
  assert.equal(signedOut, true);
  assert.equal(await owner.locator('[name=rego]').inputValue(), '');
  assert.equal(await owner.locator('#draft-restore').isVisible(), false);
  assert.equal(api.begins.length, 0);
  assert.deepEqual(api.errors, []);
});

test('seller sign-in waits for a fresh check before retry and focuses the email instructions', async t => {
  const api = mockService();
  await new Promise(resolve => api.server.listen(0, '127.0.0.1', resolve));
  t.after(() => api.server.close());
  const origin = 'http://127.0.0.1:' + api.server.address().port;
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const page = await browser.newPage({viewport:{width:320,height:740}, serviceWorkers:'block'});
  page.setDefaultTimeout(10000);
  let attempts = 0;
  await page.route('**/*', route => {
    const req = route.request(), url = new URL(req.url());
    if (url.origin === 'https://challenges.cloudflare.com') return route.fulfill({
      contentType:'text/javascript',
      body:`window.turnstile = {
        render(element, options) { window.finishTestCheck = options.callback; options.callback(); return 1 },
        reset() {}, remove() {}, getResponse() { return 'synthetic' }
      }`
    });
    if (url.origin !== origin) return route.abort();
    if (url.pathname !== '/api/account') return route.continue();
    if (req.method() === 'GET') return route.fulfill({json:{siteKey:true}});
    assert.equal(req.postDataJSON().action, 'start');
    return ++attempts === 1 ? route.fulfill({status:400, json:{error:'challenge'}}) : route.fulfill({json:{ok:true}});
  });
  await page.goto(origin + '/list.html');
  await page.locator('#account .account-row button').press('Enter');
  const email = page.locator('#sign-in input[name=email]');
  const send = page.locator('#sign-in button');
  await email.fill('seller@example.invalid');
  await send.click();
  await page.getByText(/Please complete the security check again/).waitFor();
  assert.equal(await send.isDisabled(), true);
  await email.press('Enter');
  assert.equal(attempts, 1);
  await page.evaluate(() => window.finishTestCheck());
  await send.press('Enter');
  await page.locator('#again').waitFor();
  assert.equal(attempts, 2);
  assert.equal(await page.locator('#account h2:focus').textContent(), 'Check your inbox');
  await page.keyboard.press('Tab');
  assert.equal(await page.locator('#again').evaluate(el => el === document.activeElement), true);
  assert.deepEqual(api.errors, []);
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

test('after opening, manage an existing free listing and keep the new intake form closed', async t=>{
  const api=mockService({mode:'open'});
  await new Promise(resolve=>api.server.listen(0,'127.0.0.1',resolve));
  t.after(()=>api.server.close());
  const origin='http://127.0.0.1:'+api.server.address().port;
  const browser=await chromium.launch();
  t.after(()=>browser.close());
  const page=await browser.newPage({viewport:{width:375,height:820},serviceWorkers:'block'});
  page.setDefaultTimeout(8000);
  page.on('pageerror',e=>api.errors.push(e));
  await page.route('**/*',r=>new URL(r.request().url()).origin===origin ? r.continue() : r.abort());
  const id=randomUUID();
  const {buffer:photo}=await syntheticPhoto(page,950,'jpeg');
  api.images.set(id+'/0',photo);
  const details={manufacturer:'Cessna',model:'182',year:2017,rego:'VH-TST',category:'Single Engine Piston',
    condition:'Pre-Owned',price:320000,ttaf:324.5,eng_hours:0,state:'QLD',city:'Brisbane',
    description:'Only a test of aircraft submission recovery.',photo_hashes:[createHash('sha256').update(photo).digest('hex')]};
  api.receipts.push({id,details,submitted_at:'2026-12-13T10:10:00Z',photo_count:1,stage:'reserved',review_state:'rejected',review_note:'Check the images.'});
  await page.goto(origin+'/list.html');
  await page.getByRole('button',{name:'Edit listing'}).waitFor();
  assert.equal(await page.locator('#wizard').isVisible(),false);
  assert.equal(await page.locator('.list-intro a').first().getAttribute('href'),'/dashboard');
  assert.equal(await page.getByRole('link',{name:'Set your marketplace password'}).getAttribute('href'),'/login?reset=1');
  await page.getByRole('button',{name:'Edit listing'}).click();
  await page.locator('#review-name').waitFor();
  assert.match(await page.locator('#review-name').textContent(),/2017 Cessna 182/);
  page.once('dialog',dialog=>dialog.accept());
  await page.locator('#cancel-edit').click();
  assert.equal(await page.locator('#wizard').isVisible(),false);
  assert.equal(api.begins.length,0);
  assert.deepEqual(api.errors,[]);
});

test('paused transfers show the linked aircraft, require explicit choices and stop after sale or withdrawal',async t=>{
  const api=mockService({mode:'paused'});
  await new Promise(resolve=>api.server.listen(0,'127.0.0.1',resolve));
  t.after(()=>api.server.close());
  const origin='http://127.0.0.1:'+api.server.address().port;
  const browser=await chromium.launch();
  t.after(()=>browser.close());
  const page=await browser.newPage({viewport:{width:320,height:740},serviceWorkers:'block'});
  page.setDefaultTimeout(5000);
  page.on('pageerror',e=>api.errors.push(e));
  await page.route('**/*',r=>new URL(r.request().url()).origin===origin ? r.continue() : r.abort());
  const add=(rego,market)=>{
    const row={id:randomUUID(),stage:'transferred',review_state:'approved',details:{year:2000,manufacturer:'Old',model:'Ad',rego:'VH-OLD'},
      market:market && {title:'2001 Cessna 182',rego,...market}};
    api.receipts.push(row);
    return row;
  };
  const current=add('VH-NOW',{status:'active',version:'a'.repeat(64),canConfirm:true});
  const changed=add('VH-NEW',{status:'active',version:'b'.repeat(64),canConfirm:false});
  add('VH-EXP',{status:'expired',version:null,canConfirm:false});
  add('VH-OLD',null);
  await page.goto(origin+'/list.html');
  const list=page.locator('#receipts');
  await list.locator('li').first().waitFor();
  const control=name=>list.getByRole('button',{name,exact:true});
  assert.equal(await control('Edit listing').count(),0);
  assert.equal(await control('Reconfirm availability').count(),1);
  assert.equal(await control('Mark sold').count(),2);
  assert.equal(await control('Withdraw').count(),2);
  assert.equal(await list.getByText('Expired',{exact:true}).count(),1);
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
  const row=rego=>list.locator('li').filter({hasText:rego});
  const sell=row('VH-NOW').getByText('Mark sold');
  let prompt;
  page.once('dialog',d=>{prompt=d.message();return d.dismiss();});
  await sell.press('Enter');
  assert.match(prompt,/2001 Cessna 182 · VH-NOW/);
  assert.equal(api.changes.length,0);
  page.once('dialog',d=>d.accept());
  await control('Reconfirm availability').click();
  await row('VH-NOW').getByText(/Availability confirmed/).waitFor();
  assert.deepEqual(api.changes[0],{action:'confirm',id:current.id,attest:true,transferVersion:'a'.repeat(64)});
  changed.market.version='c'.repeat(64);
  page.once('dialog',d=>d.accept());
  await row('VH-NEW').getByText('Withdraw').click();
  await row('VH-NEW').getByRole('status').filter({hasText:'This listing has changed'}).waitFor();
  assert.equal(api.changes.length,1);
  page.once('dialog',d=>d.accept());
  await sell.click();
  await row('VH-NOW').getByText('Sold',{exact:true}).waitFor();
  page.once('dialog',d=>d.accept());
  await row('VH-NEW').getByText('Withdraw').click();
  await row('VH-NEW').getByText(/Archived/).waitFor();
  assert.deepEqual(api.changes.slice(1),[
    {action:'sold',id:current.id,transferVersion:'a'.repeat(64)},
    {action:'withdraw',id:changed.id,transferVersion:'c'.repeat(64)}
  ]);
  assert.equal(await list.locator('li button').count(),0);
  assert.deepEqual(api.errors,[]);
});
